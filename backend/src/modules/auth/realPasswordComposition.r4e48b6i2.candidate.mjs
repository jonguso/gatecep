/*
 * GateCEP R4E48B6-I2
 * Isolated composition using one HTTP boundary.
 * No database imports or route mounting.
 */

import {
  createRealCanonicalAuthorizationCandidate
} from "./realCanonicalAuthorization.r03b4c7r3.candidate.mjs";

import {
  createRealPasswordHttpContextCandidate
} from "./realPasswordHttpContext.r4e48b6i2.candidate.mjs";

export function createRealPasswordCompositionCandidate({
  pool,
  otpSecret,
  fingerprintSecret,
  clock,
  tokenFactory,
  canonicalIssuerFactory =
    createRealCanonicalAuthorizationCandidate
} = {}) {
  if (
    typeof pool?.connect !== "function" ||
    typeof pool?.query !== "function"
  ) {
    throw new Error("REAL_CANONICAL_POOL_REQUIRED");
  }

  if (typeof clock !== "function") {
    throw new Error("REAL_SHARED_CLOCK_REQUIRED");
  }

  if (typeof canonicalIssuerFactory !== "function") {
    throw new Error("REAL_CANONICAL_FACTORY_REQUIRED");
  }

  const canonicalIssuer =
    canonicalIssuerFactory({
      pool,
      otpSecret,
      fingerprintSecret,
      clock,
      tokenFactory
    });

  if (
    typeof canonicalIssuer?.reauthenticate !== "function" ||
    typeof canonicalIssuer?.authorize !== "function"
  ) {
    throw new Error("REAL_CANONICAL_ISSUER_INVALID");
  }

  const http =
    createRealPasswordHttpContextCandidate({
      canonicalIssuer,
      clock
    });

  // Deliberately expose password reauthentication only.
  return Object.freeze({
    reauthenticateRequest:
      http.reauthenticateRequest
  });
}
