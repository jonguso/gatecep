import { authRequired } from "../../middleware/authRequired.js";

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

  // Ordinary authenticated ownership is required only
  // when establishing a registration verification session.
  router.post(
    ROUTES[0],
    limiters[0],
    authRequired,
    handlers[0]
  );

  // OTP operations retain their restricted credential
  // and their existing Redis rate-limit middleware.
  router.post(
    ROUTES[1],
    limiters[1],
    handlers[1]
  );

  router.post(
    ROUTES[2],
    limiters[2],
    handlers[2]
  );

  return Object.freeze({
    mounted: true,
    routeCount: ROUTES.length
  });
}
