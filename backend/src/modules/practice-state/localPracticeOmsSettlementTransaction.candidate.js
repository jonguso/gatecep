// Prepared local-only atomic OMS + six-record Practice settlement boundary.
// Derived from localPracticeStateTransaction; no changes to the existing funding writer.
import {deployedPractice,assertDeployedPracticeEnabled,checkDeployedPracticeAddresses,
  checkDeployedPracticeTarget,recheckPracticeRuntime} from "../auth/deployedPracticePolicy.js";
import { lookup as resolveHost } from "node:dns/promises";
import { isDeepStrictEqual } from "node:util";
import {decodePracticeOmsRow,practiceOmsDigest} from "./practiceOmsState.repository.candidate.js";
import {calculatePracticeOmsCommand,validateOmsCommand} from "./practiceOmsCommand.candidate.js";
import {
  createPracticeAccountStateRepository,
  practiceSnapshotDigest,
  validatePracticeSnapshot,
  PRACTICE_STATE_KEYS
} from "./practiceAccountState.repository.candidate.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const loopback=new Set(["127.0.0.1","::1"]);
const allowedNames=new Set(["localhost",...loopback]);
const digestPattern=/^[0-9a-f]{64}$/;
const columns="owner_id, product_scope, state_revision, state_origin, snapshot_version, snapshot_payload, snapshot_sha256";
const stateSelect=`SELECT ${columns} FROM public.practice_account_states WHERE owner_id=$1 AND product_scope='PRACTICE'`;
const stateUpdate=`UPDATE public.practice_account_states
  SET state_revision=state_revision+1, snapshot_payload=$4::jsonb, snapshot_sha256=$5,
      updated_at=CURRENT_TIMESTAMP
  WHERE owner_id=$1::uuid AND product_scope='PRACTICE'
    AND state_revision=$2::bigint AND snapshot_sha256=$3
  RETURNING ${columns}`;
const omsColumns="owner_id, product_scope, oms_revision, snapshot_version, execution_raw, execution_sha256";
const omsSelect="SELECT "+omsColumns+" FROM public.practice_oms_states WHERE owner_id=$1::uuid AND product_scope='PRACTICE' FOR UPDATE";
const omsUpdate=`UPDATE public.practice_oms_states SET oms_revision=oms_revision+1,
  execution_raw=$4, execution_sha256=$5, updated_at=CURRENT_TIMESTAMP
  WHERE owner_id=$1::uuid AND product_scope='PRACTICE' AND oms_revision=$2::bigint AND execution_sha256=$3
  RETURNING ${omsColumns}`;
const normalize=sql=>sql.trim().replace(/\s+/g," ");
function fail(code) {
  const error=new Error(code);
  error.code=code;
  throw error;
}
function localOnly(env,pool) {
  if(deployedPractice(env))return assertDeployedPracticeEnabled(env,pool);
  if (env.PRACTICE_LOCAL_OMS_MUTATION_ENABLED!=="true" || env.PRACTICE_LOCAL_STATE_MUTATION_ENABLED!=="true" ||
      env.NODE_ENV!=="development" || env.UAT_RELEASE!=="HOLD" ||
      env.REAL_DEPLOYED_UAT_ENABLED==="true" || env.RAILWAY_ENVIRONMENT!=null ||
      env.RAILWAY_PROJECT_ID!=null || env.RAILWAY_ENVIRONMENT_ID!=null ||
      env.VERCEL!=null || env.CI==="true" || env.PGSERVICE ||
      env.PGSERVICEFILE || env.PGHOSTADDR) fail("PRACTICE_STATE_MUTATION_LOCAL_ONLY");
  const options=pool?.options||{};
  const host=String(options.host||"").toLowerCase();
  if (!allowedNames.has(host) || Number(options.port||5432)!==5432 ||
      options.database!=="gatecep_trader" || options.connectionString)
    fail("PRACTICE_STATE_MUTATION_LOCAL_ONLY");
  return host;
}

