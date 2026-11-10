import { userGetItem, userSetItem } from "../auth/userStorage";
import { findBrokerById } from "./brokerRegistry";

const CDS_PROFILE_KEY = "cdsProfile";
const BROKER_ACCOUNTS_KEY = "brokerAccounts";
const DEFAULT_BROKER_KEY = "defaultBrokerProfile";
const LEGACY_BROKER_PROFILE_KEY = "brokerProfile";
const LEGACY_BROKER_PROFILES_KEY = "brokerProfiles";

let brokerAccountOperationTail = Promise.resolve();

function withBrokerAccountOperation(operation) {
  const pending = brokerAccountOperationTail.then(operation);

  brokerAccountOperationTail = pending.then(
    () => undefined,
    () => undefined
  );

  return pending;
}


function cleanText(value) { return String(value ?? "").trim(); }

export function resolveCanonicalBrokerId(value = "") {
  const raw = cleanText(value).toUpperCase();
  if (!raw) return null;
  if (["AIB","AIB-AXYS","AIB AXYS"].includes(raw)) return "AIB";
  if (["ABC","ABC CAPITAL"].includes(raw)) return "ABC";
  if (["NCBA","NCBA INVESTMENT BANK"].includes(raw)) return "NCBA";
  if (["DYER","DYER & BLAIR","DYER AND BLAIR"].includes(raw)) return "DYER";
  if (["FAIDA","FAIDA INVESTMENT BANK"].includes(raw)) return "FAIDA";
  if (["STANDARD INVESTMENT BANK","SIB"].includes(raw)) return "SIB";
  if (["GATECEP-DEMO","GATECEP DEMO","GATECEP_PRACTICE","GATECEP PRACTICE","GATECEP BROKER","SIM","SIMULATION BROKER"].includes(raw)) return "GATECEP_PRACTICE";
  return raw.replace(/[^A-Z0-9]+/g, "_");
}

export async function migrateLegacyBrokerProfileToCanonicalAccounts() {
  return withBrokerAccountOperation(async () => {
  const existing = await loadBrokerAccounts();
  if (existing.length > 0) return { migrated:false, reason:"CANONICAL_ACCOUNTS_ALREADY_PRESENT", accounts:existing };

  const [legacyRaw, legacyProfilesRaw, defaultRaw] = await Promise.all([
    userGetItem(LEGACY_BROKER_PROFILE_KEY),
    userGetItem(LEGACY_BROKER_PROFILES_KEY),
    userGetItem(DEFAULT_BROKER_KEY)
  ]);

  let legacy = null;
  for (const raw of [legacyRaw, defaultRaw]) {
    if (!raw) continue;
    try { const parsed=JSON.parse(raw); if (parsed && typeof parsed==="object") { legacy=parsed; break; } } catch {}
  }
  if (!legacy && legacyProfilesRaw) {
    try { const parsed=JSON.parse(legacyProfilesRaw); if (Array.isArray(parsed) && parsed.length) legacy=parsed[0]; } catch {}
  }
  if (!legacy) return { migrated:false, reason:"NO_LEGACY_PROFILE", accounts:[] };

  const brokerLabel=cleanText(legacy.broker||legacy.brokerName||legacy.name||legacy.selectedBroker);
  const brokerId=resolveCanonicalBrokerId(brokerLabel);
  if (!brokerId) return { migrated:false, reason:"LEGACY_BROKER_ID_UNAVAILABLE", accounts:[] };

  const now=new Date().toISOString();
  const broker=findBrokerById(brokerId||"GATECEP_PRACTICE");
  const brokerName=brokerLabel||cleanText(broker?.name)||brokerId;
  const account={
    id:brokerId, brokerId, brokerName, broker:brokerName, name:brokerName,
    shortName:cleanText(broker?.shortName)||brokerId,
    nickname:cleanText(legacy.nickname)||cleanText(broker?.shortName)||brokerName,
    accountNumber:cleanText(legacy.accountNumber||legacy.clientNumber),
    clientNumber:cleanText(legacy.clientNumber||legacy.accountNumber),
    cdsNumber:cleanText(legacy.cdsNumber), connected:true, linked:true, status:"ACTIVE",
    connectionMode:legacy.connectionMode||"MIGRATED_LEGACY_PROFILE",
    apiMode:legacy.apiMode||"PENDING_BROKER_API", defaultBroker:true,
    feeSchedule:legacy.feeSchedule||null, migrationSource:"LEGACY_BROKER_PROFILE",
    legacyProfileId:legacy.id||null, createdAt:legacy.createdAt||legacy.updatedAt||now,
    connectedAt:legacy.connectedAt||legacy.updatedAt||now, updatedAt:now, lastSyncAt:legacy.lastSyncAt||null
  };
  const saved=await saveBrokerAccountsUnlocked([account]);
  return { migrated:true, reason:"LEGACY_PROFILE_MIGRATED", account, accounts:saved };

  });
}


