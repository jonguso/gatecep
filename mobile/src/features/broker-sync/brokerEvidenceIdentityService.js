import { userGetItem } from "../../services/auth/userStorage";
import { getInvestorProfile } from "../profile/api/investorProfileApi";
import { getUserBrokers } from "../brokers/api/userBrokerApi";
import { resolveCanonicalBrokerId } from "../../services/brokers/brokerAccountStore";

const clean = (value) => String(value ?? "").trim();
const upper = (value) => clean(value).toUpperCase();

const CDSC_MEMBER_CODE_TO_BROKER_ID = Object.freeze({
  B12: "AIB",
  B14: "ABC"
});

export function resolveEvidenceBrokerId(value = "") {
  const normalized = upper(value);
  return resolveCanonicalBrokerId(CDSC_MEMBER_CODE_TO_BROKER_ID[normalized] || normalized);
}

function parseStored(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return null; }
}

export function extractBrokerFileIdentifier(fileName = "") {
  const base = clean(fileName)
    .replace(/\.[^.]+$/i, "")
    .replace(/\s*\(\d+\)\s*$/i, "");
  return base.match(/(?:^|[-_\s])(\d{5,})$/)?.[1] || null;
}

export function buildBrokerAccountKey({ brokerId, clientAccount, tradingAccount } = {}) {
  const broker = upper(brokerId);
  const account = upper(clientAccount ?? tradingAccount);
  return broker && account ? `${broker}|${account}` : null;
}

