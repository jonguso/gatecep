function normalize(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

function conflict(code, message) {
  const error = new Error(message);
  error.code = code;
  error.status = 409;
  return error;
}

export function assertBrokerCdsConsistency({
  requestedCds,
  investorCds,
  existingBrokerCds = []
} = {}) {
  const requested = normalize(requestedCds);

  if (!requested) {
    throw conflict(
      "BROKER_CDS_REQUIRED",
      "A CDS number is required for a real broker account."
    );
  }

  const established = [
    normalize(investorCds),
    ...existingBrokerCds.map(normalize)
  ].filter(Boolean);

  const mismatched = established.some(
    (cds) => cds !== requested
  );

  if (mismatched) {
    throw conflict(
      "BROKER_CDS_CONFLICT",
      "Broker CDS does not match the investor's established CDS identity."
    );
  }

  return {
    cdsNumber: requested,
    consistent: true
  };
}
