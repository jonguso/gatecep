// Prepared local UAT foundation. No HTTP route, no active writer integration.
// The caller supplies a trusted authenticated/verified owner and a local
// database query capability. First legacy capture additionally needs explicit
// operator authorization bound to its complete snapshot digest.
import { createHash } from "node:crypto";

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
const ORIGIN = "LOCAL_UAT_LEGACY_BASELINE";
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
    if (field.value!==null) bytes+=Buffer.byteLength(field.value,"utf8");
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

export function practiceSnapshotDigest(ownerValue, raw) {
  const owner=requireOwner(ownerValue);
  const snapshot=validatePracticeSnapshot(owner,raw);
  return createHash("sha256").update(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,snapshot}),"utf8").digest("hex");
}

const columns="owner_id, product_scope, state_revision, state_origin, snapshot_version, snapshot_payload, snapshot_sha256";
function decodeRow(row, owner) {
  if (!isRecord(row) || row.owner_id!==owner || row.product_scope!=="PRACTICE" ||
      row.snapshot_version!==1 || ![ORIGIN,"SERVER_INITIALIZED"].includes(row.state_origin))
    fail("PRACTICE_STATE_DATABASE_IDENTITY_MISMATCH");
  if (typeof row.state_revision!=="string" && typeof row.state_revision!=="number")
    fail("PRACTICE_STATE_DATABASE_REVISION_INVALID");
  if (!/^[1-9][0-9]*$/.test(String(row.state_revision))) fail("PRACTICE_STATE_DATABASE_REVISION_INVALID");
  const revision=Number(row.state_revision);
  if (!Number.isSafeInteger(revision) || revision<1) fail("PRACTICE_STATE_DATABASE_REVISION_INVALID");
  const snapshot=validatePracticeSnapshot(owner,row.snapshot_payload);
  const digest=practiceSnapshotDigest(owner,snapshot);
  if (row.snapshot_sha256!==digest) fail("PRACTICE_STATE_DATABASE_DIGEST_MISMATCH");
  return Object.freeze({ownerId:owner,productScope:"PRACTICE",stateRevision:revision,
    source:row.state_origin,snapshotVersion:1,snapshot,sha256:digest});
}

export function createPracticeAccountStateRepository({query,authorizeLegacyCapture}={}) {
  if (typeof query!=="function" || typeof authorizeLegacyCapture!=="function")
    fail("PRACTICE_STATE_DEPENDENCIES_REQUIRED");

  async function read(ownerValue) {
    const owner=requireOwner(ownerValue);
    const result=await query(`SELECT ${columns} FROM public.practice_account_states
      WHERE owner_id=$1 AND product_scope='PRACTICE'`,[owner]);
    if (!Array.isArray(result?.rows) || result.rows.length>1)
      fail("PRACTICE_STATE_DATABASE_RESPONSE_INVALID");
    return result.rows.length===0?null:decodeRow(result.rows[0],owner);
  }

  async function captureLegacyBaseline(ownerValue,raw) {
    const owner=requireOwner(ownerValue);
    const snapshot=validatePracticeSnapshot(owner,raw);
    const digest=practiceSnapshotDigest(owner,snapshot);
    // No default approval. A later controlled local operator integration must
    // bind explicit authorization to this owner and digest, not to request data.
    if (await authorizeLegacyCapture(Object.freeze({ownerId:owner,productScope:"PRACTICE",sha256:digest}))!==true)
      fail("PRACTICE_STATE_CAPTURE_NOT_AUTHORIZED");
    const result=await query(`INSERT INTO public.practice_account_states
      (owner_id, product_scope, state_revision, state_origin, snapshot_version, snapshot_payload, snapshot_sha256)
      VALUES ($1,'PRACTICE',1,'LOCAL_UAT_LEGACY_BASELINE',1,$2::jsonb,$3)
      ON CONFLICT (owner_id) DO NOTHING RETURNING ${columns}`,
      [owner,JSON.stringify(snapshot),digest]);
    if (!Array.isArray(result?.rows) || result.rows.length>1)
      fail("PRACTICE_STATE_DATABASE_RESPONSE_INVALID");
    const created=result.rows.length===1;
    const record=created?decodeRow(result.rows[0],owner):await read(owner);
    if (!record || record.sha256!==digest || record.stateRevision!==1 || record.source!==ORIGIN)
      fail("PRACTICE_STATE_BASELINE_CONFLICT");
    return Object.freeze({created,record});
  }
  return Object.freeze({read,captureLegacyBaseline});
}
