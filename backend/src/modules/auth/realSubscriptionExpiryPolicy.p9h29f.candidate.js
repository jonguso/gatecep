/*
 * GateCEP P9H29F — ADMIN subscription expiry policy.
 *
 * Isolated candidate.
 * No database access, routing, or activation.
 */

export const MAX_TEMPORARY_SUBSCRIPTION_MS =
  30 * 24 * 60 * 60 * 1000;

// Commercial term codes describe duration only. No payment authority or price.
export const COMMERCIAL_PLAN_MONTHS = Object.freeze({
  MONTHLY: 1,
  QUARTERLY: 3,
  SEMIANNUAL: 6,
  ANNUAL: 12,
  THREE_YEAR: 36
});

export function isCommercialPlan(code) {
  return typeof code === "string" && Object.hasOwn(COMMERCIAL_PLAN_MONTHS, code);
}

export function isSubscriptionPlan(code) {
  return code === "TRIAL" || isCommercialPlan(code);
}

// UTC calendar months; clamp to the last day of the destination month.
// Never use 30-day approximations or the administrator's device clock.
export function commercialPlanExpiry(startsAt, planCode) {
  if (!isCommercialPlan(planCode)) deny("REAL_ADMIN_PLAN_INVALID");
  const start = new Date(timestamp(startsAt));
  const day = start.getUTCDate();
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() + COMMERCIAL_PLAN_MONTHS[planCode]);
  const last = new Date(start.getTime());
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  start.setUTCDate(Math.min(day, last.getUTCDate()));
  const result = start.toISOString();
  timestamp(result);
  return result;
}

// Omitted plan is the legacy trial request, never an implicit commercial plan.
export function validatePlanRequest({ planCode, expiresAt } = {}) {
  const selected = planCode === undefined ? "TRIAL" : planCode;
  if (!isSubscriptionPlan(selected)) deny("REAL_ADMIN_PLAN_INVALID");
  if (isCommercialPlan(selected)) {
    if (expiresAt !== undefined) deny("REAL_ADMIN_PLAN_EXPIRY_FORBIDDEN");
  } else {
    timestamp(expiresAt);
  }
  return selected;
}

export function validateAdminActivationExpiry({ planCode, expiresAt, now }) {
  const selected = validatePlanRequest({ planCode, expiresAt });
  const start = timestamp(now);
  const end = isCommercialPlan(selected) ? commercialPlanExpiry(now, selected) : expiresAt;
  if (timestamp(end) <= start) deny("REAL_ADMIN_EXPIRY_REQUIRED");
  if (selected === "TRIAL" && timestamp(end) - start > MAX_TEMPORARY_SUBSCRIPTION_MS) {
    deny("REAL_ADMIN_EXPIRY_WINDOW_EXCEEDED");
  }
  return Object.freeze({ startsAt: now, expiresAt: end, planCode: selected });
}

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
  planCode,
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
  const selected = validatePlanRequest({ planCode, expiresAt });
  const previousPlan = entitlement.planCode ?? null;
  if (previousPlan !== null && !isSubscriptionPlan(previousPlan)) {
    deny("REAL_ADMIN_PLAN_INVALID");
  }
  // Legacy NULL plan is trial-compatible only if its original window fits.
  // Never guess the plan of a longer or payment-authorized historical record.
  if (previousPlan === null && previousExpiry - startsAt > MAX_TEMPORARY_SUBSCRIPTION_MS) {
    deny("REAL_ADMIN_EXPIRY_TARGET_INELIGIBLE");
  }
  if (isCommercialPlan(previousPlan) && selected === "TRIAL") {
    deny("REAL_ADMIN_PLAN_TRANSITION_INVALID");
  }

  if (
    startsAt > currentTime ||
    previousExpiry <= startsAt
  ) {
    deny("REAL_ADMIN_EXPIRY_TARGET_INELIGIBLE");
  }

  const renewing = previousExpiry <= currentTime;
  const periodStart = renewing ? currentTime : startsAt;
  const startIso = renewing ? now : entitlement.startsAt;
  const nextIso = isCommercialPlan(selected)
    ? commercialPlanExpiry(startIso, selected)
    : expiresAt;
  const nextExpiry = timestamp(nextIso);

  // Active commercial plan changes are longer terms from the existing
  // period start, not cumulative extensions. An identical retry cannot add time.
  if (!renewing && isCommercialPlan(selected) && nextExpiry < previousExpiry) {
    deny("REAL_ADMIN_PLAN_TRANSITION_INVALID");
  }

  if (nextExpiry === previousExpiry) {
    deny("REAL_ADMIN_EXPIRY_UNCHANGED");
  }

  if (nextExpiry <= currentTime) {
    deny("REAL_ADMIN_EXPIRY_NOT_FUTURE");
  }

  if (
    nextExpiry <= periodStart ||
    (selected === "TRIAL" && nextExpiry - periodStart >
      MAX_TEMPORARY_SUBSCRIPTION_MS)
  ) {
    deny("REAL_ADMIN_EXPIRY_WINDOW_EXCEEDED");
  }

  return Object.freeze({
    startsAt: renewing ? now : entitlement.startsAt,
    previousExpiresAt: entitlement.expiresAt,
    expiresAt: nextIso,
    planCode: selected,
    status: "ACTIVE"
  });
}
