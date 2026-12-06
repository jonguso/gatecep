// REAL-RECOVERY-22B4
// Production REAL grant middleware composition.
// No database queries during module import or construction.
// UAT_RELEASE=HOLD.

import { pool } from "../database/db.js";

import {
  createRealPasswordOnlyVerifier
} from "../modules/auth/realPasswordOnlyVerifier.uat01j2.js";

import {
  createRealGrantBoundary
} from "./realGrantBoundary.r08f9.candidate.js";

let cachedBoundary = null;

function constructBoundary() {
  const verifier = createRealPasswordOnlyVerifier({
    pool,
    clock: () => Date.now()
  });

  if (typeof verifier.verify !== "function") {
    throw new Error("REAL_GRANT_VERIFIER_INVALID");
  }

  return createRealGrantBoundary({
    verifyGrant: args => verifier.verify(args)
  });
}

export async function realProductionGrantRequired(
  req,
  res,
  next
) {
  // No REAL access may be enabled while the
  // current release HOLD remains in effect.
  if (process.env.REAL_ACCESS_ENABLED !== "true") {
    return res.status(503).json({
      ok: false,
      code: "REAL_ACCESS_NOT_YET_ENABLED"
    });
  }

  try {
    if (!cachedBoundary) {
      cachedBoundary = constructBoundary();
    }

    return await cachedBoundary(req, res, next);
  } catch {
    return res.status(503).json({
      ok: false,
      code: "REAL_AUTHORIZATION_UNAVAILABLE"
    });
  }
}
