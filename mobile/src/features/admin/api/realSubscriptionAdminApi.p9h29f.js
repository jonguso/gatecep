import { API_URL } from "../../../config/apiConfig";

const BASE = `${API_URL}/admin/real-subscriptions`;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ACTIONS = new Set([
  "activate",
  "suspend",
  "revoke",
  "update-expiry"
]);

export const REAL_SUBSCRIPTION_PLAN_LABELS = Object.freeze({
  TRIAL: "Trial (up to 30 days)",
  MONTHLY: "Monthly (1 month)",
  QUARTERLY: "Quarterly (3 months)",
  SEMIANNUAL: "Semiannual (6 months)",
  ANNUAL: "Annual (1 year)",
  THREE_YEAR: "3 years"
});

const isPlan = code => typeof code === "string" && Object.hasOwn(REAL_SUBSCRIPTION_PLAN_LABELS, code);

const STATUSES = new Set([
  "NONE",
  "ACTIVE",
  "EXPIRED",
  "SUSPENDED",
  "REVOKED"
]);

function validateIdentity(accessToken, targetUserId) {
  if (
    typeof accessToken !== "string" ||
    !accessToken.trim()
  ) {
    throw new Error("ADMIN_AUTH_REQUIRED");
  }

  if (
    typeof targetUserId !== "string" ||
    !UUID.test(targetUserId)
  ) {
    throw new Error("ADMIN_TARGET_INVALID");
  }
}

async function request(url, accessToken, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Cache-Control": "no-store",
      ...(options.body
        ? { "Content-Type": "application/json" }
        : {})
    }
  });

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error("ADMIN_SUBSCRIPTION_RESPONSE_INVALID");
  }

  if (!response.ok || data?.ok !== true) {
    const error = new Error(
      data?.code ||
      data?.error ||
      "ADMIN_SUBSCRIPTION_OPERATION_FAILED"
    );

    error.status = response.status;
    throw error;
  }

  return data;
}

export async function loadAdminRealSubscription({
  accessToken,
  targetUserId
}) {
  validateIdentity(accessToken, targetUserId);

  const data = await request(
    `${BASE}/status/${encodeURIComponent(targetUserId)}`,
    accessToken
  );

  if (
    (data.planCode != null && !isPlan(data.planCode)) ||
    (Object.hasOwn(data, "planCode") !== Object.hasOwn(data, "authorizationSource")) ||
    (Object.hasOwn(data, "authorizationSource") &&
      (data.status === "NONE"
        ? data.planCode !== null || data.authorizationSource !== null
        : !["ADMIN_UAT", "VERIFIED_PAYMENT"].includes(data.authorizationSource))) ||
    (data.authorizationSource != null && !["ADMIN_UAT", "VERIFIED_PAYMENT"].includes(data.authorizationSource)) ||
    data.targetUserId !== targetUserId ||
    data.scope !== "REAL_INVESTOR" ||
    !STATUSES.has(
      data.status === "CANCELLED"
        ? "REVOKED"
        : data.status
    ) ||
    (
      data.status === "NONE" &&
      data.expiresAt !== null
    ) ||
    (
      data.status !== "NONE" &&
      (
        typeof data.expiresAt !== "string" ||
        !Number.isFinite(Date.parse(data.expiresAt))
      )
    )
  ) {
    throw new Error("ADMIN_SUBSCRIPTION_STATUS_INVALID");
  }

  return {
    status: data.status === "CANCELLED"
      ? "REVOKED"
      : data.status,
    expiresAt: data.expiresAt,
    planCode: data.planCode ?? null,
    authorizationSource: data.authorizationSource ?? null,
    plansSupported: Object.hasOwn(data, "planCode") && Object.hasOwn(data, "authorizationSource")
  };
}

export async function mutateAdminRealSubscription({
  accessToken,
  targetUserId,
  action,
  reason,
  expiresAt,
  planCode
}) {
  validateIdentity(accessToken, targetUserId);

  if (!ACTIONS.has(action)) {
    throw new Error("ADMIN_SUBSCRIPTION_ACTION_INVALID");
  }

  const cleanReason = String(reason || "").trim();

  if (
    cleanReason.length < 8 ||
    cleanReason.length > 500
  ) {
    throw new Error(
      "Administrative reason must contain 8–500 characters."
    );
  }

  const needsExpiry =
    action === "activate" ||
    action === "update-expiry";

  if (planCode !== undefined && (!needsExpiry || !isPlan(planCode))) {
    throw new Error("ADMIN_SUBSCRIPTION_PLAN_INVALID");
  }
  const commercial = needsExpiry && planCode !== undefined && planCode !== "TRIAL";
  if (commercial && expiresAt !== undefined) {
    throw new Error("ADMIN_SUBSCRIPTION_PLAN_EXPIRY_FORBIDDEN");
  }

  if (
    needsExpiry && !commercial &&
    (
      typeof expiresAt !== "string" ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      new Date(expiresAt).toISOString() !== expiresAt
    )
  ) {
    throw new Error("ADMIN_SUBSCRIPTION_EXPIRY_INVALID");
  }

  const body = {
    targetUserId,
    reason: cleanReason,
    ...(needsExpiry && !commercial ? { expiresAt } : {}),
    ...(needsExpiry && planCode !== undefined ? { planCode } : {})
  };

  return request(
    `${BASE}/${action}`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify(body)
    }
  );
}
