// MFA-02B3A: pure registration policy.
// Not wired into live authentication routes yet.
// Account status remains ACTIVE/DISABLED.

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
    // Both contacts must be verified before ordinary USER login.
    // Registration-only authentication remains a separate pathway.
    canLogin: emailVerified && phoneVerified,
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
