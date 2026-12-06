import { rateLimit } from "express-rate-limit";

const POLICIES = Object.freeze({
  session: Object.freeze({
    windowMs: 15 * 60_000,
    limit: 5,
    prefix: "gatecep:mfa:session:"
  }),
  request: Object.freeze({
    windowMs: 15 * 60_000,
    limit: 3,
    prefix: "gatecep:mfa:request:"
  }),
  verify: Object.freeze({
    windowMs: 15 * 60_000,
    limit: 10,
    prefix: "gatecep:mfa:verify:"
  })
});

function requireStoreFactory(value) {
  if (typeof value !== "function") {
    throw new Error(
      "REGISTRATION_MFA_SHARED_STORE_REQUIRED"
    );
  }
  return value;
}

function makeLimiter(policy, storeFactory) {
  const store = storeFactory({
    prefix: policy.prefix,
    windowMs: policy.windowMs
  });

  if (
    !store ||
    typeof store.increment !== "function" ||
    typeof store.decrement !== "function" ||
    typeof store.resetKey !== "function"
  ) {
    throw new Error(
      "REGISTRATION_MFA_SHARED_STORE_INVALID"
    );
  }

  return rateLimit({
    windowMs: policy.windowMs,
    limit: policy.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    store,
    passOnStoreError: false,
    message: {
      ok: false,
      code: "REGISTRATION_RATE_LIMITED"
    }
  });
}

export function createRegistrationMfaRateLimits({
  storeFactory
} = {}) {
  const factory = requireStoreFactory(storeFactory);

  return Object.freeze({
    sessionLimiter: makeLimiter(
      POLICIES.session,
      factory
    ),
    otpRequestLimiter: makeLimiter(
      POLICIES.request,
      factory
    ),
    otpVerifyLimiter: makeLimiter(
      POLICIES.verify,
      factory
    )
  });
}

export const REGISTRATION_MFA_RATE_POLICIES =
  POLICIES;
