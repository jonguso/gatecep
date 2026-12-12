// GateCEP RELEASE-05A6A: deferred contact verification.
// ACTIVE investors may authenticate for PRACTICE.
// REAL authorization independently requires verified contacts.

export function registrationVerificationState(user) {
  if (!user || typeof user !== "object") {
    throw new Error("REGISTRATION_USER_REQUIRED");
  }

  const role = String(user.role || "")
    .trim()
    .toUpperCase();

  const status = String(user.status || "")
    .trim()
    .toUpperCase();

  if (status !== "ACTIVE") {
    return {
      canLogin: false,
      reason: "ACCOUNT_DISABLED"
    };
  }

  if (role === "ADMIN") {
    return {
      canLogin: true,
      reason: "ADMIN_UNCHANGED"
    };
  }

  if (role !== "USER") {
    return {
      canLogin: false,
      reason: "ROLE_UNSUPPORTED"
    };
  }

  const emailVerified =
    Boolean(user.emailVerifiedAt);

  const phoneVerified =
    Boolean(user.phoneVerifiedAt);

  return {
    // Contact verification is deferrable for ordinary USER login.
    // REAL authorization must independently require both contacts.
    canLogin: true,
    reason:
      emailVerified && phoneVerified
        ? "VERIFIED"
        : "REGISTRATION_VERIFICATION_REQUIRED",
    emailVerified,
    phoneVerified
  };
}

export function publicRegistrationVerification(user) {
  const state = registrationVerificationState(user);

  return Object.freeze({
    emailVerified: Boolean(state.emailVerified),
    phoneVerified: Boolean(state.phoneVerified),
    complete: state.reason === "VERIFIED"
  });
}
