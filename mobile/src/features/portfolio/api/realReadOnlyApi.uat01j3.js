// AUTH-UAT-01J3-P4P-R6W-R22
//
// REAL investor read-only API adapter.
//
// This module never performs broker uploads,
// portfolio replacements, Practice mutations,
// or simulated trade execution.
//
// REAL data requires a matching, unexpired,
// session-bound grant on every request.

import { API_URL } from "../../../config/apiConfig";

import {
  getStoredAccessToken
} from "../../auth/storage/authStorage";

import {
  readRealGrant,
  clearRealGrant,
  getRealGrantExpiry
} from "../../auth/realGrantSession.uat01j3";
import { readProductMode } from "../../auth/realProductModeSession.uat01k1";
import { validateRealOperationalEvidence } from "../../analytics/realOperationalEvidenceService";
import { validateRealValuationHistory } from "../../performance/realValuationHistoryService";

export class RealReadAuthorizationError extends Error {
  constructor(
    message = "REAL authorization is required.",
    code = "REAL_STEP_UP_REQUIRED",
    status = 403
  ) {
    super(message);

    this.name = "RealReadAuthorizationError";
    this.code = code;
    this.status = status;
  }
}

async function requireRealHeaders() {
  const accessToken = await getStoredAccessToken();

  if (
    typeof accessToken !== "string" ||
    !accessToken
  ) {
    clearRealGrant();

    throw new RealReadAuthorizationError(
      "Sign in before accessing your REAL portfolio.",
      "AUTH_REQUIRED",
      401
    );
  }

  const realGrant = readRealGrant(accessToken);

  if (!realGrant) {
    throw new RealReadAuthorizationError(
      "Reauthenticate to access your REAL portfolio."
    );
  }

  return {
    accessToken,
    realGrant,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "X-Real-Grant": realGrant,
      "Cache-Control": "no-store"
    }
  };
}

async function readJson(response) {
  const text = await response.text();

  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      error: "Invalid REAL portfolio response"
    };
  }
}

async function realGet(path, historyIdentity = null) {
  const identity = await requireRealHeaders();

  // The history request additionally binds the product selection and expiry.
  if (historyIdentity && (
    identity.accessToken !== historyIdentity.token ||
    identity.realGrant !== historyIdentity.grant ||
    readProductMode(identity.accessToken) !== "REAL" ||
    getRealGrantExpiry(identity.accessToken) !== historyIdentity.expiry
  )) throw new RealReadAuthorizationError();

  // Recheck the grant immediately before dispatch.
  if (
    readRealGrant(identity.accessToken) !==
    identity.realGrant
  ) {
    throw new RealReadAuthorizationError();
  }

  let response;

  try {
    response = await fetch(
      `${API_URL}${path}`,
      {
        method: "GET",
        headers: identity.headers,
        cache: "no-store"
      }
    );
  } catch {
    throw new Error(
      "REAL portfolio service is currently unavailable."
    );
  }

  const data = await readJson(response);

  if (
    response.status === 401 ||
    response.status === 403
  ) {
    // A delayed rejection must not revoke a newer
    // authorization grant or a different login.
    const currentAccessToken =
      await getStoredAccessToken();

    if (
      currentAccessToken === identity.accessToken &&
      (!historyIdentity || readProductMode(currentAccessToken) === "REAL") &&
      readRealGrant(currentAccessToken) ===
        identity.realGrant
    ) {
      clearRealGrant();
    }

    throw new RealReadAuthorizationError(
      data?.error ||
        "REAL authorization has expired or was denied.",
      data?.code ||
        "REAL_STEP_UP_REQUIRED",
      response.status
    );
  }

  if (!response.ok || data?.ok !== true) {
    if (historyIdentity && response.status === 503 &&
        ["REAL_VALUATION_HISTORY_HELD", "REAL_LOCAL_UAT_ROUTE_HELD"].includes(data?.code)) {
      const held = new Error("REAL_VALUATION_HISTORY_HELD");
      held.code = "REAL_VALUATION_HISTORY_HELD";
      throw held;
    }
    throw new Error(
      data?.error ||
        "Unable to retrieve REAL portfolio data."
    );
  }

  // Do not return financial data if the local
  // session/grant changed during the request.
  const currentAccessToken =
    await getStoredAccessToken();

  if (
    currentAccessToken !== identity.accessToken ||
    readRealGrant(currentAccessToken) !==
      identity.realGrant ||
    (historyIdentity && (
      readProductMode(currentAccessToken) !== "REAL" ||
      getRealGrantExpiry(currentAccessToken) !== historyIdentity.expiry
    ))
  ) {
    throw new RealReadAuthorizationError(
      "REAL session changed during the request."
    );
  }

  return data;
}

export async function getRealPortfolio(options = {}) {
  const broker = options?.broker ?? "ALL";

  if (
    typeof broker !== "string" ||
    !broker.trim() ||
    broker !== broker.trim()
  ) {
    throw new Error("REAL_BROKER_ACCOUNT_INVALID");
  }

  if (broker === "ALL") {
    return realGet("/user-portfolio");
  }

  const brokerIdentity = broker
    .split("|")[0]
    .trim()
    .toUpperCase();

  if (
    /^(GDB|GATECEP.*|PRACTICE.*|DEMO.*|SIM|SIMULATION.*)$/
      .test(brokerIdentity)
  ) {
    throw new Error("PRACTICE_ACCOUNT_FORBIDDEN");
  }

  return realGet(
    "/user-portfolio?broker=" + encodeURIComponent(broker)
  );
}

export async function getRealPortfolioAccounts() {
  return realGet("/user-portfolio/accounts");
}

export async function getRealCash() {
  return realGet("/user-cash");
}

// Independent, exact read of current account evidence, bound to REAL session.
export async function getRealOperationalEvidence() {
  const token = await getStoredAccessToken();
  if (readProductMode(token) !== "REAL") throw new RealReadAuthorizationError();
  const grant = readRealGrant(token), expiry = getRealGrantExpiry(token);
  if (!grant || !Number.isFinite(expiry) || expiry <= Date.now()) throw new RealReadAuthorizationError();
  const result = await realGet("/user-portfolio/operational-evidence", { token, grant, expiry });
  return validateRealOperationalEvidence(result);
}

// Exact protected server route. No user, account, or historical-date argument.
export async function getRealValuationHistory() {
  const token = await getStoredAccessToken();
  if (readProductMode(token) !== "REAL") throw new RealReadAuthorizationError();
  const grant = readRealGrant(token), expiry = getRealGrantExpiry(token);
  if (!grant || !Number.isFinite(expiry) || expiry <= Date.now()) throw new RealReadAuthorizationError();
  const result = await realGet("/portfolio-performance/valuations", { token, grant, expiry });
  return validateRealValuationHistory(result);
}