function validateTransition(owner,current,proposed) {
  const next=validatePracticeSnapshot(owner,proposed);
  const before=JSON.parse(current.practicePortfolio);
  const after=JSON.parse(next.practicePortfolio);
  if (!Number.isSafeInteger(before.practiceRevision) || before.practiceRevision<0 ||
      !Number.isSafeInteger(after.practiceRevision) || after.practiceRevision<before.practiceRevision)
    fail("PRACTICE_STATE_PORTFOLIO_REVISION_CONFLICT");
  // Any portfolio mutation must use the existing monotonic portfolio revision.
  // A history-only operation may leave that revision unchanged. Domain-specific
  // trade/funding/settlement semantics must be enforced by the trusted calculator.
  if (next.practicePortfolio!==current.practicePortfolio &&
      after.practiceRevision<=before.practiceRevision)
    fail("PRACTICE_STATE_PORTFOLIO_REVISION_CONFLICT");
  // Preserve explicit identity and already-recorded idempotency markers.
  for (const key of ["id","ownerId","owner_id","userId","user_id","productScope","product_scope","type","status"]) {
    if (Object.hasOwn(before,key) && before[key]!==after[key])
      fail("PRACTICE_STATE_PORTFOLIO_IDENTITY_CONFLICT");
  }
  for (const key of ["practiceOperations","practiceSettlements"]) {
    if (Object.hasOwn(before,key) && (!Object.hasOwn(after,key) || Object.keys(before[key]).some(id=>
      !Object.hasOwn(after[key],id) ||
      !isDeepStrictEqual(after[key][id],before[key][id]))))
      fail("PRACTICE_STATE_MARKER_CONFLICT");
  }
  // This storage boundary does not allow an existing history record to become
  // absent. Operation-specific calculators must enforce full history semantics.
  for (const key of ["practiceSimulatedTrades","practiceFundingEvents","practiceExecutionHistory",
    "practiceCorporateActionProjections"]) {
    if (current[key]!==null && next[key]===null) fail("PRACTICE_STATE_HISTORY_REMOVAL");
  }
  for (const key of ["practiceSimulatedTrades","practiceFundingEvents"]) {
    if (current[key]===null) continue;
    const prior=JSON.parse(current[key]), later=JSON.parse(next[key]);
    let position=0;
    for (const entry of later) {
      if (position<prior.length && isDeepStrictEqual(entry,prior[position])) position++;
    }
    if (position!==prior.length) fail("PRACTICE_STATE_HISTORY_REMOVAL");
  }
  if (current.practiceExecutionHistory!==null) {
    const prior=JSON.parse(current.practiceExecutionHistory);
    const later=JSON.parse(next.practiceExecutionHistory);
    if (Array.isArray(prior) ? (!Array.isArray(later) || later.length<prior.length) :
        (Array.isArray(later) || Object.keys(prior).some(key=>!Object.hasOwn(later,key))))
      fail("PRACTICE_STATE_HISTORY_REMOVAL");
  }
  return next;
}

