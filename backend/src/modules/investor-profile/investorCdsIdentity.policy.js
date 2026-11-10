function normalizeCds(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

function identityError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.status = 409;
  return error;
}

export function evaluateInvestorCdsIdentity({
  existingCds,
  requestedCds,
  existingStatus,
  evidenceVerified = false
} = {}) {
  const existing = normalizeCds(existingCds);
  const requested = normalizeCds(requestedCds);

  if (!requested) {
    throw identityError(
      "INVESTOR_CDS_REQUIRED",
      "A CDS number is required."
    );
  }

  if (existing && existing !== requested) {
    throw identityError(
      "INVESTOR_CDS_CONFLICT",
      "The requested CDS differs from the investor's established CDS."
    );
  }

  const verified =
    String(existingStatus || "").toUpperCase() === "VERIFIED";

  if (verified && existing === requested) {
    return {
      cdsNumber: existing,
      verificationStatus: "VERIFIED",
      preserveVerifiedAt: true
    };
  }

  return {
    cdsNumber: requested,
    verificationStatus:
      evidenceVerified === true
        ? "VERIFIED"
        : "UNVERIFIED",
    preserveVerifiedAt: false
  };
}
