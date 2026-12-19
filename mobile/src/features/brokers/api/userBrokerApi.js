import { readRealGrant } from "../../auth/realGrantSession.uat01j3";
import { readProductMode } from "../../auth/realProductModeSession.uat01k1";

function requireUploadRealGrant(token) {
  const grant = token ? readRealGrant(token) : null;
  if (!token || readProductMode(token) !== "REAL" || !grant) {
    const error = new Error("REAL_STEP_UP_REQUIRED");
    error.code = "REAL_STEP_UP_REQUIRED";
    error.status = 403;
    throw error;
  }
  return grant;
}

import { API_URL } from "../../../config/apiConfig";
import { getStoredAccessToken } from "../../auth/storage/authStorage";
import { userGetItem } from "../../../services/auth/userStorage";

async function loadLocalBrokerFallback() {
  const [defaultRaw, legacyRaw] = await Promise.all([
    userGetItem("defaultBrokerProfile").catch(() => null),
    userGetItem("brokerProfile").catch(() => null)
  ]);

  const raw = defaultRaw || legacyRaw;
  if (!raw) return [];

  try {
    const broker = JSON.parse(raw);
    return broker ? [broker] : [];
  } catch {
    return [];
  }
}

export async function getUserBrokers({
  requireCloud = false,
  includeCdsProfile = false
} = {}) {
  if (includeCdsProfile && requireCloud !== true) {
    throw new Error("REAL_CLOUD_BROKER_IDENTITY_REQUIRED");
  }
  try {
    const token = await getStoredAccessToken();

    const url = `${API_URL}/user-brokers` +
      (includeCdsProfile ? "?includeCdsProfile=1" : "");
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Real-Grant": requireUploadRealGrant(token)
      }
    });

    const data = await response.json();

    if (!response.ok || data?.ok === false) {
      const error = new Error(data?.error || data?.code || "Unable to load brokers");
      error.status = response.status;
      error.code = data?.code || "BROKER_LOAD_FAILED";
      throw error;
    }

    const cloudBrokers = Array.isArray(data)
      ? data
      : Array.isArray(data?.brokers)
        ? data.brokers
        : data?.broker
          ? [data.broker]
          : [];

    if (requireCloud || cloudBrokers.length) {
      return {
        ok: true,
        brokers: cloudBrokers,
        source: "CLOUD",
        ...(includeCdsProfile ? { cdsProfile: data?.cdsProfile ?? null } : {})
      };
    }
  } catch (error) {
    if (requireCloud) throw error;

    console.log("Cloud broker load fallback:", error.message);
  }

  return {
    ok: true,
    brokers: await loadLocalBrokerFallback(),
    source: "LOCAL_PROFILE"
  };
}

export async function addUserBroker(payload) {
  const token = await getStoredAccessToken();

  const response = await fetch(`${API_URL}/user-brokers`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Real-Grant": requireUploadRealGrant(token),
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json();

  if (!response.ok || !data.ok) {
    const error = new Error(data?.error || data?.code || "Unable to add broker");
    error.status = response.status;
    error.code = data?.code || "BROKER_REGISTRATION_FAILED";
    throw error;
  }

  return data.broker;
}
