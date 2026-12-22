import { FUNDING_SYNC_PENDING, prepareFundingCacheSync, commitFundingCacheSync } from "./practiceFundingCacheReconciliation.js";
// Local web UAT: verified, non-destructive restoration of an exact server snapshot.
export const PRACTICE_STATE_KEYS = Object.freeze([
  "practicePortfolio",
  "practiceSimulatedTrades",
  "practiceFundingEvents",
  "practiceExecutionHistory",
  "practicePendingFundingIntent",
  "practiceCorporateActionProjections"
]);

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_BYTES = 8 * 1024 * 1024;
const unsafe = new Set(["__proto__", "constructor", "prototype"]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}
const isRecord=value=>value!==null && typeof value==="object" && !Array.isArray(value) &&
  [Object.prototype,null].includes(Object.getPrototypeOf(value));

function requireOwner(owner) {
  if (typeof owner!=="string" || !UUID.test(owner)) fail("PRACTICE_STATE_OWNER_REQUIRED");
  return owner;
}

function validateJson(value, owner, depth = 0) {
  if (depth>64) fail("PRACTICE_STATE_TOO_DEEP");
  if (value===null || typeof value==="string" || typeof value==="boolean") return;
  if (typeof value==="number") {
    if (!Number.isFinite(value)) fail("PRACTICE_STATE_INVALID_NUMBER");
    return;
  }
  if (!Array.isArray(value) && !isRecord(value)) fail("PRACTICE_STATE_INVALID_JSON");
  for (const [key,item] of Object.entries(value)) {
    if (unsafe.has(key)) fail("PRACTICE_STATE_UNSAFE_PROPERTY");
    if (["ownerId","owner_id","userId","user_id"].includes(key) &&
        item!==null && item!==owner) fail("PRACTICE_STATE_OWNER_MISMATCH");
    if (["productScope","product_scope"].includes(key) &&
        item!==null && item!=="PRACTICE") fail("PRACTICE_STATE_PRODUCT_MISMATCH");
    validateJson(item,owner,depth+1);
  }
}

function parseRaw(raw, owner) {
  if (raw===null) return null;
  let value;
  try { value=JSON.parse(raw); }
  catch { fail("PRACTICE_STATE_INVALID_JSON"); }
  validateJson(value,owner);
  return value;
}

// All six keys are required, including explicit null for absent storage.
// Keep exact raw JSON strings so historical records, marker maps, timestamps,
// and unknown valid fields are not re-derived or silently discarded.
export function validatePracticeSnapshot(ownerValue, raw) {
  const owner=requireOwner(ownerValue);
  if (!isRecord(raw) || Reflect.ownKeys(raw).length!==PRACTICE_STATE_KEYS.length)
    fail("PRACTICE_STATE_KEYS_INVALID");
  const snapshot={};
  let bytes=0;
  for (const key of PRACTICE_STATE_KEYS) {
    const field=Object.getOwnPropertyDescriptor(raw,key);
    if (!field || !field.enumerable || !Object.hasOwn(field,"value") ||
        (field.value!==null && typeof field.value!=="string"))
      fail("PRACTICE_STATE_KEYS_INVALID");
    snapshot[key]=field.value;
    if (field.value!==null) bytes+=new TextEncoder().encode(field.value).byteLength;
  }
  if (bytes>MAX_BYTES) fail("PRACTICE_STATE_SIZE_EXCEEDED");
  const portfolio=parseRaw(snapshot.practicePortfolio,owner);
  if (!isRecord(portfolio) || portfolio.type!=="GATECEP_PRACTICE_PORTFOLIO" ||
      portfolio.status!=="ACTIVE" || !Array.isArray(portfolio.holdings) ||
      !Number.isFinite(portfolio.availableCash) || portfolio.availableCash<0)
    fail("PRACTICE_STATE_PORTFOLIO_INVALID");
  if (Object.hasOwn(portfolio,"practiceRevision") &&
      (!Number.isSafeInteger(portfolio.practiceRevision) || portfolio.practiceRevision<0))
    fail("PRACTICE_STATE_REVISION_INVALID");
  for (const field of ["practiceOperations","practiceSettlements"]) {
    if (Object.hasOwn(portfolio,field) && !isRecord(portfolio[field]))
      fail("PRACTICE_STATE_MARKERS_INVALID");
  }
  for (const holding of portfolio.holdings) {
    if (!isRecord(holding) || !["quantity","qty"].some(key=>Object.hasOwn(holding,key)))
      fail("PRACTICE_STATE_HOLDING_INVALID");
    for (const key of ["quantity","qty"]) {
      if (Object.hasOwn(holding,key) &&
          (!Number.isFinite(holding[key]) || holding[key]<0))
        fail("PRACTICE_STATE_HOLDING_INVALID");
    }
  }
  for (const key of ["practiceSimulatedTrades","practiceFundingEvents"]) {
    const parsed=parseRaw(snapshot[key],owner);
    if (snapshot[key]!==null && !Array.isArray(parsed)) fail("PRACTICE_STATE_HISTORY_INVALID");
  }
  // Execution history and projections may be lists or maps. Preserve their
  // exact representation until the corresponding writer contracts are aligned.
  for (const key of ["practiceExecutionHistory","practiceCorporateActionProjections"]) {
    const parsed=parseRaw(snapshot[key],owner);
    if (snapshot[key]!==null && !Array.isArray(parsed) && !isRecord(parsed))
      fail("PRACTICE_STATE_HISTORY_INVALID");
  }
  if (snapshot.practicePendingFundingIntent!==null)
    fail("PRACTICE_STATE_PENDING_FUNDING_RECOVERY_REQUIRED");
  return Object.freeze(snapshot);
}

