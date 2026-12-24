// Local UAT only. Read the authenticated investor's PRACTICE snapshot.
// This module has no import/capture, create, update, delete or REAL authority.
import {deployedPractice,assertDeployedPracticeEnabled,checkDeployedPracticeAddresses,
  checkDeployedPracticeTarget,recheckPracticeRuntime} from "../auth/deployedPracticePolicy.js";
import { lookup as resolveHost } from "node:dns/promises";
import { createPracticeAccountStateRepository } from "./practiceAccountState.repository.candidate.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const loopback=new Set(["127.0.0.1","::1"]);
const allowedNames=new Set(["localhost",...loopback]);
function fail(code) {
  const error=new Error(code);
  error.code=code;
  throw error;
}
function localOnly(env,pool) {
  if(deployedPractice(env))return assertDeployedPracticeEnabled(env,pool);
  if (env.NODE_ENV!=="development" || env.UAT_RELEASE!=="HOLD" ||
      env.REAL_DEPLOYED_UAT_ENABLED==="true" || env.RAILWAY_ENVIRONMENT!=null ||
      env.RAILWAY_PROJECT_ID!=null || env.RAILWAY_ENVIRONMENT_ID!=null ||
      env.VERCEL!=null || env.CI==="true" || env.PGSERVICE ||
      env.PGSERVICEFILE || env.PGHOSTADDR) fail("PRACTICE_STATE_LOCAL_DATABASE_REQUIRED");
  const options=pool?.options||{};
  const host=String(options.host||"").toLowerCase();
  if (!allowedNames.has(host) || Number(options.port||5432)!==5432 ||
      options.database!=="gatecep_trader" || options.connectionString)
    fail("PRACTICE_STATE_LOCAL_DATABASE_REQUIRED");
  return host;
}
const columns="owner_id, product_scope, state_revision, state_origin, snapshot_version, snapshot_payload, snapshot_sha256";
const stateSelect=`SELECT ${columns} FROM public.practice_account_states WHERE owner_id=$1 AND product_scope='PRACTICE'`;
const normalized=sql=>sql.trim().replace(/\s+/g," ");

export function createLocalPracticeAccountStateReader({pool,env=process.env,lookup=resolveHost}) {
  return async function read(owner) {
    if (typeof owner!=="string" || !uuid.test(owner)) fail("PRACTICE_STATE_OWNER_REQUIRED");
    const deployed=deployedPractice(env);
    const host=localOnly(env,pool);
    const addresses=await lookup(host,{all:true});
    if(deployed)checkDeployedPracticeAddresses(addresses);
    else if (!Array.isArray(addresses) || !addresses.length || addresses.some(r=>!loopback.has(r.address)))
      fail("PRACTICE_STATE_LOCAL_DATABASE_REQUIRED");
    const client=await pool.connect();
    let began=false, discard=true;
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      began=true;
      const identity=await client.query(`SELECT current_database() AS database_name,
        host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
        current_setting('transaction_read_only') AS read_only`);
      const target=identity.rows?.[0];
      if(deployed)checkDeployedPracticeTarget(identity.rows,addresses,false);
      else if (identity.rows?.length!==1 || target.database_name!=="gatecep_trader" ||
          target.server_port!==5432 || target.read_only!=="on" ||
          !addresses.some(a=>a.address===target.server_address))
        fail("PRACTICE_STATE_LOCAL_DATABASE_REQUIRED");
      const auth=await client.query(`SELECT id::text AS owner_id, role::text AS role, status::text AS status
        FROM public.auth_users WHERE id=$1::uuid`,[owner]);
      if (auth.rows?.length!==1 || auth.rows[0].owner_id!==owner ||
          auth.rows[0].role!=="USER" || auth.rows[0].status!=="ACTIVE")
        fail("PRACTICE_STATE_ACTIVE_OWNER_REQUIRED");
      const dna=await client.query(`SELECT owner_id::text AS owner_id, product_scope,
        jsonb_typeof(dna_payload) AS payload_type FROM public.investor_dna_profiles
        WHERE owner_id=$1::uuid AND product_scope='PRACTICE'`,[owner]);
      if (dna.rows?.length!==1 || dna.rows[0].owner_id!==owner ||
          dna.rows[0].product_scope!=="PRACTICE" || dna.rows[0].payload_type!=="object")
        fail("PRACTICE_STATE_DNA_REQUIRED");
      const repository=createPracticeAccountStateRepository({
        query:(sql,params)=>{
          if (normalized(sql)!==stateSelect || !Array.isArray(params) ||
              params.length!==1 || params[0]!==owner)
            fail("PRACTICE_STATE_READ_QUERY_NOT_AUTHORIZED");
          return client.query(sql,params);
        },
        authorizeLegacyCapture:async()=>false
      });
      // Verify the repository digest and scope before releasing any snapshot.
      const result=await repository.read(owner);
      // Recheck the runtime interlock before returning any data.
      recheckPracticeRuntime(env,pool,deployed,host,localOnly);
      return result;
    } finally {
      try {
        if (began) {
          await client.query("ROLLBACK");
          discard=false;
        }
      } catch {
        fail("PRACTICE_STATE_READ_ROLLBACK_UNCONFIRMED");
      } finally {
        // Destroy the pooled connection if BEGIN or ROLLBACK failed.
        client.release(discard?true:undefined);
      }
    }
  };
}

export function createPracticeAccountStateGetHandler({read}) {
  if (typeof read!=="function") fail("PRACTICE_STATE_READ_DEPENDENCY_REQUIRED");
  return async function getPracticeState(req,res) {
    res.set("Cache-Control","private, no-store");
    res.set("Pragma","no-cache");
    const error=(status,code)=>res.status(status).json({ok:false,code});
    if (req.method!=="GET") {
      res.set("Allow","GET");
      return error(405,"PRACTICE_STATE_METHOD_NOT_ALLOWED");
    }
    const owner=req.user?.id;
    if (typeof owner!=="string" || !uuid.test(owner)) return error(401,"PRACTICE_STATE_AUTHENTICATED_OWNER_REQUIRED");
    if (req.user?.role!=="USER" || req.params?.userId!==owner)
      return error(403,"PRACTICE_STATE_OWNER_MISMATCH");
    if (Object.keys(req.query||{}).length!==0)
      return error(400,"PRACTICE_STATE_QUERY_NOT_ALLOWED");
    try {
      const value=await read(owner);
      if (value===null) return error(404,"PRACTICE_STATE_NOT_FOUND");
      if (value.ownerId!==owner || value.productScope!=="PRACTICE" ||
          value.snapshotVersion!==1 || !Number.isSafeInteger(value.stateRevision) ||
          value.stateRevision<1 || !/^[0-9a-f]{64}$/.test(value.sha256||""))
        return error(503,"PRACTICE_STATE_UNAVAILABLE");
      return res.status(200).json({ok:true,state:value});
    } catch (err) {
      if (err?.code==="PRACTICE_STATE_ACTIVE_OWNER_REQUIRED")
        return error(403,"PRACTICE_STATE_ACTIVE_OWNER_REQUIRED");
      if (err?.code==="PRACTICE_STATE_DNA_REQUIRED")
        return error(409,"PRACTICE_STATE_DNA_REQUIRED");
      return error(503,"PRACTICE_STATE_UNAVAILABLE");
    }
  };
}
