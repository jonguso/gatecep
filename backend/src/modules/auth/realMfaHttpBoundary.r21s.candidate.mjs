/*
 * GateCEP REAL-RECOVERY-21S
 *
 * Isolated REAL MFA HTTP boundary.
 *
 * Not mounted by auth.routes.js or server.js.
 * No database or provider initialization on import.
 * UAT_RELEASE=HOLD.
 */

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const OTP_CODE = /^[0-9]{6}$/;

const FORBIDDEN_FIELDS = new Set([
  "userId",
  "user_id",
  "sessionId",
  "session_id",
  "ownerId",
  "owner_id",
  "authorized",
  "realAccessGranted",
  "mfaVerified",
  "passwordReauthenticated",
  "entitlementVersion",
  "role",
  "scope",
  "token"
]);

function reply(res, status, body) {
  return res.status(status).json(body);
}

function invalid(res) {
  return reply(res, 400, {
    ok: false,
    code: "REAL_MFA_REQUEST_INVALID"
  });
}

function unavailable(res) {
  return reply(res, 503, {
    ok: false,
    code: "REAL_MFA_UNAVAILABLE"
  });
}

function denied(res) {
  return reply(res, 403, {
    ok: false,
    code: "REAL_MFA_DENIED"
  });
}

function isObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function validateBody(body, allowed) {
  if (!isObject(body)) return false;

  const keys = Object.keys(body);

  return keys.every(
    key =>
      allowed.has(key) &&
      !FORBIDDEN_FIELDS.has(key)
  );
}

function trustedIdentity(req) {
  const userId = req?.user?.id;
  const sessionId = req?.authSession?.id;

  if (
    typeof userId !== "string" ||
    !UUID.test(userId) ||
    typeof sessionId !== "string" ||
    !UUID.test(sessionId) ||
    req.authSession.userId !== userId ||
    req.user.role !== "USER" ||
    req.user.status !== "ACTIVE"
  ) {
    return null;
  }

  return { userId, sessionId };
}

export function createRealMfaHttpBoundaryCandidate({
  issuance,
  authorization
} = {}) {
  if (
    typeof issuance?.issue !== "function" ||
    typeof authorization?.authorize !== "function"
  ) {
    throw new Error(
      "REAL_MFA_HTTP_DEPENDENCIES_REQUIRED"
    );
  }

  async function requestOtp(req, res) {
    const identity = trustedIdentity(req);

    if (!identity) {
      return reply(res, 401, {
        ok: false,
        code: "REAL_MFA_AUTH_REQUIRED"
      });
    }

    if (
      !validateBody(req.body, new Set(["channel"])) ||
      !["EMAIL", "SMS"].includes(req.body.channel)
    ) {
      return invalid(res);
    }

    try {
      const result = await issuance.issue({
        ...identity,
        channel: req.body.channel
      });

      if (
        !isObject(result) ||
        result.ok !== true
      ) {
        return denied(res);
      }

      const otpId =
        result.otpId ??
        result.challengeId ??
        result.id;

      if (
        typeof otpId !== "string" ||
        !UUID.test(otpId)
      ) {
        return unavailable(res);
      }

      return reply(res, 200, {
        ok: true,
        otpId,
        channel: req.body.channel,
        realAccessGranted: false
      });
    } catch {
      return denied(res);
    }
  }

  async function authorize(req, res) {
    const identity = trustedIdentity(req);

    if (!identity) {
      return reply(res, 401, {
        ok: false,
        code: "REAL_MFA_AUTH_REQUIRED"
      });
    }

    if (
      !validateBody(
        req.body,
        new Set(["otpId", "otpCode"])
      ) ||
      typeof req.body.otpId !== "string" ||
      !UUID.test(req.body.otpId) ||
      typeof req.body.otpCode !== "string" ||
      !OTP_CODE.test(req.body.otpCode)
    ) {
      return invalid(res);
    }

    try {
      const result = await authorization.authorize({
        ...identity,
        otpId: req.body.otpId,
        otpCode: req.body.otpCode
      });

      if (result?.authorized !== true) {
        return denied(res);
      }

      if (
        typeof result.token !== "string" ||
        !/^[a-f0-9]{64}$/.test(result.token) ||
        !(result.expiresAt instanceof Date) ||
        !Number.isFinite(result.expiresAt.getTime()) ||
        result.scope !== "REAL_INVESTOR"
      ) {
        return unavailable(res);
      }

      return reply(res, 200, {
        ok: true,
        realAccessGranted: true,
        scope: "REAL_INVESTOR",
        realToken: result.token,
        expiresAt: result.expiresAt.toISOString()
      });
    } catch {
      return denied(res);
    }
  }

  return Object.freeze({
    requestOtp,
    authorize
  });
}