export function extractStatementIdentity(rows = []) {
  const text = rows.flatMap((row) => Object.entries(row || {}).flat())
    .map(clean).filter(Boolean).join(" | ");
  return {
    tradingAccount: text.match(/\bAcc(?:ount)?\.?\s*[:#-]?\s*(\d{5,})\b/i)?.[1] || null,
    clientCode: text.match(/\bClient(?:\s+(?:Code|Number|No\.?))?\s*[:#-]?\s*(\d{4,})\b/i)?.[1] || null
  };
}

export function extractOrderHistoryIdentity(rows = []) {
  const first = rows.find((row) => row && Object.keys(row).length) || {};
  const entries = Object.entries(first).reduce((result, [key, value]) => {
    result[upper(key).replace(/[^A-Z0-9]/g, "")] = clean(value);
    return result;
  }, {});
  return {
    brokerId: entries.MEMBERCODE || entries.BROKERCODE || null,
    tradingAccount: entries.TRADINGACCOUNT || entries.ACCOUNTNUMBER || null,
    clientCode: entries.CLIENTCODE || entries.CLIENTNUMBER || null,
    clientName: entries.CLIENTNAME || entries.ACCOUNTHOLDER || null
  };
}


const normalizeCds = value => upper(value).replace(/\s+/g, "");
const simulatedBrokerIds = new Set([
  "GDB", "GBD", "GATECEPDEMO", "GATECEPDEMOBROKER",
  "GATECEPPRACTICE", "GATECEPPRACTICEBROKER", "GATECEPBROKER",
  "PRACTICE", "PRACTICEBROKER", "DEMO", "DEMOBROKER",
  "SIM", "SIMULATION", "SIMULATIONBROKER"
]);

function isRealRegisteredBroker(value) {
  const id = upper(value).replace(/[\s_-]+/g, "");
  return Boolean(id) && !id.includes("|") && !simulatedBrokerIds.has(id);
}

function canonicalRegisteredKey(value) {
  const parts = upper(value).split("|");
  if (parts.length !== 2 || !parts[1] || !isRealRegisteredBroker(parts[0])) {
    throw new Error("A registered REAL broker account is required.");
  }
  const brokerId = resolveCanonicalBrokerId(parts[0]);
  if (!brokerId || !isRealRegisteredBroker(brokerId)) {
    throw new Error("A registered REAL broker account is required.");
  }
  return brokerId + "|" + clean(parts[1]);
}

export async function loadRegisteredRealBrokerAccount(brokerAccountKey) {
  const key = canonicalRegisteredKey(brokerAccountKey);
  const result = await getUserBrokers({
    requireCloud: true,
    includeCdsProfile: true
  });
  if (result?.source !== "CLOUD" || !Array.isArray(result.brokers) ||
      !result.cdsProfile || typeof result.cdsProfile !== "object" ||
      Array.isArray(result.cdsProfile)) {
    throw new Error("Authenticated REAL broker identity is unavailable.");
  }

  const realLinks = result.brokers.filter(link =>
    isRealRegisteredBroker(link?.broker)
  );
  const matching = realLinks.filter(link => {
    const client = upper(link.clientNumber);
    if (!client || client.includes("|")) return false;
    return canonicalRegisteredKey(link.broker + "|" + client) === key;
  });

  if (matching.length !== 1 || upper(matching[0].status) !== "ACTIVE" ||
      !clean(matching[0].id)) {
    throw new Error("The selected REAL broker account is not uniquely registered and active.");
  }

  const link = matching[0];
  const cdsNumber = normalizeCds(link.cdsNumber);
  const profile = result.cdsProfile;
  const profileCds = normalizeCds(profile.cdsNumber);
  const otherCds = realLinks.map(item => normalizeCds(item.cdsNumber)).filter(Boolean);
  if (!cdsNumber || (profileCds && profileCds !== cdsNumber) ||
      otherCds.some(value => value !== cdsNumber)) {
    throw new Error("Registered broker CDS identity is missing or conflicts with the investor profile.");
  }

  const brokerId = key.split("|")[0];
  const clientNumber = clean(link.clientNumber);
  return {
    id: "cloud:" + brokerId + ":" + clientNumber,
    brokerId,
    broker: clean(link.broker),
    brokerName: clean(link.broker),
    name: clean(link.broker),
    clientNumber,
    accountNumber: clientNumber,
    tradingAccount: clientNumber,
    cdsNumber,
    connected: true,
    linked: true,
    status: "ACTIVE",
    serverBrokerLinkId: clean(link.id),
    source: "CLOUD",
    cdsVerified: profileCds === cdsNumber &&
      upper(profile.cdsVerificationStatus) === "VERIFIED" &&
      Boolean(clean(profile.cdsVerifiedAt))
  };
}

export async function loadRegisteredRealBrokerCds(brokerAccountKey) {
  return (await loadRegisteredRealBrokerAccount(brokerAccountKey)).cdsNumber;
}

export async function loadVerifiedUserCds({
  requireCloud = false
} = {}) {
  if (requireCloud) {
    const result = await getInvestorProfile();
    const profile = result?.profile;

    if (
      !profile ||
      upper(profile.cdsVerificationStatus) !== "VERIFIED" ||
      !clean(profile.cdsVerifiedAt) ||
      !clean(profile.cdsNumber)
    ) {
      return null;
    }

    return clean(profile.cdsNumber);
  }

  const brokerProfiles = parseStored(await userGetItem("brokerProfiles"));
  const brokerAccounts = parseStored(await userGetItem("brokerAccounts"));
  const candidates = [
    parseStored(await userGetItem("cdsProfile")),
    parseStored(await userGetItem("brokerProfile")),
    parseStored(await userGetItem("defaultBrokerProfile")),
    parseStored(await userGetItem("cloudBrokerProfile")),
    ...(Array.isArray(brokerProfiles) ? brokerProfiles : []),
    ...(Array.isArray(brokerAccounts) ? brokerAccounts : [])
  ];
  return clean(candidates.find((item) => clean(item?.cdsNumber))?.cdsNumber) || null;
}

export function validateBrokerEvidenceIdentity({
  fileName, userCds, brokerId, clientAccount, tradingAccount, internalIdentity = null,
  expectedAccountKey = null
} = {}) {
  const brokerFileIdentifier = extractBrokerFileIdentifier(fileName);
  const cdsNumber = clean(userCds);
  const normalizedBrokerId = upper(brokerId);
  const normalizedClientAccount = clean(clientAccount ?? tradingAccount);
  const brokerAccountKey = buildBrokerAccountKey({
    brokerId: normalizedBrokerId,
    clientAccount: normalizedClientAccount
  });
  const errors = [];
  if (!cdsNumber) errors.push("Register the broker CDS number before uploading broker evidence.");
  if (!normalizedBrokerId) errors.push("Broker ID is required.");
  if (!normalizedClientAccount) errors.push("Broker client account is required.");
  if (!brokerFileIdentifier && !internalIdentity?.tradingAccount) {
    errors.push("The broker evidence must identify the investor CDS in the document or filename.");
  }
  if (cdsNumber && brokerFileIdentifier && cdsNumber !== brokerFileIdentifier) {
    errors.push("This file belongs to a different CDS investor.");
  }
  if (expectedAccountKey && brokerAccountKey && expectedAccountKey !== brokerAccountKey) {
    errors.push("This evidence belongs to a different broker trading account.");
  }
  if (internalIdentity?.brokerId && normalizedBrokerId && resolveEvidenceBrokerId(internalIdentity.brokerId) !== normalizedBrokerId) {
    errors.push("The broker inside the file does not match the selected broker.");
  }
  if (internalIdentity?.clientCode && normalizedClientAccount && clean(internalIdentity.clientCode) !== normalizedClientAccount) {
    errors.push("The client account inside the file does not match the selected broker account.");
  }
  if (internalIdentity?.tradingAccount && cdsNumber && clean(internalIdentity.tradingAccount) !== cdsNumber) {
    errors.push("The CDS account inside the file does not match this investor.");
  }
  return {
    ok: errors.length === 0, errors, cdsNumber: cdsNumber || null,
    brokerId: normalizedBrokerId || null,
    clientAccount: normalizedClientAccount || null,
    tradingAccount: normalizedClientAccount || null,
    brokerAccountKey, brokerFileIdentifier,
    identityStatus: errors.length ? "REJECTED" : "VERIFIED"
  };
}

export function requireValidBrokerEvidenceIdentity(input) {
  const result = validateBrokerEvidenceIdentity(input);
  if (!result.ok) throw new Error(result.errors[0]);
  return result;
}
