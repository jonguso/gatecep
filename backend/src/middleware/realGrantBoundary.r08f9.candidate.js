const REAL_SCOPE = "REAL_INVESTOR";
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

function deny(res, status, error) {
  return res.status(status).json({
    ok: false,
    error
  });
}

/**
 * Candidate only.
 *
 * Must be mounted AFTER authRequired.
 *
 * The ordinary Authorization Bearer token authenticates
 * the account. A separate X-Real-Grant header carries
 * the session-bound REAL step-up grant.
 *
 * The verifier must be backed by trusted server-side
 * PostgreSQL grant/session/entitlement validation.
 */
export function createRealGrantBoundary({
  verifyGrant
} = {}) {
  if (typeof verifyGrant !== "function") {
    throw new Error("REAL_GRANT_VERIFIER_REQUIRED");
  }

  return async function realGrantBoundary(req, res, next) {
    try {
      const user = req.user;
      const sessionId = req.authSession?.id;

      if (
        typeof user?.id !== "string" ||
        !user.id ||
        user.role !== "USER" ||
        user.status !== "ACTIVE"
      ) {
        return deny(res, 403, "REAL_INVESTOR_REQUIRED");
      }

      if (
        typeof sessionId !== "string" ||
        !sessionId ||
        req.authSession?.userId !== user.id
      ) {
        return deny(res, 403, "REAL_SESSION_REQUIRED");
      }

      const token = req.headers?.["x-real-grant"];

      if (
        typeof token !== "string" ||
        !TOKEN_PATTERN.test(token)
      ) {
        return deny(res, 403, "REAL_STEP_UP_REQUIRED");
      }

      const verified = await verifyGrant({
        token,
        userId: user.id,
        sessionId
      });

      if (verified !== true) {
        return deny(res, 403, "REAL_STEP_UP_REQUIRED");
      }

      req.realAccess = Object.freeze({
        userId: user.id,
        sessionId,
        scope: REAL_SCOPE
      });

      return next();
    } catch {
      return deny(
        res,
        503,
        "REAL_AUTHORIZATION_UNAVAILABLE"
      );
    }
  };
}
