import { createHash } from "node:crypto";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TOKEN = /^[0-9a-f]{64}$/;

const MAX_TTL_MS = 300000;

function milliseconds(value) {
  return value instanceof Date
    ? value.getTime()
    : Date.parse(value);
}

function active(start, expiry, revoked, now) {
  const startMs = milliseconds(start);
  const expiryMs = milliseconds(expiry);

  return (
    Number.isFinite(startMs) &&
    startMs <= now &&
    Number.isFinite(expiryMs) &&
    expiryMs > now &&
    revoked == null
  );
}

function first(result) {
  return result?.rows?.[0] ?? null;
}

/**
 * AUTH-UAT-01J2
 *
 * Isolated candidate only.
 *
 * No production imports, routing changes, migrations,
 * or database connections during construction.
 *
 * Requires password reauthentication.
 * REAL-entry OTP is not required.
 */
export function createRealPasswordOnlyVerifier({
  pool,
  clock = () => Date.now()
} = {}) {
  if (
    typeof pool?.query !== "function" ||
    typeof clock !== "function"
  ) {
    throw new Error("REAL_VERIFIER_DEPENDENCIES_REQUIRED");
  }

  async function verify({
    token,
    userId,
    sessionId
  } = {}) {
    if (
      typeof token !== "string" ||
      !TOKEN.test(token) ||
      typeof userId !== "string" ||
      !UUID.test(userId) ||
      typeof sessionId !== "string" ||
      !UUID.test(sessionId)
    ) {
      return false;
    }

    try {
      const now = clock();

      if (
        !Number.isSafeInteger(now) ||
        now < 0
      ) {
        return false;
      }

      const tokenHash = createHash("sha256")
        .update(token)
        .digest("hex");

      const result = await pool.query(
        `SELECT
           g.user_id,
           g.session_id,
           g.product_scope,
           g.entitlement_version,
           g.password_reauthenticated,
           g.mfa_verified,
           g.issued_at,
           g.expires_at,
           g.revoked_at,

           s.issued_at AS session_issued_at,
           s.expires_at AS session_expires_at,
           s.revoked_at AS session_revoked_at,

           e.version AS current_version,
           e.status AS entitlement_status,
           e.starts_at AS entitlement_starts_at,
           e.expires_at AS entitlement_expires_at,
           e.revoked_at AS entitlement_revoked_at,

           u.role AS user_role,
           u.status AS user_status,
           u.email_verified_at,
           u.phone_verified_at

         FROM public.auth_real_grants g

         JOIN public.auth_sessions s
           ON s.id = g.session_id
          AND s.user_id = g.user_id

         JOIN public.real_subscription_entitlements e
           ON e.user_id = g.user_id
          AND e.product_scope = 'REAL_INVESTOR'

         JOIN public.auth_users u
           ON u.id = g.user_id

         WHERE g.token_hash = $1
           AND g.user_id = $2
           AND g.session_id = $3
           AND g.product_scope = 'REAL_INVESTOR'`,
        [tokenHash, userId, sessionId]
      );

      if (result?.rowCount !== 1 ||
          result?.rows?.length !== 1) {
        return false;
      }

      const grant = first(result);

      if (!grant) return false;

      const issuedAt = milliseconds(grant.issued_at);
      const expiresAt = milliseconds(grant.expires_at);

      const sessionExpiresAt =
        milliseconds(grant.session_expires_at);

      const entitlementExpiresAt =
        milliseconds(grant.entitlement_expires_at);

      const grantVersion = Number(grant.entitlement_version);
      const currentVersion = Number(grant.current_version);

      return (
        grant.user_id === userId &&
        grant.session_id === sessionId &&
        grant.product_scope === "REAL_INVESTOR" &&

        grant.user_role === "USER" &&
        grant.user_status === "ACTIVE" &&
        grant.email_verified_at != null &&
        grant.phone_verified_at != null &&

        grant.entitlement_status === "ACTIVE" &&

        Number.isSafeInteger(grantVersion) &&
        grantVersion >= 1 &&
        Number.isSafeInteger(currentVersion) &&
        currentVersion >= 1 &&
        grantVersion === currentVersion &&

        grant.password_reauthenticated === true &&

        grant.revoked_at == null &&

        active(
          grant.session_issued_at,
          grant.session_expires_at,
          grant.session_revoked_at,
          now
        ) &&

        active(
          grant.entitlement_starts_at,
          grant.entitlement_expires_at,
          grant.entitlement_revoked_at,
          now
        ) &&

        Number.isFinite(issuedAt) &&
        issuedAt <= now &&

        Number.isFinite(expiresAt) &&
        expiresAt > now &&

        expiresAt > issuedAt &&
        expiresAt - issuedAt <= MAX_TTL_MS &&

        expiresAt <= sessionExpiresAt &&
        expiresAt <= entitlementExpiresAt
      );
    } catch {
      return false;
    }
  }

  return Object.freeze({ verify });
}
