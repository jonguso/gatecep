
// AUTH-UAT-01J3-P4P-R6W-R5
// REAL authorization is ephemeral and never persisted.

let current = null;

export function clearRealGrant() {
  current = null;
}

export function saveRealGrant({ grant, accessToken }) {
  clearRealGrant();

  if (
    typeof accessToken !== "string" ||
    !accessToken ||
    grant?.scope !== "REAL_INVESTOR" ||
    typeof grant.token !== "string" ||
    !/^[a-f0-9]{64}$/.test(grant.token)
  ) {
    throw new Error("REAL_GRANT_INVALID");
  }

  const expiresAt = Date.parse(grant.expiresAt);
  const now = Date.now();

  if (
    !Number.isFinite(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + 300000
  ) {
    throw new Error("REAL_GRANT_EXPIRED_OR_INVALID");
  }

  current = Object.freeze({
    token: grant.token,
    accessToken,
    expiresAt
  });
}

export function readRealGrant(accessToken) {
  if (
    !current ||
    typeof accessToken !== "string" ||
    current.accessToken !== accessToken ||
    current.expiresAt <= Date.now()
  ) {
    clearRealGrant();
    return null;
  }

  return current.token;
}

export function getRealGrantExpiry(accessToken) {
  return readRealGrant(accessToken)
    ? current.expiresAt
    : null;
}
