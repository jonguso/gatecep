// Authenticated local Practice only. No capture/creation of database rows and
// no generic snapshot replacement. Commands name existing simulation intent.
import {deployedPractice,assertDeployedPracticeEnabled,checkDeployedPracticeAddresses,
  checkDeployedPracticeTarget,recheckPracticeRuntime} from "../auth/deployedPracticePolicy.js";
import {lookup as resolveHost} from "node:dns/promises";
import {createLocalPracticeOmsSettlementTransaction} from "./localPracticeOmsSettlementTransaction.candidate.js";
import {createPracticeAccountStateRepository, validatePracticeSnapshot, practiceSnapshotDigest} from "./practiceAccountState.repository.candidate.js";
import {decodePracticeOmsRow, practiceOmsDigest} from "./practiceOmsState.repository.candidate.js";
import {validateOmsCommand} from "./practiceOmsCommand.candidate.js";
import {assertLocalFundingEnabled} from "./localPracticeFunding.http.js";
import {enforcePracticeOmsExecutionPolicy,isCurrentPracticeSecurity} from "./practiceOmsExecutionPolicy.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const digest=/^[0-9a-f]{64}$/;
const hosts=new Set(["localhost","127.0.0.1","::1"]);
const loopback=new Set(["127.0.0.1","::1"]);
function fail(code){const error=new Error(code);error.code=code;throw error;}
function localOnly(env,pool){
  if(deployedPractice(env))return assertDeployedPracticeEnabled(env,pool);
  assertLocalFundingEnabled(env);
  if(env.PRACTICE_LOCAL_OMS_MUTATION_ENABLED!=="true")fail("PRACTICE_OMS_LOCAL_ONLY");
  if(!pool)return;
  const options=pool.options||{},host=String(options.host||"").toLowerCase();
  if(!hosts.has(host)||Number(options.port||5432)!==5432||options.database!=="gatecep_trader"||options.connectionString)
    fail("PRACTICE_OMS_LOCAL_ONLY");
  return host;
}
const columns="owner_id, product_scope, state_revision, state_origin, snapshot_version, snapshot_payload, snapshot_sha256";
const stateSelect=`SELECT ${columns} FROM public.practice_account_states WHERE owner_id=$1 AND product_scope='PRACTICE'`;
const omsSelect="SELECT owner_id, product_scope, oms_revision, snapshot_version, execution_raw, execution_sha256 FROM public.practice_oms_states WHERE owner_id=$1::uuid AND product_scope='PRACTICE'";
const normalized=sql=>sql.trim().replace(/\s+/g," ");
export function createLocalPracticeOmsReader({pool,env=process.env,lookup=resolveHost}={}){
  return async function read(owner){
    if(typeof owner!=="string"||!uuid.test(owner))fail("PRACTICE_STATE_OWNER_REQUIRED");
    const deployed=deployedPractice(env);
    const host=localOnly(env,pool);
    const addresses=await lookup(host,{all:true});
    if(deployed)checkDeployedPracticeAddresses(addresses);
    else if(!Array.isArray(addresses)||!addresses.length||addresses.some(a=>!loopback.has(a.address)))fail("PRACTICE_OMS_LOCAL_ONLY");
    const client=await pool.connect();
    let began=false,discard=true;
    try{
      // One coherent snapshot. A funding commit cannot split state and OMS reads.
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");began=true;
      await client.query("SET LOCAL statement_timeout = '10s'");
      const target=(await client.query(`SELECT current_database() AS database_name,
        host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
        current_setting('transaction_read_only') AS read_only`)).rows;
      if(deployed)checkDeployedPracticeTarget(target,addresses,false);
      else if(target?.length!==1||target[0].database_name!=="gatecep_trader"||target[0].server_port!==5432||
        target[0].read_only!=="on"||!addresses.some(a=>a.address===target[0].server_address))fail("PRACTICE_OMS_LOCAL_ONLY");
      const auth=(await client.query(`SELECT id::text AS owner_id, role::text AS role, status::text AS status
        FROM public.auth_users WHERE id=$1::uuid`,[owner])).rows;
      if(auth?.length!==1||auth[0].owner_id!==owner||auth[0].role!=="USER"||auth[0].status!=="ACTIVE")fail("PRACTICE_STATE_ACTIVE_OWNER_REQUIRED");
      const dna=(await client.query(`SELECT owner_id::text AS owner_id, product_scope,
        jsonb_typeof(dna_payload) AS payload_type FROM public.investor_dna_profiles
        WHERE owner_id=$1::uuid AND product_scope='PRACTICE'`,[owner])).rows;
      if(dna?.length!==1||dna[0].owner_id!==owner||dna[0].product_scope!=="PRACTICE"||dna[0].payload_type!=="object")fail("PRACTICE_STATE_DNA_REQUIRED");
      const repo=createPracticeAccountStateRepository({query:(sql,args)=>{
        if(normalized(sql)!==stateSelect||!Array.isArray(args)||args.length!==1||args[0]!==owner)fail("PRACTICE_OMS_READ_QUERY_FORBIDDEN");
        return client.query(sql,args);
      },authorizeLegacyCapture:async()=>false});
      const state=await repo.read(owner);
      if(!state)fail("PRACTICE_STATE_NOT_FOUND");
      const rows=(await client.query(omsSelect,[owner])).rows;
      if(rows?.length!==1)fail("PRACTICE_OMS_AUTHORITY_REQUIRED");
      const oms=decodePracticeOmsRow(owner,rows[0]);
      recheckPracticeRuntime(env,pool,deployed,host,localOnly);
      return Object.freeze({state,oms});
    }finally{
      try{if(began){await client.query("ROLLBACK");discard=false;}}
      catch{fail("PRACTICE_OMS_READ_ROLLBACK_UNCONFIRMED");}
      finally{client.release(discard?true:undefined);}
    }
  };
}
// Use the one existing transactional authority with the server-side policy.
export function createLocalPracticeOmsCommander({pool,env=process.env,lookup=resolveHost,clock=()=>new Date()}={}){
  const mutate=createLocalPracticeOmsSettlementTransaction({pool,env,lookup,clock,
    isCurrentSecurity:isCurrentPracticeSecurity,beforeCommand:enforcePracticeOmsExecutionPolicy});
  return request=>{localOnly(env,pool);return mutate(request);};
}
const expectedFields=["expectedRevision","expectedSha256","expectedOmsRevision","expectedOmsSha256","command"];
const revision=value=>Number.isSafeInteger(value)&&value>=1;
const record=x=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
export function validatePracticeOmsRequest(input){
  if(!record(input)||Object.keys(input).length!==expectedFields.length||!expectedFields.every(k=>Object.hasOwn(input,k))||
    !revision(input.expectedRevision)||!revision(input.expectedOmsRevision)||
    typeof input.expectedSha256!=="string"||!digest.test(input.expectedSha256)||
    typeof input.expectedOmsSha256!=="string"||!digest.test(input.expectedOmsSha256))fail("PRACTICE_OMS_MUTATION_CONTRACT_REQUIRED");
  return {...input,command:validateOmsCommand(input.command)};
}
function verifiedBundle(owner,result){
  const state=result?.state,oms=result?.oms;
  if(state?.ownerId!==owner||oms?.ownerId!==owner||state.productScope!=="PRACTICE"||oms.productScope!=="PRACTICE"||
    state.snapshotVersion!==1||oms.snapshotVersion!==1||!revision(state.stateRevision)||!revision(oms.omsRevision)||
    practiceSnapshotDigest(owner,validatePracticeSnapshot(owner,state.snapshot))!==state.sha256||
    practiceOmsDigest(owner,oms.executionRaw)!==oms.sha256)fail("PRACTICE_OMS_RESPONSE_INVALID");
  return {state,oms};
}
const invalid=new Set(["PRACTICE_OMS_MUTATION_CONTRACT_REQUIRED","PRACTICE_OMS_COMMAND_INVALID","PRACTICE_OMS_ORDER_IDS_INVALID"]);
const conflict=new Set(["PRACTICE_STATE_STALE_REVISION","PRACTICE_OMS_STALE_REVISION","PRACTICE_STATE_DNA_REQUIRED",
  "PRACTICE_OMS_AUTHORITY_REQUIRED","PRACTICE_OMS_EXECUTION_REQUIRED","PRACTICE_OMS_ORDER_NOT_FOUND",
  "ACTIVE_EXECUTION_REPLACEMENT_FORBIDDEN","PRACTICE_OMS_CREATE_ID_CONFLICT","PRACTICE_OMS_CREATE_ALREADY_ARCHIVED",
  "PRACTICE_OMS_ORDER_STATUS_FORBIDDEN","PRACTICE_OMS_ORDER_EVIDENCE_CONFLICT","PRACTICE_ORDER_NOT_READY_FOR_ROUTING",
  "PRACTICE_ORDER_NOT_READY_FOR_FILL","PRACTICE_SECURITY_NOT_CURRENTLY_AVAILABLE","PRACTICE_SELL_HOLDING_REQUIRED",
  "PRACTICE_OMS_ORDER_INTENT_INVALID","INSUFFICIENT_PRACTICE_CASH","INVALID_PRACTICE_FILL","ACTIVE_EXECUTION_RELEASE_FORBIDDEN",
  "PRACTICE_OMS_RESUME_REQUIRED","PRACTICE_OMS_COMPLETE_REVIEW_REQUIRED","PRACTICE_OMS_ROUTING_REQUIRED","PRACTICE_OMS_COMPLETE_FILL_BATCH_REQUIRED",
  "PRACTICE_OMS_PREPARED_SELECTION_REQUIRED","PRACTICE_OMS_HANDOFF_CONFIRMATION_REQUIRED"]);
