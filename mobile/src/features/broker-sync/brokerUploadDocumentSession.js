import {
  getStoredAccessToken
} from "../auth/storage/authStorage";

import {
  readRealGrant
} from "../auth/realGrantSession.uat01j3";

import {
  readProductMode
} from "../auth/realProductModeSession.uat01k1";

const documents = new Map();
const MAX_AGE_MS = 15 * 60 * 1000;

let sessionToken = null;
let sessionGrant = null;

function normalizeKey(value) {
  const key = String(value || "").trim().toUpperCase();

  if (!key.includes("|")) {
    throw new Error("A selected broker account is required.");
  }

  const broker = key.split("|")[0];

  if (!["AIB", "ABC"].includes(broker)) {
    throw new Error("A supported REAL broker account is required.");
  }

  return key;
}

async function requireSession() {
  const token = await getStoredAccessToken();
  const grant = token ? readRealGrant(token) : null;

  if (
    !token ||
    readProductMode(token) !== "REAL" ||
    !grant
  ) {
    documents.clear();
    sessionToken = null;
    sessionGrant = null;

    throw new Error(
      "Reauthenticate to REAL before uploading broker evidence."
    );
  }

  if (
    sessionToken !== token ||
    sessionGrant !== grant
  ) {
    documents.clear();
    sessionToken = token;
    sessionGrant = grant;
  }

  for (const [key, record] of documents) {
    if (Date.now() - record.retainedAt > MAX_AGE_MS) {
      documents.delete(key);
    }
  }

  return token;
}

function documentKey(accountKey, reportType) {
  const key = normalizeKey(accountKey);
  const type = String(reportType || "").toLowerCase();

  if (!["valuation", "cash"].includes(type)) {
    throw new Error("Unsupported broker document type.");
  }

  return key + ":" + type;
}

export async function retainBrokerUploadDocument({
  brokerAccountKey,
  reportType,
  file
}) {
  await requireSession();

  const key = documentKey(brokerAccountKey, reportType);

  if (!file?.name || (!file?.uri && !file?.file)) {
    throw new Error("The original broker document is unavailable.");
  }

  if (String(reportType).toLowerCase() === "valuation") {
    documents.delete(
      documentKey(brokerAccountKey, "cash")
    );
  }

  documents.set(key, {
    file,
    retainedAt: Date.now()
  });
}

export async function readBrokerUploadDocument({
  brokerAccountKey,
  reportType
}) {
  await requireSession();

  const key = documentKey(brokerAccountKey, reportType);
  const record = documents.get(key);

  if (!record) {
    throw new Error(
      "The original broker document is no longer available. Select it again."
    );
  }

  return record.file;
}

export async function readBrokerUploadDocumentPair({
  brokerAccountKey
}) {
  await requireSession();

  const valuation = documents.get(
    documentKey(brokerAccountKey, "valuation")
  );

  const cash = documents.get(
    documentKey(brokerAccountKey, "cash")
  );

  if (!valuation || !cash) {
    throw new Error(
      "Select both the original valuation and matching broker statement before confirming replacement."
    );
  }

  return {
    valuation: valuation.file,
    cash: cash.file
  };
}

export function clearBrokerUploadAccountDocuments(
  brokerAccountKey
) {
  documents.delete(
    documentKey(brokerAccountKey, "valuation")
  );

  documents.delete(
    documentKey(brokerAccountKey, "cash")
  );
}

export function clearBrokerUploadDocuments() {
  documents.clear();
  sessionToken = null;
  sessionGrant = null;
}
