import {deployedPracticeRequested} from "../../config/deployedInvestorWebPolicy.js";
// Local UAT client-side defense in depth; the backend remains authoritative.
// This policy covers cooperating legacy storage writers, not arbitrary raw
// browser writes. Trusted server response/cache coordinators have separate adapters.
const protectedKeys = new Set([
  "practicePortfolio", "practiceSimulatedTrades", "practiceFundingEvents",
  "practiceExecutionHistory", "practicePendingFundingIntent",
  "practiceCorporateActionProjections", "practicePortfolioCreated",
  "practiceActiveBasketExecution.uat14b2c1", "practiceOmsAuthority",
  "practiceOmsCacheSyncPending", "practiceStateAuthority",
  "practiceStateRecoveryStarted", "practiceFundingCacheSyncPending",
  "practiceServerFundingIntent", "practiceDnaAuthority"
]);
const localOrigins = new Set(["http://localhost:8081", "http://127.0.0.1:8081"]);
export function legacyPracticeKeyHeld(exactKey, runtime) {
  const match = typeof exactKey === "string" && /^gatecep:([^:]+):([^:]+)$/.exec(exactKey);
  if (!match || !protectedKeys.has(match[2])) return false;
  const origin = runtime ? runtime.origin : globalThis.location?.origin;
  // Hold every cooperating financial writer when deployed persistence is
  // requested, even if runtime validation fails or native is not yet supported.
  if (runtime ? runtime.deployed===true : deployedPracticeRequested()) return true;
  const local=localOrigins.has(origin);
  // A prior authoritative cache must never reopen legacy writes on HTTPS
  // after an activation rollback. No owner-independent migration.
  if (!local && !(typeof origin==="string"&&origin.startsWith("https://"))) return false;
  const enabled = local && (runtime ? runtime.enabled : process.env.EXPO_PUBLIC_PRACTICE_LOCAL_OMS_ENABLED === "true");
  if (enabled) return true;
  // Do not reopen financial cache writers after an OMS-enabled browser is
  // restarted without its opt-in flag. A blank/corrupt marker is still evidence.
  try {
    const storage = runtime ? runtime.storage : globalThis.localStorage;
    if (!storage || typeof storage.getItem !== "function") return true;
    const prefix = "gatecep:" + match[1] + ":";
    return ["practiceOmsAuthority","practiceOmsCacheSyncPending"].some(key => storage.getItem(prefix+key) !== null);
  } catch { return true; }
}
export function assertLegacyPracticeWriteAllowed(exactKey, runtime) {
  if (legacyPracticeKeyHeld(exactKey, runtime)) {
    const error = new Error("PRACTICE_OMS_LEGACY_WRITER_HELD");
    error.code = "PRACTICE_OMS_LEGACY_WRITER_HELD";
    throw error;
  }
}
