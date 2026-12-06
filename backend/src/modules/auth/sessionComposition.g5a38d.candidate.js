import jwt from "jsonwebtoken";

import {
  createSessionBoundAuthCandidate
} from "./sessionBoundAuth.g5a5.candidate.js";

import {
  createAuthSessionRepository
} from "./authSession.repository.candidate.js";

function deny(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function validTime(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function createIsolatedSessionComposition({
  query,
  secret,
  clock = () => Date.now(),
  newId,
  sessionNow
} = {}) {
  if (
    typeof query !== "function" ||
    typeof secret !== "string" ||
    secret.length < 32 ||
    secret === "dev-access-secret" ||
    typeof clock !== "function"
  ) {
    throw deny("SESSION_COMPOSITION_DEPENDENCY_INVALID");
  }

  const repository = createAuthSessionRepository({
    query,
    now: sessionNow ?? (() => new Date(clock())),
    ...(newId ? { newId } : {})
  });

  const signToken = async (payload, options = {}) => {
    const now = clock();
    const expiresAt = options.expiresAt;

    if (
      !validTime(now) ||
      !validTime(expiresAt) ||
      expiresAt <= now
    ) {
      throw deny("JWT_EXPIRY_INVALID");
    }

    const exp = Math.floor(expiresAt / 1000);

    if (
      !Number.isSafeInteger(exp) ||
      exp * 1000 <= now
    ) {
      throw deny("JWT_EXPIRY_NOT_USABLE");
    }

    if (
      typeof payload?.sub !== "string" ||
      typeof payload?.sid !== "string"
    ) {
      throw deny("JWT_SESSION_BINDING_REQUIRED");
    }

    const token = jwt.sign(
      {
        sub: payload.sub,
        sid: payload.sid,
        exp
      },
      secret,
      { algorithm: "HS256" }
    );

    const completedAt = clock();

    if (
      !validTime(completedAt) ||
      completedAt < now ||
      exp * 1000 <= completedAt
    ) {
      throw deny("JWT_EXPIRED_DURING_SIGNING");
    }

    return token;
  };

  const verifyToken = async token =>
    jwt.verify(token, secret, {
      algorithms: ["HS256"]
    });

  const auth = createSessionBoundAuthCandidate({
    createSession: repository.create,
    findValidSession: repository.findValid,
    revokeSession: repository.revoke,
    signToken,
    verifyToken,
    clock
  });

  return Object.freeze({
    issue: auth.issue,
    authenticate: auth.authenticate,
    revokeSession: repository.revoke,
    revokeAllSessions: repository.revokeAll
  });
}
