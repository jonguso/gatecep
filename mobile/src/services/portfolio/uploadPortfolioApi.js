import { Platform } from "react-native";
import { getStoredAccessToken } from "../../features/auth/storage/authStorage";
import { readRealGrant } from "../../features/auth/realGrantSession.uat01j3";
import { readProductMode } from "../../features/auth/realProductModeSession.uat01k1";
import { resolveAuthenticatedBrokerLink } from "../../features/transactions/api/transactionHistoryApi";
import { readBrokerUploadDocumentPair } from "../../features/broker-sync/brokerUploadDocumentSession";

import { API_URL } from "../../config/apiConfig";
import { getCurrentSession } from "../../auth/authStore";

export async function uploadConfirmedPortfolio(portfolio = [], tokenOverride = null) {
  const session = await getCurrentSession();

const token =
  tokenOverride ||
  session?.token ||
  session?.accessToken ||
  session?.user?.token ||
  session?.user?.accessToken;

  if (!token) {
    throw new Error("Authentication token missing");
  }

  const cleanPortfolio = (portfolio || []).filter((h) => {
    const symbol = String(h.symbol || "").trim().toUpperCase();
    const quantity = Number(h.quantity || 0);

    return symbol && symbol !== "N/A" && quantity > 0;
  });

  console.log(
    "Uploading confirmed portfolio:",
    cleanPortfolio.length,
    "valid of",
    portfolio.length
  );

  if (!cleanPortfolio.length) {
    throw new Error("No valid holdings to upload");
  }

  const response = await fetch(`${API_URL}/user-portfolio`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      holdings: cleanPortfolio
    })
  });

  const data = await response.json();

  if (!response.ok || data.ok === false) {
    throw new Error(data.error || "Unable to upload confirmed portfolio");
  }

  return data;
}

function appendOriginalDocument(form, field, file) {
  if (!file?.name) {
    throw new Error("The original broker document is unavailable.");
  }

  if (Platform.OS === "web") {
    if (!file.file) {
      throw new Error(
        "Select the original broker document again."
      );
    }

    form.append(field, file.file, file.name);
    return;
  }

  if (!file.uri) {
    throw new Error(
      "Select the original broker document again."
    );
  }

  const extension = file.name
    .split(".")
    .pop()
    .toLowerCase();

  const mimeTypes = {
    csv: "text/csv",
    pdf: "application/pdf",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  };

  form.append(field, {
    uri: file.uri,
    name: file.name,
    type: file.mimeType ||
      mimeTypes[extension] ||
      "application/octet-stream"
  });
}

function uncertainReplacementError() {
  const error = new Error(
    "The replacement outcome could not be confirmed. " +
    "Refresh your REAL portfolio before attempting another replacement."
  );

  error.code = "BROKER_SNAPSHOT_OUTCOME_UNKNOWN";
  return error;
}

export async function replaceAuthoritativeBrokerPortfolio({
  brokerAccountKey,
  confirmedPreview
} = {}) {
  const token = await getStoredAccessToken();
  const grant = token ? readRealGrant(token) : null;

  if (
    !token ||
    readProductMode(token) !== "REAL" ||
    !grant
  ) {
    throw new Error(
      "Reauthenticate to REAL before confirming replacement."
    );
  }

  if (
    !brokerAccountKey ||
    !confirmedPreview ||
    confirmedPreview.brokerAccountKey !== brokerAccountKey
  ) {
    throw new Error(
      "The confirmed broker preview is unavailable."
    );
  }

  const link = await resolveAuthenticatedBrokerLink({
    brokerAccountKey
  });

  const documents = await readBrokerUploadDocumentPair({
    brokerAccountKey
  });

  const form = new FormData();

  form.append("brokerLinkId", link.brokerLinkId);
  form.append("confirmed", "true");
  form.append(
    "confirmedPreview",
    JSON.stringify(confirmedPreview)
  );

  appendOriginalDocument(
    form,
    "valuation",
    documents.valuation
  );

  appendOriginalDocument(
    form,
    "cash",
    documents.cash
  );

  const currentToken = await getStoredAccessToken();

  if (
    currentToken !== token ||
    readProductMode(token) !== "REAL" ||
    readRealGrant(token) !== grant
  ) {
    throw new Error(
      "REAL authorization changed. Reauthenticate and select the documents again."
    );
  }

  let response;
  let data;

  try {
    response = await fetch(
      API_URL + "/user-portfolio/authoritative-snapshot",
      {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + token,
          "X-Real-Grant": grant
        },
        body: form
      }
    );

    data = await response.json();
  } catch {
    throw uncertainReplacementError();
  }

  if (
    response.status >= 500 ||
    (response.ok && data?.ok !== true)
  ) {
    throw uncertainReplacementError();
  }

  if (!response.ok) {
    const code =
      typeof data?.code === "string"
        ? data.code
        : "BROKER_SNAPSHOT_REJECTED";

    const error = new Error(
      "Broker replacement rejected: " + code
    );

    error.code = code;
    error.status = response.status;

    throw error;
  }

  return data;
}