export async function saveCdsProfile({
  cdsNumber = "",
  holderName = "",
  source = "USER_PROVIDED"
} = {}) {
  const profile = {
    cdsNumber: String(cdsNumber || "").trim(),
    holderName: String(holderName || "").trim(),
    source,
    updatedAt: new Date().toISOString()
  };

  await userSetItem(CDS_PROFILE_KEY, JSON.stringify(profile));

  return profile;
}

export async function loadCdsProfile() {
  const raw = await userGetItem(CDS_PROFILE_KEY);
  return raw ? JSON.parse(raw) : null;
}

export async function loadBrokerAccounts() {
  const raw = await userGetItem(BROKER_ACCOUNTS_KEY);

  if (!raw) return [];

  const parsed = JSON.parse(raw);

  return Array.isArray(parsed) ? parsed : [];
}

export function isEligibleDefaultBroker(account) {
  return (
    account?.connected === true &&
    account?.linked === true &&
    !["INACTIVE", "DISCONNECTED", "SUSPENDED"].includes(
      String(account?.status || "").toUpperCase()
    )
  );
}

async function saveBrokerAccountsUnlocked(accounts = []) {
  const eligible = accounts.filter(isEligibleDefaultBroker);

  const selected =
    eligible.find((item) => item.defaultBroker) ||
    eligible[0] ||
    null;

  const normalized = accounts.map((item) => ({
    ...item,
    defaultBroker: selected !== null && item.id === selected.id
  }));

  const defaultAccount = selected
    ? normalized.find((item) => item.id === selected.id)
    : null;

  await userSetItem(
    BROKER_ACCOUNTS_KEY,
    JSON.stringify(normalized)
  );

  const derivedProfileValue = JSON.stringify(
    defaultAccount
      ? toDefaultBrokerProfile(defaultAccount)
      : null
  );

  try {
    await userSetItem(DEFAULT_BROKER_KEY, derivedProfileValue);
  } catch (firstError) {
    try {
      await userSetItem(DEFAULT_BROKER_KEY, derivedProfileValue);
    } catch (retryError) {
      const error = new Error(
        "BROKER_DERIVED_PROFILE_PARTIAL_WRITE"
      );
      error.code = "BROKER_DERIVED_PROFILE_PARTIAL_WRITE";
      error.cause = retryError;
      throw error;
    }
  }

  return normalized;
}

export async function saveBrokerAccounts(accounts = []) {
  return withBrokerAccountOperation(
    () => saveBrokerAccountsUnlocked(accounts)
  );
}

