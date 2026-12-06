/*
 * GateCEP G5-A5: isolated session-bound authentication.
 * NOT PRODUCTION-WIRED.
 */

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function deny(code = "AUTH_SESSION_INVALID") {
  const error = new Error(code);
  error.code = code;
  return error;
}

function validId(value) {
  return typeof value === "string" &&
    UUID.test(value);
}

function validOwner(value) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value === value.trim();
}

function timestamp(value) {
  if (!(value instanceof Date) &&
      (typeof value !== "string" ||
       value.length === 0)) {
    return NaN;
  }

  return new Date(value).getTime();
}

export function createSessionBoundAuthCandidate({
  createSession,
  findValidSession,
  revokeSession,
  signToken,
  verifyToken,
  clock = () => Date.now()
} = {}) {
  for (const dependency of [
    createSession,
    findValidSession,
    revokeSession,
    signToken,
    verifyToken,
    clock
  ]) {
    if (typeof dependency !== "function") {
      throw deny("SESSION_PROVIDER_REQUIRED");
    }
  }

  async function issue({ user, ttlMs } = {}) {
    if (!validOwner(user?.id) ||
        !Number.isSafeInteger(ttlMs) ||
        ttlMs <= 0) {
      throw deny();
    }

    const now = clock();
    const limit = now + ttlMs;

    if (!Number.isSafeInteger(now) ||
        !Number.isSafeInteger(limit)) {
      throw deny();
    }

    let session;

    try {
      session = await createSession({
        userId: user.id,
        expiresAt: new Date(limit)
      });

      // Observe the clock after asynchronous session creation.
      // Keep the original requested TTL ceiling unchanged.
      const observedAt = clock();
      const issuedAt = timestamp(session?.issuedAt);
      const expiresAt = timestamp(session?.expiresAt);

      if (!Number.isSafeInteger(observedAt) ||
          observedAt < now ||
          !validId(session?.id) ||
          session.userId !== user.id ||
          session.revokedAt != null ||
          !Number.isFinite(issuedAt) ||
          !Number.isFinite(expiresAt) ||
          issuedAt > observedAt ||
          expiresAt <= observedAt ||
          expiresAt > limit ||
          issuedAt >= expiresAt) {
        throw deny();
      }

      const accessToken = await signToken(
        { sub: user.id, sid: session.id },
        { expiresAt: timestamp(session.expiresAt) }
      );

      if (typeof accessToken !== "string" ||
          !accessToken.trim()) {
        throw deny();
      }

      // Signing may be asynchronous. Never return a token
      // after its durable session has already expired.
      const signedAt = clock();

      if (!Number.isSafeInteger(signedAt) ||
          signedAt < observedAt ||
          signedAt >= expiresAt ||
          signedAt > limit) {
        throw deny();
      }

      return Object.freeze({ user, accessToken });
    } catch {
      if (validId(session?.id) &&
          session.userId === user.id) {
        try {
          await revokeSession({
            sessionId: session.id,
            userId: user.id
          });
        } catch {
          // Deny regardless of cleanup outcome.
        }
      }

      throw deny("AUTH_SESSION_ISSUANCE_FAILED");
    }
  }

  async function authenticate(token) {
    if (typeof token !== "string" ||
        !token.trim()) {
      throw deny();
    }

    try {
      const payload = await verifyToken(token);

      if (!validOwner(payload?.sub) ||
          !validId(payload?.sid)) {
        throw deny();
      }

      const session = await findValidSession({
        userId: payload.sub,
        sessionId: payload.sid
      });

      const now = clock();
      const issued = timestamp(session?.issuedAt);
      const expires = timestamp(session?.expiresAt);

      if (!Number.isSafeInteger(now) ||
          !session ||
          session.id !== payload.sid ||
          session.userId !== payload.sub ||
          session.revokedAt != null ||
          !Number.isFinite(issued) ||
          !Number.isFinite(expires) ||
          issued > now ||
          expires <= now ||
          issued >= expires) {
        throw deny();
      }

      return Object.freeze({
        userId: payload.sub,
        sessionId: payload.sid
      });
    } catch {
      throw deny();
    }
  }

  return Object.freeze({ issue, authenticate });
}