export const PRACTICE_STATE_AUTHORITY_KEY="practiceStateAuthority";
const JOURNAL_KEY="practiceStateRecoveryStarted";

function authority(raw, ownerId, state) {
  if (raw===null) return null;
  const record=parseRaw(raw,ownerId);
  if (!isRecord(record) || record.ownerId!==ownerId ||
      record.productScope!=="PRACTICE" || record.snapshotVersion!==1 ||
      record.stateRevision!==state.stateRevision || record.sha256!==state.sha256 ||
      typeof record.restoredOnDevice!=="boolean") fail("PRACTICE_STATE_AUTHORITY_CONFLICT");
  return record;
}

// The synchronous Web Storage adapter checks every target before the first
// write, records recovery before filling absent values, and writes its completion marker last.
// A quota/interruption can leave a verified subset but no completion marker;
// retry checks all existing bytes and resumes only when they still match.
export function commitMissingPracticeState(storage,plan) {
  if (plan.fundingSync===true) return commitFundingCacheSync(storage,plan);
  const {prefix,snapshot,expected,marker,journal}=plan;
  if (!storage || typeof storage.getItem!=="function" || typeof storage.setItem!=="function")
    fail("PRACTICE_STATE_WEB_STORAGE_REQUIRED");
  const markerKey=prefix+PRACTICE_STATE_AUTHORITY_KEY;
  for (const key of PRACTICE_STATE_KEYS) {
    const current=storage.getItem(prefix+key);
    if (current!==expected[key] || (current!==null && current!==snapshot[key]))
      fail("PRACTICE_STATE_LOCAL_CONFLICT");
  }
  if (storage.getItem(markerKey)!==expected[PRACTICE_STATE_AUTHORITY_KEY])
    fail("PRACTICE_STATE_LOCAL_CONFLICT");
  const journalKey=prefix+JOURNAL_KEY;
  if (storage.getItem(journalKey)!==expected[JOURNAL_KEY]) fail("PRACTICE_STATE_LOCAL_CONFLICT");
  if (journal!==null && expected[JOURNAL_KEY]===null) storage.setItem(journalKey,journal);
  for (const key of PRACTICE_STATE_KEYS) {
    const current=storage.getItem(prefix+key);
    if (current===snapshot[key]) continue;
    if (current!==null || expected[key]!==null || snapshot[key]===null)
      fail("PRACTICE_STATE_LOCAL_CONFLICT");
    storage.setItem(prefix+key,snapshot[key]);
  }
  for (const key of PRACTICE_STATE_KEYS) {
    if (storage.getItem(prefix+key)!==snapshot[key]) fail("PRACTICE_STATE_LOCAL_CONFLICT");
  }
  const existing=storage.getItem(markerKey);
  if (existing!==expected[PRACTICE_STATE_AUTHORITY_KEY]) fail("PRACTICE_STATE_LOCAL_CONFLICT");
  if (existing===null) storage.setItem(markerKey,marker);
  else if (existing!==marker) fail("PRACTICE_STATE_AUTHORITY_CONFLICT");
}