export async function reconcileDefaultBrokerProfile() {
  return withBrokerAccountOperation(async () => {
  const raw = await userGetItem(BROKER_ACCOUNTS_KEY);

  if (!raw) {
    return {
      status: "NO_CANONICAL_ACCOUNTS",
      repaired: false
    };
  }

  const accounts = JSON.parse(raw);

  if (!Array.isArray(accounts)) {
    throw new Error("Canonical broker accounts are malformed.");
  }

  const ids = new Set();
  const cloudIds = new Set();

  for (const account of accounts) {
    if (!account || typeof account !== "object") {
      throw new Error("Invalid canonical broker account.");
    }

    const id = String(account.id || "").trim();

    if (!id || ids.has(id)) {
      throw new Error(
        "Duplicate or missing canonical broker account ID."
      );
    }

    ids.add(id);

    const cloudId = String(
      account.cloudBrokerId || ""
    ).trim();

    if (
      cloudId &&
      account.brokerId !== "GATECEP_PRACTICE"
    ) {
      if (cloudIds.has(cloudId)) {
        throw new Error(
          "Duplicate cloud broker identity."
        );
      }

      cloudIds.add(cloudId);
    }
  }

  const eligible = accounts.filter(isEligibleDefaultBroker);

  const selected = eligible.filter(
    (account) => account.defaultBroker === true
  );

  if (selected.length !== 1) {
    return {
      status: "AMBIGUOUS_DEFAULT",
      repaired: false
    };
  }

  const account = selected[0];

  const broker = findBrokerById(account.brokerId);

  if (
    !broker ||
    broker.id !== account.brokerId
  ) {
    throw new Error(
      "Canonical default broker identity is invalid."
    );
  }

  const expectedProfile = toDefaultBrokerProfile(account);

  const currentRaw = await userGetItem(DEFAULT_BROKER_KEY);

  let current = null;

  if (currentRaw) {
    try {
      current = JSON.parse(currentRaw);
    } catch {
      current = null;
    }
  }

  const comparable = (profile) => ({
    brokerAccountId: profile?.brokerAccountId ?? null,
    brokerId: profile?.brokerId ?? null,
    broker: profile?.broker ?? null,
    name: profile?.name ?? null,
    nickname: profile?.nickname ?? null,
    clientNumber: profile?.clientNumber ?? null,
    cloudBrokerId: profile?.cloudBrokerId ?? null,
    cdsNumber: profile?.cdsNumber ?? null,
    connected: profile?.connected ?? null,
    linked: profile?.linked ?? null,
    defaultBroker: profile?.defaultBroker ?? null,
    connectionMode: profile?.connectionMode ?? null,
    apiMode: profile?.apiMode ?? null,
    status: profile?.status ?? null,
    feeSchedule: profile?.feeSchedule ?? null
  });

  const consistent =
    current !== null &&
    JSON.stringify(comparable(current)) ===
      JSON.stringify(comparable(expectedProfile));

  if (consistent) {
    return {
      status: "ALREADY_CONSISTENT",
      repaired: false
    };
  }

  await userSetItem(
    DEFAULT_BROKER_KEY,
    JSON.stringify(expectedProfile)
  );

  return {
    status: "REPAIRED",
    repaired: true
  };

  });
}

