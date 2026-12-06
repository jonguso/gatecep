import { API_URL } from "../../../config/apiConfig";

const VALID_STATUSES = new Set([
  "NONE",
  "ACTIVE",
  "EXPIRED",
  "SUSPENDED",
  "REVOKED"
]);

export async function getMyRealSubscription(accessToken) {
  if (typeof accessToken !== "string" || !accessToken) {
    throw new Error("AUTH_SESSION_MISSING");
  }

  const response = await fetch(
    `${API_URL}/subscriptions/me`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Cache-Control": "no-store"
      }
    }
  );

  const data = await response.json();

  if (
    !response.ok ||
    data?.ok !== true ||
    data?.scope !== "REAL_INVESTOR" ||
    !VALID_STATUSES.has(data?.status)
  ) {
    throw new Error(
      data?.code || "SUBSCRIPTION_STATUS_UNAVAILABLE"
    );
  }

  if (
    data.status !== "NONE" &&
    (
      typeof data.expiresAt !== "string" ||
      !Number.isFinite(Date.parse(data.expiresAt))
    )
  ) {
    throw new Error("SUBSCRIPTION_EXPIRY_INVALID");
  }

  if (
    data.status === "NONE" &&
    data.expiresAt !== null
  ) {
    throw new Error("SUBSCRIPTION_STATUS_INVALID");
  }

  return Object.freeze({
    status: data.status,
    expiresAt: data.expiresAt
  });
}
