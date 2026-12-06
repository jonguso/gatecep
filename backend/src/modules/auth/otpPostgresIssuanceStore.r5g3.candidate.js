// MFA-02B3B6-R5G3B candidate; R5E remains unchanged. Injected pool; no production imports, connections or migrations.
// Requires R5G2 reservation_order and R3 delivery_state columns. Caller supplies trusted, normalized destination fingerprints.
// The owner row is always locked before any challenge rows.
const PURPOSES = new Set(['REGISTRATION', 'REAL_STEP_UP']);
const CHANNELS = new Set(['EMAIL', 'SMS']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX = /^[0-9a-f]{64}$/;
function validScope(scope) {
  return scope && UUID.test(scope.userId || '') && PURPOSES.has(scope.purpose) && CHANNELS.has(scope.channel);
}
function assertScope(scope) { if (!validScope(scope)) throw new Error('OTP_SCOPE_INVALID'); }
function assertId(id) { if (!UUID.test(id || '')) throw new Error('OTP_CHALLENGE_ID_INVALID'); }
function fingerprintFor(owner, channel, fingerprintContact) {
  const destination = channel === 'EMAIL' ? owner.email : owner.phone_number;
  if (typeof destination !== 'string' || !destination.trim()) return null;
  const value = fingerprintContact(channel, destination);
  if (typeof value !== 'string' || !HEX.test(value)) throw new Error('OTP_FINGERPRINT_INVALID');
  return value;
}
export function createOtpPostgresIssuanceStore({ pool, fingerprintContact } = {}) {
  if (!pool || typeof pool.connect !== 'function' || typeof fingerprintContact !== 'function')
    throw new Error('OTP_PG_DEPENDENCIES_REQUIRED');
  return {
    async withOwnerLock(userId, work) {
      assertId(userId);
      if (typeof work !== 'function') throw new Error('OTP_WORK_REQUIRED');
      const client = await pool.connect();
      let begun = false;
      try {
        await client.query('BEGIN'); begun = true;
        const ownerResult = await client.query(
          `SELECT id, role, status, email, phone_number
             FROM public.auth_users WHERE id=$1 FOR UPDATE`, [userId]);
        const row = ownerResult.rows[0] || null;
        const owner = row ? {
          role: row.role, status: row.status,
          fingerprints: {
            EMAIL: fingerprintFor(row, 'EMAIL', fingerprintContact),
            SMS: fingerprintFor(row, 'SMS', fingerprintContact)
          }
        } : null;
        const tx = {
          getOwner: async () => owner,
          async listIssuedAt(scope, now) {
            assertScope(scope);
            if (scope.userId !== userId) throw new Error('OTP_OWNER_SCOPE_MISMATCH');
            if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('OTP_CLOCK_INVALID');
            const result = await client.query(
              `SELECT created_at AS "createdAt" FROM public.auth_otp_challenges
               WHERE user_id=$1 AND purpose=$2 AND channel=$3
                 AND created_at > $4::timestamptz - INTERVAL '1 hour'
               ORDER BY created_at DESC`,
              [userId, scope.purpose, scope.channel, now.toISOString()]);
            return result.rows.map(row => row.createdAt);
          },
          async reservePending(challenge) {
            assertScope(challenge); assertId(challenge.id);
            if (challenge.userId !== userId || !HEX.test(challenge.destinationFingerprint || '') ||
                !HEX.test(challenge.codeHash || '') || !Number.isInteger(challenge.maxAttempts) ||
                challenge.maxAttempts < 1 || challenge.maxAttempts > 10 ||
                !Number.isFinite(Date.parse(challenge.expiresAt || '')))
              throw new Error('OTP_PENDING_INVALID');
            const result = await client.query(
              `INSERT INTO public.auth_otp_challenges
               (id,user_id,purpose,channel,code_hash,destination_fingerprint,
                expires_at,max_attempts,delivery_state)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING') RETURNING id`,
              [challenge.id,userId,challenge.purpose,challenge.channel,challenge.codeHash,
                challenge.destinationFingerprint,challenge.expiresAt,challenge.maxAttempts]);
            if (result.rowCount !== 1) throw new Error('OTP_RESERVATION_FAILED');
          },
          async getPending(id) {
            assertId(id);
            const result = await client.query(
              `SELECT id,user_id AS "userId",purpose,channel,
                      destination_fingerprint AS "destinationFingerprint",
                      delivery_state AS "deliveryState"
               FROM public.auth_otp_challenges WHERE id=$1 AND user_id=$2 FOR UPDATE`, [id,userId]);
            return result.rows[0] || null;
          },
          async isLatestPending(scope, id) {
            assertScope(scope); assertId(id);
            if (scope.userId !== userId) throw new Error('OTP_OWNER_SCOPE_MISMATCH');
            const result = await client.query(
              `SELECT id FROM public.auth_otp_challenges
               WHERE user_id=$1 AND purpose=$2 AND channel=$3
                 ORDER BY reservation_order DESC LIMIT 1`,
              [userId,scope.purpose,scope.channel]);
            return result.rows[0]?.id === id;
          },
          async markFailed(id) {
            assertId(id);
            const result = await client.query(
              `UPDATE public.auth_otp_challenges SET delivery_state='FAILED'
               WHERE id=$1 AND user_id=$2 AND delivery_state='PENDING' RETURNING id`, [id,userId]);
            if (result.rowCount !== 1) throw new Error('OTP_FAIL_TRANSITION_INVALID');
          },
          async supersedeActive(scope) {
            assertScope(scope);
            if (scope.userId !== userId) throw new Error('OTP_OWNER_SCOPE_MISMATCH');
            await client.query(
              `UPDATE public.auth_otp_challenges
               SET delivery_state='SUPERSEDED',superseded_at=NOW()
               WHERE user_id=$1 AND purpose=$2 AND channel=$3
                 AND delivery_state='ACTIVE' AND consumed_at IS NULL`,
              [userId,scope.purpose,scope.channel]);
          },
          async activate(id, acceptedAt) {
            assertId(id);
            if (!Number.isFinite(Date.parse(acceptedAt || ''))) throw new Error('OTP_ACCEPTED_AT_INVALID');
            const result = await client.query(
              `UPDATE public.auth_otp_challenges
               SET delivery_state='ACTIVE',delivery_accepted_at=$3
               WHERE id=$1 AND user_id=$2 AND delivery_state='PENDING'
                 AND expires_at>$3 RETURNING id`, [id,userId,acceptedAt]);
            if (result.rowCount !== 1) throw new Error('OTP_ACTIVATION_FAILED');
          }
        };
        const result = await work(tx);
        await client.query('COMMIT'); begun = false;
        return result;
      } catch (error) {
        if (begun) { try { await client.query('ROLLBACK'); } catch { /* original error wins */ } }
        throw error;
      } finally { client.release(); }
    }
  };
}
