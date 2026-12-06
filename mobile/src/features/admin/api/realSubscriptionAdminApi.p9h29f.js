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
    expiresAt: data.expiresAt
  };
}

export async function mutateAdminRealSubscription({
  accessToken,
  targetUserId,
  action,
  reason,
  expiresAt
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

  if (
    needsExpiry &&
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
    ...(needsExpiry ? { expiresAt } : {})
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
