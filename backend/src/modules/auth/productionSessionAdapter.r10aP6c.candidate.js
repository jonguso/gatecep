/*
 * GateCEP R10A-P6C
 *
 * Isolated production-session composition adapter.
 *
 * MOCK_ONLY until separately authorized for production wiring.
 *
 * No database import, connection, migration, or route registration
 * occurs in this module.
 */

import {
  createIsolatedSessionComposition
} from "./sessionComposition.g5a38d.candidate.js";

function deny(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export function createProductionSessionAdapterCandidate({
  query,
  secret,
  clock,
  newId,
  sessionNow
} = {}) {
  if (
    typeof query !== "function" ||
    typeof secret !== "string" ||
    secret.length < 32 ||
    secret === "dev-access-secret"
  ) {
    throw deny("SESSION_ADAPTER_DEPENDENCY_INVALID");
  }

  const composition = createIsolatedSessionComposition({
    query,
    secret,
    ...(clock ? { clock } : {}),
    ...(newId ? { newId } : {}),
    ...(sessionNow ? { sessionNow } : {})
  });

  return Object.freeze({
    issue: composition.issue,
    authenticate: composition.authenticate,
    revokeSession: composition.revokeSession,
    revokeAllSessions: composition.revokeAllSessions
  });
}
