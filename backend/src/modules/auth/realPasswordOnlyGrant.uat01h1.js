import {
  createHash,
  randomBytes,
  randomUUID
} from "node:crypto";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_TTL_MS = 300000;

function deny() {
  const error = new Error("REAL_PASSWORD_GRANT_DENIED");
  error.code = "REAL_PASSWORD_GRANT_DENIED";
  throw error;
}

function milliseconds(value) {
  return value instanceof Date
    ? value.getTime()
    : Date.parse(value);
}

function active(start, expiry, revoked, now) {
  return (
    Number.isFinite(milliseconds(start)) &&
    milliseconds(start) <= now &&
    Number.isFinite(milliseconds(expiry)) &&
    milliseconds(expiry) > now &&
    revoked == null
  );
}

function first(result) {
  return result?.rows?.[0] ?? null;
}

export function createRealPasswordOnlyGrant({
  pool,
  checkpoint,
  clock = () => Date.now()
} = {}) {
  if (
    typeof pool?.connect !== "function" ||
    typeof checkpoint?.consumeCheckpointInTransaction !== "function" ||
    typeof clock !== "function"
  ) {
    deny();
  }

  async function authorize({
    userId,
    sessionId,
    ttlMs = MAX_TTL_MS
  } = {}) {
    if (
      !UUID.test(userId ?? "") ||
      !UUID.test(sessionId ?? "") ||
      !Number.isSafeInteger(ttlMs) ||
      ttlMs < 1 ||
      ttlMs > MAX_TTL_MS
    ) {
      deny();
    }

    const client = await pool.connect();

    let begun = false;
    let discard = false;

    try {
      await client.query("BEGIN");
      begun = true;

      await client.query("SET LOCAL lock_timeout = '2s'");
      await client.query("SET LOCAL statement_timeout = '10s'");
      await client.query(
        "SET LOCAL idle_in_transaction_session_timeout = '15s'"
      );

      const now = clock();

      if (
        !Number.isSafeInteger(now) ||
        now < 0
      ) {
        deny();
      }

      const user = first(
        await client.query(
          `SELECT id, role, status,
                  email_verified_at, phone_verified_at
             FROM public.auth_users
            WHERE id=$1
            FOR UPDATE`,
          [userId]
        )
      );

      if (
        user?.id !== userId ||
        user.role !== "USER" ||
        user.status !== "ACTIVE" ||
        !user.email_verified_at ||
        !user.phone_verified_at
      ) {
        deny();
      }

      const session = first(
        await client.query(
          `SELECT id, user_id, issued_at,
                  expires_at, revoked_at
             FROM public.auth_sessions
            WHERE id=$1 AND user_id=$2
            FOR UPDATE`,
          [sessionId, userId]
        )
      );

      const entitlement = first(
        await client.query(
          `SELECT user_id, product_scope, status,
                  version, starts_at, expires_at, revoked_at
             FROM public.real_subscription_entitlements
            WHERE user_id=$1
              AND product_scope='REAL_INVESTOR'
            FOR UPDATE`,
          [userId]
        )
      );

      if (
        session?.id !== sessionId ||
        session.user_id !== userId ||
        !active(
          session.issued_at,
          session.expires_at,
          session.revoked_at,
          now
        ) ||
        entitlement?.user_id !== userId ||
        entitlement.product_scope !== "REAL_INVESTOR" ||
        entitlement.status !== "ACTIVE" ||
        !active(
          entitlement.starts_at,
          entitlement.expires_at,
          entitlement.revoked_at,
          now
        ) ||
        !Number.isSafeInteger(Number(entitlement.version)) ||
        Number(entitlement.version) < 1
      ) {
        deny();
      }

      const checkpointConsumed =
        await checkpoint.consumeCheckpointInTransaction({
          client,
          userId,
          sessionId,
          now: new Date(now)
        });

      if (checkpointConsumed !== true) {
        deny();
      }

      const expiresAt = Math.min(
        now + ttlMs,
        milliseconds(session.expires_at),
        milliseconds(entitlement.expires_at)
      );

      if (expiresAt <= now) {
        deny();
      }

      const token = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256")
        .update(token)
        .digest("hex");

      const inserted = await client.query(
        `INSERT INTO public.auth_real_grants
           (
             id,
             user_id,
             session_id,
             token_hash,
             product_scope,
             entitlement_version,
             password_reauthenticated,
             mfa_verified,
             issued_at,
             expires_at
           )
         VALUES
           (
             $1,$2,$3,$4,'REAL_INVESTOR',
             $5,TRUE,FALSE,$6,$7
           )
         RETURNING id`,
        [
          randomUUID(),
          userId,
          sessionId,
          tokenHash,
          entitlement.version,
          new Date(now),
          new Date(expiresAt)
        ]
      );

      if (inserted.rowCount !== 1) {
        deny();
      }

      try {
        await client.query("COMMIT");
        begun = false;
      } catch (error) {
        discard = true;
        throw error;
      }

      return Object.freeze({
        token,
        scope: "REAL_INVESTOR",
        expiresAt: new Date(expiresAt).toISOString()
      });
    } catch (error) {
      if (begun) {
        try {
          await client.query("ROLLBACK");
        } catch {
          discard = true;
        }
      }

      throw error;
    } finally {
      client.release(discard);
    }
  }

  return Object.freeze({ authorize });
}