export async function restoreVerifiedPracticeState({
  ownerId,token,apiBase,raw,fetchImpl,assertSession,readSnapshot,digestUtf8,commitMissing
}) {
  await assertSession();
  const response=await fetchImpl(apiBase+"/investor-dna/"+encodeURIComponent(ownerId)+"/practice-state",{
    method:"GET",cache:"no-store",redirect:"error",headers:{Authorization:"Bearer "+token}
  });
  const data=await response.json();
  await assertSession();
  if (response.status===404 && data?.ok===false && data.code==="PRACTICE_STATE_NOT_FOUND") {
    if (raw[PRACTICE_STATE_AUTHORITY_KEY]!==null || raw[JOURNAL_KEY]!==null || raw[FUNDING_SYNC_PENDING]!==null || raw.practiceServerFundingIntent!=null) fail("PRACTICE_STATE_AUTHORITY_MISSING");
    const current=await readSnapshot();
    if (Object.keys(raw).some(key=>current[key]!==raw[key])) fail("PRACTICE_LOCAL_STATE_CHANGED");
    return null;
  }
  if (!response.ok || response.status!==200 || data?.ok!==true)
    fail("PRACTICE_STATE_UNAVAILABLE");
  const state=data.state;
  if (!isRecord(state) || state.ownerId!==ownerId || state.productScope!=="PRACTICE" ||
      state.snapshotVersion!==1 || !Number.isSafeInteger(state.stateRevision) || state.stateRevision<1 ||
      !["LOCAL_UAT_LEGACY_BASELINE","SERVER_INITIALIZED"].includes(state.source) ||
      typeof state.sha256!=="string" || !/^[0-9a-f]{64}$/.test(state.sha256))
    fail("PRACTICE_STATE_AUTHORITY_INVALID");
  if (typeof TextEncoder!=="function" || typeof digestUtf8!=="function" || typeof commitMissing!=="function")
    fail("PRACTICE_STATE_WEB_STORAGE_REQUIRED");
  const snapshot=validatePracticeSnapshot(ownerId,state.snapshot);
  const digest=await digestUtf8(JSON.stringify({owner:ownerId,productScope:"PRACTICE",snapshotVersion:1,snapshot}));
  if (digest!==state.sha256) fail("PRACTICE_STATE_DIGEST_MISMATCH");
  const advancement=await prepareFundingCacheSync({ownerId,state,snapshot,raw,digestUtf8,validateSnapshot:validatePracticeSnapshot});
  if (advancement) {
    const latest=await readSnapshot();
    if (Object.keys(raw).some(key=>latest[key]!==raw[key])) fail("PRACTICE_LOCAL_STATE_CHANGED");
    await assertSession();
    await commitMissing(advancement);
    await assertSession();
    const verified=await readSnapshot();
    for (const key of Object.keys(raw)) {
      const expected=key===FUNDING_SYNC_PENDING?null:
        Object.hasOwn(advancement.target,key)?advancement.target[key]:raw[key];
      if (verified[key]!==expected) fail("PRACTICE_LOCAL_STATE_CHANGED");
    }
    // Retain the dashboard hold for both devices until authoritative writers
    // and scoped context are integrated; never resume old local mutation paths.
    return {restoredOnDevice:true};
  }
  const prior=authority(raw[PRACTICE_STATE_AUTHORITY_KEY],ownerId,state);
  for (const key of PRACTICE_STATE_KEYS) {
    if (raw[key]!==null && raw[key]!==snapshot[key]) fail("PRACTICE_STATE_LOCAL_CONFLICT");
  }
  const expectedJournal=JSON.stringify({ownerId,productScope:"PRACTICE",snapshotVersion:1,
    stateRevision:state.stateRevision,sha256:state.sha256});
  if (raw[JOURNAL_KEY]!==null && raw[JOURNAL_KEY]!==expectedJournal)
    fail("PRACTICE_STATE_AUTHORITY_CONFLICT");
  const restoredOnDevice=Boolean(prior?.restoredOnDevice || raw[JOURNAL_KEY]!==null ||
    PRACTICE_STATE_KEYS.some(key=>raw[key]===null && snapshot[key]!==null));
  const marker=prior ? raw[PRACTICE_STATE_AUTHORITY_KEY] : JSON.stringify({
    ownerId,productScope:"PRACTICE",snapshotVersion:1,stateRevision:state.stateRevision,
    sha256:state.sha256,restoredOnDevice
  });
  // If a former original-device marker exists but its records have disappeared,
  // refuse restoration under that old navigation permission.
  if (prior && restoredOnDevice!==prior.restoredOnDevice)
    fail("PRACTICE_STATE_AUTHORITY_CONFLICT");
  const latest=await readSnapshot();
  if (Object.keys(raw).some(key=>latest[key]!==raw[key])) fail("PRACTICE_LOCAL_STATE_CHANGED");
  await assertSession();
  await commitMissing({prefix:"gatecep:"+ownerId+":",snapshot,expected:raw,marker,journal:restoredOnDevice?expectedJournal:null});
  await assertSession();
  const verified=await readSnapshot();
  for (const key of PRACTICE_STATE_KEYS) {
    if (verified[key]!==snapshot[key]) fail("PRACTICE_STATE_LOCAL_CONFLICT");
  }
  if (verified[PRACTICE_STATE_AUTHORITY_KEY]!==marker ||
      verified[JOURNAL_KEY]!==(restoredOnDevice?expectedJournal:null) ||
      Object.keys(raw).some(key=>!PRACTICE_STATE_KEYS.includes(key) &&
        key!==PRACTICE_STATE_AUTHORITY_KEY && key!==JOURNAL_KEY && raw[key]!==verified[key]))
    fail("PRACTICE_LOCAL_STATE_CHANGED");
  return {restoredOnDevice};
}