export async function upsertBrokerAccount({
  brokerId,
  brokerName,
  clientNumber = "",
  cloudBrokerId = null,
  cdsNumber = null,
  nickname = "",
  defaultBroker = false,
  status = "ACTIVE",
  connectionMode = "MANUAL_PROFILE",
  apiMode = "PENDING_BROKER_API",
  feeSchedule = null
} = {}) {
  return withBrokerAccountOperation(async () => {
  const requestedBrokerId = String(brokerId ?? "").trim();

  if (!requestedBrokerId) {
    throw new Error(
      "Broker ID is required for account registration."
    );
  }

  const broker = findBrokerById(requestedBrokerId);

  if (!broker) {
    throw new Error(
      "Unsupported broker ID for account registration: " +
      requestedBrokerId
    );
  }

  const accounts = await loadBrokerAccounts();

  const resolvedBrokerId = broker.id;
  const resolvedBrokerName = brokerName || broker.name;

  const normalizedClientNumber = cleanText(clientNumber).toUpperCase();

  const existing = accounts.find(
    (item) =>
      item.brokerId === resolvedBrokerId &&
      cleanText(item.clientNumber).toUpperCase() === normalizedClientNumber
  );

  const incomingCloudId = cleanText(cloudBrokerId);
  const incomingCds = cleanText(cdsNumber);

  const existingCloudId = cleanText(existing?.cloudBrokerId);
  const existingCds = cleanText(existing?.cdsNumber);

  if (
    incomingCloudId &&
    existingCloudId &&
    incomingCloudId !== existingCloudId
  ) {
    throw new Error(
      "Broker cloud identity conflict. Existing account was not changed."
    );
  }

  if (
    incomingCds &&
    existingCds &&
    incomingCds !== existingCds
  ) {
    throw new Error(
      "Broker CDS identity conflict. Existing account was not changed."
    );
  }

  const now = new Date().toISOString();

  const nextAccount = {
    id: existing?.id || `${resolvedBrokerId}-${Date.now()}`,
    brokerId: resolvedBrokerId,
    cloudBrokerId: incomingCloudId || existingCloudId || null,
    cdsNumber: incomingCds || existingCds || null,
    brokerName: resolvedBrokerName,
    broker: resolvedBrokerName,
    name: resolvedBrokerName,
    nickname: nickname || existing?.nickname || broker.shortName || resolvedBrokerName,
    clientNumber: String(clientNumber || existing?.clientNumber || "").trim(),
    defaultBroker: defaultBroker || existing?.defaultBroker || accounts.length === 0,
    status,
    connected: true,
    linked: true,
    connectionMode,
    apiMode,
    feeSchedule: feeSchedule || existing?.feeSchedule || null,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    lastSyncAt: existing?.lastSyncAt || null
  };

  let next = accounts.filter(
    (item) => item.id !== existing?.id
  );

  next.unshift(nextAccount);

  if (nextAccount.defaultBroker) {
    next = next.map((item) => ({
      ...item,
      defaultBroker: item.id === nextAccount.id
    }));
  }

  if (!next.some((item) => item.defaultBroker)) {
    next = next.map((item, index) => ({
      ...item,
      defaultBroker: index === 0
    }));
  }

  return await saveBrokerAccountsUnlocked(next);

  });
}

export async function setDefaultBrokerAccount(accountId) {
  return withBrokerAccountOperation(async () => {
    const id = String(accountId ?? "").trim();

    if (!id) {
      throw new Error("BROKER_ACCOUNT_ID_REQUIRED");
    }

    const accounts = await loadBrokerAccounts();

    const matches = accounts.filter(
      item => String(item?.id ?? "").trim() === id
    );

    if (matches.length !== 1) {
      throw new Error("BROKER_ACCOUNT_NOT_UNIQUE_OR_MISSING");
    }

    const target = matches[0];

    if (!isEligibleDefaultBroker(target)) {
      throw new Error("BROKER_ACCOUNT_NOT_ELIGIBLE_FOR_DEFAULT");
    }

    const now = new Date().toISOString();

    const next = accounts.map(item => ({
      ...item,
      defaultBroker: item.id === target.id,
      updatedAt: item.id === target.id ? now : item.updatedAt
    }));

    return await saveBrokerAccountsUnlocked(next);
  });
}

export async function removeBrokerAccount(accountId) {
  return withBrokerAccountOperation(async () => {
  const accounts = await loadBrokerAccounts();

  let next = accounts.filter((item) => item.id !== accountId);

  if (next.length && !next.some((item) => item.defaultBroker)) {
    next = next.map((item, index) => ({
      ...item,
      defaultBroker: index === 0
    }));
  }

  return await saveBrokerAccountsUnlocked(next);

  });
}


// ------------------------------------------------------------
// Canonical profile editing.
// Only nickname and fee schedule are mutable here.
// The expected timestamp rejects stale editing sessions.
// ------------------------------------------------------------

