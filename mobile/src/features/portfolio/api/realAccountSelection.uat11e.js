import {
  readRealGrant
} from "../../auth/realGrantSession.uat01j3";

import {
  readProductMode
} from "../../auth/realProductModeSession.uat01k1";

let current = null;

export function clearRealAccountSelection() {
  current = null;
}

export function saveRealAccountSelection(
  accessToken,
  broker
) {
  const grant = readRealGrant(accessToken);

  if (
    readProductMode(accessToken) !== "REAL" ||
    !grant ||
    typeof broker !== "string" ||
    !broker.trim() ||
    broker !== broker.trim()
  ) {
    throw new Error("REAL_ACCOUNT_SELECTION_INVALID");
  }

  current = Object.freeze({
    accessToken,
    grant,
    broker
  });
}

export function readRealAccountSelection(accessToken) {
  if (
    readProductMode(accessToken) !== "REAL" ||
    !readRealGrant(accessToken)
  ) {
    current = null;
    return null;
  }

  if (
    !current ||
    current.accessToken !== accessToken ||
    current.grant !== readRealGrant(accessToken)
  ) {
    current = null;
    return "ALL";
  }

  return current.broker;
}
