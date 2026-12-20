/*
 * GateCEP P9H29F — ADMIN subscription expiry policy.
 *
 * Isolated candidate.
 * No database access, routing, or activation.
 */

export const MAX_TEMPORARY_SUBSCRIPTION_MS =
  30 * 24 * 60 * 60 * 1000;

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function timestamp(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    deny("REAL_ADMIN_EXPIRY_INVALID");
  }

  const date = new Date(value);
  const ms = date.getTime();

  if (
    !Number.isSafeInteger(ms) ||
    date.toISOString() !== value
  ) {
    deny("REAL_ADMIN_EXPIRY_INVALID");
  }

  return ms;
}

export function validateAdminExpiryUpdate({
  actor,
  entitlement,
  expiresAt,
  now
} = {}) {
  if (
    actor?.role !== "ADMIN" ||
    actor?.status !== "ACTIVE"
  ) {
    deny("REAL_ADMIN_REQUIRED");
  }

  if (
    !entitlement ||
    entitlement.productScope !== "REAL_INVESTOR" ||
    entitlement.status !== "ACTIVE" ||
    entitlement.authorizationSource !== "ADMIN_UAT" ||
    entitlement.revokedAt != null
  ) {
    deny("REAL_ADMIN_EXPIRY_TARGET_INELIGIBLE");
  }

  const currentTime = timestamp(now);
  const startsAt = timestamp(entitlement.startsAt);
  const previousExpiry = timestamp(entitlement.expiresAt);
  const nextExpiry = timestamp(expiresAt);

  if (
    startsAt > currentTime ||
    previousExpiry <= startsAt
  ) {
    deny("REAL_ADMIN_EXPIRY_TARGET_INELIGIBLE");
  }

  const renewing = previousExpiry <= currentTime;
  const periodStart = renewing ? currentTime : startsAt;

  if (nextExpiry === previousExpiry) {
    deny("REAL_ADMIN_EXPIRY_UNCHANGED");
  }

  if (nextExpiry <= currentTime) {
    deny("REAL_ADMIN_EXPIRY_NOT_FUTURE");
  }

  if (
    nextExpiry <= periodStart ||
    nextExpiry - periodStart >
      MAX_TEMPORARY_SUBSCRIPTION_MS
  ) {
    deny("REAL_ADMIN_EXPIRY_WINDOW_EXCEEDED");
  }

  return Object.freeze({
    startsAt: renewing ? now : entitlement.startsAt,
    previousExpiresAt: entitlement.expiresAt,
    expiresAt,
    status: "ACTIVE"
  });
}