export function createLocalPracticeOmsSettlementTransaction({pool,env=process.env,lookup=resolveHost,clock=()=>new Date(),isCurrentSecurity,beforeCommand}={}) {
  return async function settle({ownerId,expectedRevision,expectedSha256,expectedOmsRevision,expectedOmsSha256,command}={}) {
    if (typeof ownerId!=="string" || !uuid.test(ownerId))
      fail("PRACTICE_STATE_OWNER_REQUIRED");
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision<1 ||
        typeof expectedSha256!=="string" || !digestPattern.test(expectedSha256) ||
        !Number.isSafeInteger(expectedOmsRevision) || expectedOmsRevision<1 ||
        typeof expectedOmsSha256!=="string" || !digestPattern.test(expectedOmsSha256))
      fail("PRACTICE_OMS_MUTATION_CONTRACT_REQUIRED");
    const operation=validateOmsCommand(command);
    const deployed=deployedPractice(env);
    const host=localOnly(env,pool);
    const addresses=await lookup(host,{all:true});
    if(deployed)checkDeployedPracticeAddresses(addresses);
    else if (!Array.isArray(addresses) || addresses.length===0 ||
        addresses.some(row=>!loopback.has(row.address)))
      fail("PRACTICE_STATE_MUTATION_LOCAL_ONLY");
    const client=await pool.connect();
    let began=false, commitAttempted=false, discard=true;
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE");
      began=true;
      await client.query("SET LOCAL lock_timeout = '3s'");
      await client.query("SET LOCAL statement_timeout = '10s'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout = '15s'");
      const identity=await client.query(`SELECT current_database() AS database_name,
        host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
        current_setting('transaction_read_only') AS read_only`);
      const target=identity.rows?.[0];
      if(deployed)checkDeployedPracticeTarget(identity.rows,addresses,true);
      else if (identity.rows?.length!==1 || target.database_name!=="gatecep_trader" ||
          target.server_port!==5432 || target.read_only!=="off" ||
          !addresses.some(a=>a.address===target.server_address))
        fail("PRACTICE_STATE_MUTATION_LOCAL_ONLY");
      // Lock owner and scoped DNA first, in a stable order. A concurrent account
      // disable/delete or DNA removal cannot pass through this transaction.
      const auth=await client.query(`SELECT id::text AS owner_id, role::text AS role, status::text AS status
        FROM public.auth_users WHERE id=$1::uuid FOR SHARE`,[ownerId]);
      if (auth.rows?.length!==1 || auth.rows[0].owner_id!==ownerId ||
          auth.rows[0].role!=="USER" || auth.rows[0].status!=="ACTIVE")
        fail("PRACTICE_STATE_ACTIVE_OWNER_REQUIRED");
      const dna=await client.query(`SELECT owner_id::text AS owner_id, product_scope,
        jsonb_typeof(dna_payload) AS payload_type FROM public.investor_dna_profiles
        WHERE owner_id=$1::uuid AND product_scope='PRACTICE' FOR SHARE`,[ownerId]);
      if (dna.rows?.length!==1 || dna.rows[0].owner_id!==ownerId ||
          dna.rows[0].product_scope!=="PRACTICE" || dna.rows[0].payload_type!=="object")
        fail("PRACTICE_STATE_DNA_REQUIRED");
      const repository=createPracticeAccountStateRepository({
        query:(sql,params)=>{
          if (normalize(sql)!==stateSelect || !Array.isArray(params) ||
              params.length!==1 || params[0]!==ownerId)
            fail("PRACTICE_STATE_INTERNAL_QUERY_FORBIDDEN");
          return client.query(sql+" FOR UPDATE",params);
        },
        authorizeLegacyCapture:async()=>false
      });
      const current=await repository.read(ownerId);
      if (!current) fail("PRACTICE_STATE_NOT_FOUND");
      if (current.stateRevision!==expectedRevision || current.sha256!==expectedSha256)
        fail("PRACTICE_STATE_STALE_REVISION");
      // Same lock order as funding: authenticated owner, scoped DNA, portfolio,
      // then the independent OMS row. No auto-creation on missing authority.
      const omsRows=await client.query(omsSelect,[ownerId]);
      if (!Array.isArray(omsRows.rows)||omsRows.rows.length!==1) fail("PRACTICE_OMS_AUTHORITY_REQUIRED");
      const oms=decodePracticeOmsRow(ownerId,omsRows.rows[0]);
      if (oms.omsRevision!==expectedOmsRevision || oms.sha256!==expectedOmsSha256)
        fail("PRACTICE_OMS_STALE_REVISION");
      if(beforeCommand!==undefined){ if(typeof beforeCommand!=="function")fail("PRACTICE_OMS_POLICY_INVALID"); await beforeCommand(ownerId,{state:current,oms},operation); }
      const proposed=await calculatePracticeOmsCommand(ownerId,{state:current,oms},operation,{clock,isCurrentSecurity});
      const next=validateTransition(ownerId,current.snapshot,proposed.snapshot);
      const digest=practiceSnapshotDigest(ownerId,next);
      const omsDigest=practiceOmsDigest(ownerId,proposed.executionRaw);
      const stateChanged=PRACTICE_STATE_KEYS.some(key=>next[key]!==current.snapshot[key]);
      const omsChanged=proposed.executionRaw!==oms.executionRaw;
      let confirmedState=current,confirmedOms=oms;
      recheckPracticeRuntime(env,pool,deployed,host,localOnly);
      if (!stateChanged && !omsChanged) return Object.freeze({changed:false,state:current,oms});
      if(stateChanged){
        if (digest===current.sha256 || current.stateRevision>=Number.MAX_SAFE_INTEGER)
          fail("PRACTICE_STATE_MUTATION_REVISION_INVALID");
        const updated=await client.query(stateUpdate,[
          ownerId,current.stateRevision,current.sha256,JSON.stringify(next),digest
        ]);
        if (!Array.isArray(updated.rows)||updated.rows.length!==1) fail("PRACTICE_STATE_STALE_REVISION");
        const row=updated.rows[0];
        if (row.owner_id!==ownerId || row.product_scope!=="PRACTICE" || row.snapshot_version!==1 ||
            row.state_origin!==current.source ||
            ![current.stateRevision+1,String(current.stateRevision+1)].includes(row.state_revision) ||
            row.snapshot_sha256!==digest) fail("PRACTICE_STATE_MUTATION_RESULT_INVALID");
        const confirmed=validatePracticeSnapshot(ownerId,row.snapshot_payload);
        if (practiceSnapshotDigest(ownerId,confirmed)!==digest ||
            PRACTICE_STATE_KEYS.some(key=>confirmed[key]!==next[key])) fail("PRACTICE_STATE_MUTATION_RESULT_INVALID");
        confirmedState=Object.freeze({...current,stateRevision:current.stateRevision+1,snapshot:confirmed,sha256:digest});
      }
      recheckPracticeRuntime(env,pool,deployed,host,localOnly);
      if(omsChanged){
        if(omsDigest===oms.sha256||oms.omsRevision>=Number.MAX_SAFE_INTEGER) fail("PRACTICE_OMS_MUTATION_REVISION_INVALID");
        const result=await client.query(omsUpdate,[ownerId,oms.omsRevision,oms.sha256,proposed.executionRaw,omsDigest]);
        if(!Array.isArray(result.rows)||result.rows.length!==1) fail("PRACTICE_OMS_STALE_REVISION");
        confirmedOms=decodePracticeOmsRow(ownerId,result.rows[0]);
        if(confirmedOms.omsRevision!==oms.omsRevision+1||confirmedOms.executionRaw!==proposed.executionRaw||
          confirmedOms.sha256!==omsDigest) fail("PRACTICE_OMS_MUTATION_RESULT_INVALID");
      }
      recheckPracticeRuntime(env,pool,deployed,host,localOnly);
      commitAttempted=true;
      try { await client.query("COMMIT"); }
      catch { fail("PRACTICE_STATE_COMMIT_UNCONFIRMED"); }
      began=false;
      discard=false;
      return Object.freeze({changed:true,state:confirmedState,oms:confirmedOms});
    } finally {
      try {
        // Never guess whether a failed COMMIT reached PostgreSQL. Destroy that
        // connection; caller must re-read authoritative state before retrying.
        if (began && !commitAttempted) {
          await client.query("ROLLBACK");
          discard=false;
        }
      } catch {
        fail("PRACTICE_STATE_ROLLBACK_UNCONFIRMED");
      } finally {
        client.release(discard?true:undefined);
      }
    }
  };
}
