const ROUTES = Object.freeze([
  "/registration/session",
  "/registration/otp/request",
  "/registration/otp/verify"
]);

function requiredFunction(value, label) {
  if (typeof value !== "function") {
    throw new Error(label + "_REQUIRED");
  }

  return value;
}

/**
 * Explicitly installs registration MFA routes.
 *
 * This function is not invoked automatically.
 *
 * All three rate-limit middleware functions must be
 * supplied by the backend application.
 *
 * No fallback or unrestricted registration route.
 */
export function installRegistrationMfaRoutes({
  router,
  integration,
  sessionLimiter,
  otpRequestLimiter,
  otpVerifyLimiter
} = {}) {
  if (!router || typeof router.post !== "function") {
    throw new Error("REGISTRATION_ROUTER_REQUIRED");
  }

  if (
    !integration ||
    !["session", "request", "verify"].every(
      key => typeof integration[key] === "function"
    )
  ) {
    throw new Error(
      "REGISTRATION_MFA_INTEGRATION_REQUIRED"
    );
  }

  const limiters = [
    requiredFunction(
      sessionLimiter,
      "REGISTRATION_SESSION_LIMITER"
    ),
    requiredFunction(
      otpRequestLimiter,
      "REGISTRATION_OTP_REQUEST_LIMITER"
    ),
    requiredFunction(
      otpVerifyLimiter,
      "REGISTRATION_OTP_VERIFY_LIMITER"
    )
  ];

  const handlers = [
    integration.session,
    integration.request,
    integration.verify
  ];

  for (let i = 0; i < ROUTES.length; i++) {
    router.post(
      ROUTES[i],
      limiters[i],
      handlers[i]
    );
  }

  return Object.freeze({
    mounted: true,
    routeCount: ROUTES.length
  });
}