export async function updateBrokerAccountProfile({
  accountId,
  expectedUpdatedAt,
  nickname,
  feeSchedule
} = {}) {
  return withBrokerAccountOperation(async () => {
    const id = String(accountId ?? "").trim();

    if (!id) {
      throw new Error("BROKER_ACCOUNT_ID_REQUIRED");
    }

    if (expectedUpdatedAt === undefined) {
      throw new Error("BROKER_PROFILE_VERSION_REQUIRED");
    }

    if (
      typeof nickname !== "string" ||
      !nickname.trim()
    ) {
      throw new Error("BROKER_NICKNAME_REQUIRED");
    }

    if (
      feeSchedule !== null &&
      feeSchedule !== undefined &&
      (
        typeof feeSchedule !== "object" ||
        Array.isArray(feeSchedule)
      )
    ) {
      throw new Error("BROKER_FEE_SCHEDULE_INVALID");
    }

    const accounts = await loadBrokerAccounts();

    const matches = accounts.filter(
      item => String(item?.id ?? "").trim() === id
    );

    if (matches.length !== 1) {
      throw new Error("BROKER_ACCOUNT_NOT_UNIQUE_OR_MISSING");
    }

    const current = matches[0];

    if (
      String(current.updatedAt ?? "") !==
      String(expectedUpdatedAt ?? "")
    ) {
      throw new Error("BROKER_PROFILE_STALE_RELOAD_REQUIRED");
    }

    const now = new Date().toISOString();

    const next = accounts.map(item =>
      item.id === current.id
        ? {
            ...item,
            nickname: nickname.trim(),
            feeSchedule: feeSchedule ?? null,
            updatedAt: now
          }
        : item
    );

    return await saveBrokerAccountsUnlocked(next);
  });
}

// ------------------------------------------------------------
// Canonical disconnect.
// Preserves the account record, identity and history.
// ------------------------------------------------------------

export async function disconnectBrokerAccount(accountId) {
  return withBrokerAccountOperation(async () => {
    const id = String(accountId ?? "").trim();

    if (!id) {
      throw new Error("BROKER_ACCOUNT_ID_REQUIRED");
    }

    const accounts = await loadBrokerAccounts();

    const matches = accounts.filter(
      item => String(item?.id ?? "").trim() === id
    );

    if (matches.length !== 1) {
      throw new Error("BROKER_ACCOUNT_NOT_UNIQUE_OR_MISSING");
    }

    const current = matches[0];

    if (
      current.connected !== true ||
      current.linked !== true ||
      ["INACTIVE", "DISCONNECTED", "SUSPENDED"].includes(
        String(current.status ?? "").toUpperCase()
      )
    ) {
      throw new Error("BROKER_ACCOUNT_NOT_ACTIVE");
    }

    const now = new Date().toISOString();

    const next = accounts.map(item =>
      item.id === current.id
        ? {
            ...item,
            connected: false,
            linked: false,
            status: "INACTIVE",
            defaultBroker: false,
            disconnectedAt: now,
            updatedAt: now
          }
        : item
    );

    return await saveBrokerAccountsUnlocked(next);
  });
}

export async function getDefaultBrokerAccount() {
  const accounts = await loadBrokerAccounts();
  const eligible = accounts.filter(isEligibleDefaultBroker);

  return (
    eligible.find((item) => item.defaultBroker) ||
    eligible[0] ||
    null
  );
}

export function toDefaultBrokerProfile(account = {}) {
  return {
    id: account.id,
    brokerAccountId: account.id,
    cloudBrokerId: account.cloudBrokerId || null,
    cdsNumber: account.cdsNumber || null,
    brokerId: account.brokerId,
    broker: account.brokerName || account.name,
    name: account.brokerName || account.name,
    nickname: account.nickname,
    clientNumber: account.clientNumber,
    connected: !!account.connected,
    linked: !!account.linked,
    defaultBroker: !!account.defaultBroker,
    connectionMode: account.connectionMode,
    apiMode: account.apiMode,
    status: account.status,
    feeSchedule: account.feeSchedule || null,
    updatedAt: new Date().toISOString()
  };
}