const uncertain=new Set(["PRACTICE_STATE_COMMIT_UNCONFIRMED","PRACTICE_STATE_ROLLBACK_UNCONFIRMED"]);
export function createPracticeOmsHandlers({read,mutate,env=process.env}={}){
  if(typeof read!=="function"||typeof mutate!=="function")fail("PRACTICE_OMS_DEPENDENCIES_REQUIRED");
  function handler(method){
    return async function(req,res){
      res.set("Cache-Control","private, no-store");res.set("Pragma","no-cache");
      const reject=(status,code)=>res.status(status).json({ok:false,code});
      if(req.method!==method){res.set("Allow",method);return reject(405,"PRACTICE_OMS_METHOD_NOT_ALLOWED");}
      const owner=req.user?.id;
      if(typeof owner!=="string"||!uuid.test(owner))return reject(401,"PRACTICE_STATE_AUTHENTICATED_OWNER_REQUIRED");
      if(req.user?.role!=="USER"||req.params?.userId!==owner)return reject(403,"PRACTICE_STATE_OWNER_MISMATCH");
      if(Object.keys(req.query||{}).length)return reject(400,"PRACTICE_STATE_QUERY_NOT_ALLOWED");
      if(method==="GET"&&Object.keys(req.body||{}).length)return reject(400,"PRACTICE_OMS_BODY_NOT_ALLOWED");
      try{
        localOnly(env);
        if(method==="GET"){
          const result=verifiedBundle(owner,await read(owner));
          localOnly(env);
          return res.status(200).json({ok:true,...result});
        }
        const request=validatePracticeOmsRequest(req.body);
        const result=await mutate({ownerId:owner,...request});
        const bundle=verifiedBundle(owner,result);
        if(typeof result.changed!=="boolean")fail("PRACTICE_OMS_RESPONSE_INVALID");
        localOnly(env);
        return res.status(200).json({ok:true,changed:result.changed,...bundle});
      }catch(err){
        const code=err?.code;
        if(invalid.has(code))return reject(400,code);
        if(code==="PRACTICE_STATE_ACTIVE_OWNER_REQUIRED")return reject(403,code);
        if(code==="PRACTICE_STATE_NOT_FOUND")return reject(404,code);
        if(conflict.has(code))return reject(409,code);
        if(uncertain.has(code))return reject(503,code);
        return reject(503,"PRACTICE_OMS_UNAVAILABLE");
      }
    };
  }
  return Object.freeze({getPracticeOms:handler("GET"),postPracticeOmsCommand:handler("POST")});
}
