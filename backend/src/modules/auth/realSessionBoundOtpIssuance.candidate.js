// REAL-SEC-10D — CANDIDATE ONLY.
// No production imports, migrations, or provider construction.
// All identity and session inputs must originate from trusted authentication.

import { randomInt, randomUUID } from 'node:crypto';
import { evaluateIssuance } from './otpIssuance.policy.js';
import { hashOtpCode } from './otpChallenge.core.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX = /^[a-f0-9]{64}$/;
const TTL = 300000;

function deny(code) {
  throw Object.assign(new Error(code), { code });
}

const ms = value =>
  value instanceof Date ? value.getTime() : Date.parse(value);

function active(row, now) {
  return row &&
    Number.isFinite(ms(row.issued_at ?? row.starts_at)) &&
    ms(row.issued_at ?? row.starts_at) <= now &&
    Number.isFinite(ms(row.expires_at)) &&
    ms(row.expires_at) > now &&
    row.revoked_at == null;
}

export function createRealSessionBoundOtpIssuanceCandidate({
  pool,
  otpSecret,
  fingerprintContact,
  deliver,
  clock = () => new Date()
} = {}) {
  if (typeof pool?.connect !== 'function' ||
      typeof otpSecret !== 'string' ||
      Buffer.byteLength(otpSecret, 'utf8') < 32 ||
      typeof fingerprintContact !== 'function' ||
      typeof deliver !== 'function' ||
      typeof clock !== 'function') {
    deny('REAL_OTP_DEPENDENCIES_REQUIRED');
  }

  function currentTime() {
    const now = clock();
    if (!(now instanceof Date) ||
        !Number.isFinite(now.getTime())) {
      deny('REAL_OTP_CLOCK_INVALID');
    }
    return now;
  }

  async function transaction(work) {
    const client = await pool.connect();
    let begun = false;
    let discard = false;
    try {
      await client.query('BEGIN');
      begun = true;
      await client.query("SET LOCAL lock_timeout = '2s'");
      await client.query("SET LOCAL statement_timeout = '5s'");
      await client.query(
        "SET LOCAL idle_in_transaction_session_timeout = '10s'"
      );
      const result = await work(client);
      try {
        await client.query('COMMIT');
        begun = false;
      } catch (error) {
        discard = true;
        throw error;
      }
      return result;
    } catch (error) {
      if (begun) {
        try {
          await client.query('ROLLBACK');
        } catch {
          discard = true;
        }
      }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  async function lockAuthorization(client, userId, sessionId, channel, now) {
    // Lock order: user -> session -> entitlement -> OTP.
    const user = (await client.query(
      `SELECT id,role,status,email,phone_number,
              email_verified_at,phone_verified_at
         FROM public.auth_users
        WHERE id=$1 FOR UPDATE`, [userId]
    )).rows[0];

    if (user?.role !== 'USER' || user.status !== 'ACTIVE') {
      deny('REAL_OTP_ACCESS_DENIED');
    }

    const session = (await client.query(
      `SELECT id,user_id,issued_at,expires_at,revoked_at
         FROM public.auth_sessions
        WHERE id=$1 AND user_id=$2 FOR UPDATE`,
      [sessionId,userId]
    )).rows[0];

    if (session?.user_id !== userId ||
        !active(session,now.getTime())) {
      deny('REAL_OTP_ACCESS_DENIED');
    }

    const entitlement = (await client.query(
      `SELECT user_id,product_scope,status,version,
              starts_at,expires_at,revoked_at
         FROM public.real_subscription_entitlements
        WHERE user_id=$1 AND product_scope='REAL_INVESTOR'
        FOR UPDATE`, [userId]
    )).rows[0];

    if (entitlement?.user_id !== userId ||
        entitlement.product_scope !== 'REAL_INVESTOR' ||
        entitlement.status !== 'ACTIVE' ||
        !Number.isSafeInteger(Number(entitlement.version)) ||
        Number(entitlement.version) < 1 ||
        !active(entitlement,now.getTime())) {
      deny('REAL_OTP_ACCESS_DENIED');
    }

    if (!user.email_verified_at || !user.phone_verified_at) {
      deny('REAL_OTP_CONTACT_UNVERIFIED');
    }

    const destination =
      channel === 'EMAIL' ? user.email : user.phone_number;

    const verifiedAt =
      channel === 'EMAIL'
        ? user.email_verified_at
        : user.phone_verified_at;

    if (!verifiedAt ||
        typeof destination !== 'string' ||
        !destination.trim()) {
      deny('REAL_OTP_CONTACT_UNVERIFIED');
    }

    const fingerprint = fingerprintContact(channel,destination);

    if (!HEX.test(fingerprint || '')) {
      deny('REAL_OTP_FINGERPRINT_INVALID');
    }

    return { destination, fingerprint };
  }

  async function issue({ userId, sessionId, channel } = {}) {
    if (!UUID.test(userId || '') ||
        !UUID.test(sessionId || '') ||
        !['EMAIL','SMS'].includes(channel)) {
      deny('REAL_OTP_SCOPE_INVALID');
    }

    const challengeId = randomUUID();
    const code = String(randomInt(0,1000000)).padStart(6,'0');

    const reserved = await transaction(async client => {
      const now = currentTime();
      const contact = await lockAuthorization(
        client,userId,sessionId,channel,now
      );

      // REAL-RECOVERY-21C: require an active password checkpoint
      // before reserving or delivering a REAL OTP.
      // This is read-only. The canonical grant transaction remains
      // the sole authority for consuming the checkpoint.
      const passwordCheckpoint = (await client.query(
        `SELECT session_id
           FROM public.auth_real_password_checkpoints
          WHERE session_id=$1
            AND user_id=$2
            AND consumed_at IS NULL
            AND verified_at <= $3
            AND expires_at > $3
          FOR UPDATE`,
        [sessionId,userId,now]
      )).rows[0];

      if (passwordCheckpoint?.session_id !== sessionId) {
        deny('REAL_OTP_PASSWORD_CHECKPOINT_REQUIRED');
      }

      // User-wide rate limiting across ALL REAL sessions.
      const history = await client.query(
        `SELECT created_at
           FROM public.auth_otp_challenges
          WHERE user_id=$1 AND purpose='REAL_STEP_UP'
            AND created_at > $2::timestamptz - INTERVAL '1 hour'
          ORDER BY created_at DESC`,
        [userId,now.toISOString()]
      );

      const decision = evaluateIssuance({
        now,
        issuedAt: history.rows.map(row => row.created_at)
      });

      if (!decision.allowed) {
        return {
          ok:false,
          reason:decision.reason,
          retryAfterMs:decision.retryAfterMs
        };
      }

      const codeHash = hashOtpCode({
        secret:otpSecret,
        challengeId,
        userId,
        purpose:'REAL_STEP_UP',
        channel,
        destinationFingerprint:contact.fingerprint,
        code
      });

      await client.query(
        `INSERT INTO public.auth_otp_challenges
          (id,user_id,session_id,purpose,channel,code_hash,
           destination_fingerprint,expires_at,max_attempts,
           delivery_state)
         VALUES
          ($1,$2,$3,'REAL_STEP_UP',$4,$5,$6,$7,5,'PENDING')`,
        [
          challengeId,userId,sessionId,channel,codeHash,
          contact.fingerprint,
          new Date(now.getTime()+TTL)
        ]
      );

      return {
        ok:true,
        destination:contact.destination,
        fingerprint:contact.fingerprint
      };
    });

    if (!reserved.ok) return reserved;

    let accepted = false;

    // No provider/network call inside a database transaction.
    try {
      const result = await deliver({
        channel,
        destination:reserved.destination,
        code,
        purpose:'REAL_STEP_UP'
      });
      accepted = result?.accepted === true;
    } catch {
      accepted = false;
    }

    return transaction(async client => {
      const now = currentTime();

      // Lock the same owner/session/entitlement before OTP rows.
      let contact;
      try {
        contact = await lockAuthorization(
          client,userId,sessionId,channel,now
        );
      } catch (error) {
        if (error.code !== 'REAL_OTP_ACCESS_DENIED' &&
            error.code !== 'REAL_OTP_CONTACT_UNVERIFIED') {
          throw error;
        }
        contact = null;
      }

      // REAL-RECOVERY-21D: delivery acceptance is not sufficient.
      // Revalidate the password checkpoint under the owner lock
      // before activating the reserved challenge.
      const activePasswordCheckpoint = (await client.query(
        `SELECT session_id
           FROM public.auth_real_password_checkpoints
          WHERE session_id=$1
            AND user_id=$2
            AND consumed_at IS NULL
            AND verified_at <= $3
            AND expires_at > $3
          FOR UPDATE`,
        [sessionId,userId,now]
      )).rows[0];

      const passwordCheckpointStillValid =
        activePasswordCheckpoint?.session_id === sessionId;

      const challenge = (await client.query(
        `SELECT id,user_id,session_id,purpose,channel,
                destination_fingerprint,delivery_state,
                expires_at
           FROM public.auth_otp_challenges
          WHERE id=$1 AND user_id=$2 FOR UPDATE`,
        [challengeId,userId]
      )).rows[0];

      if (!challenge ||
          challenge.session_id !== sessionId ||
          challenge.purpose !== 'REAL_STEP_UP' ||
          challenge.channel !== channel ||
          challenge.delivery_state !== 'PENDING') {
        deny('REAL_OTP_RESERVATION_CHANGED');
      }

      const valid =
        accepted &&
        passwordCheckpointStillValid &&
        contact &&
        contact.fingerprint === reserved.fingerprint &&
        contact.fingerprint === challenge.destination_fingerprint &&
        ms(challenge.expires_at) > now.getTime();

      if (!valid) {
        await client.query(
          `UPDATE public.auth_otp_challenges
              SET delivery_state='FAILED'
            WHERE id=$1 AND user_id=$2
              AND delivery_state='PENDING'`,
          [challengeId,userId]
        );
        return {ok:false,reason:'REAL_OTP_DELIVERY_OR_ACCESS_CHANGED'};
      }

      // A later reservation from the SAME session/channel wins.
      const latest = (await client.query(
        `SELECT id FROM public.auth_otp_challenges
          WHERE user_id=$1 AND session_id=$2
            AND purpose='REAL_STEP_UP' AND channel=$3
          ORDER BY reservation_order DESC LIMIT 1`,
        [userId,sessionId,channel]
      )).rows[0];

      if (latest?.id !== challengeId) {
        await client.query(
          `UPDATE public.auth_otp_challenges
              SET delivery_state='FAILED'
            WHERE id=$1 AND user_id=$2
              AND delivery_state='PENDING'`,
          [challengeId,userId]
        );
        return {ok:false,reason:'REAL_OTP_SUPERSEDED'};
      }

      await client.query(
        `UPDATE public.auth_otp_challenges
            SET delivery_state='SUPERSEDED',
                superseded_at=$4
          WHERE user_id=$1 AND session_id=$2
            AND purpose='REAL_STEP_UP' AND channel=$3
            AND delivery_state='ACTIVE'
            AND consumed_at IS NULL`,
        [userId,sessionId,channel,now]
      );

      const activated = await client.query(
        `UPDATE public.auth_otp_challenges
            SET delivery_state='ACTIVE',
                delivery_accepted_at=$3
          WHERE id=$1 AND user_id=$2
            AND session_id=$4
            AND delivery_state='PENDING'
            AND expires_at>$3 RETURNING id`,
        [challengeId,userId,now,sessionId]
      );

      if (activated.rowCount !== 1) {
        deny('REAL_OTP_ACTIVATION_FAILED');
      }

      return {ok:true,challengeId};
    });
  }

  return Object.freeze({issue});
}
