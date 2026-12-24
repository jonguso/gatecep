// Local UAT only: no deployment authorization, no Map/cache fallback.
import {deployedPractice,assertDeployedPracticeEnabled,checkDeployedPracticeAddresses,
  checkDeployedPracticeTarget,recheckPracticeRuntime,assertNewPracticeOwner,practiceFailure} from "../auth/deployedPracticePolicy.js";
import { lookup as resolveHost } from "node:dns/promises";

const loopback = new Set(["127.0.0.1", "::1"]);
const localNames = new Set(["localhost", ...loopback]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const invalidInput = new Set([
  "DNA_INVALID_INPUT", "DNA_UNEXPECTED_FIELD", "DNA_INVALID_GOAL",
  "DNA_INVALID_TIMEHORIZON", "DNA_INVALID_MARKETDROP",
  "DNA_INVALID_CONTRIBUTION", "DNA_INVALID_EXPERIENCE", "DNA_INVALID_AMOUNT"
]);
function unavailable() {
  const err = new Error("PRACTICE_DNA_LOCAL_DATABASE_REQUIRED");
  err.code = "PRACTICE_DNA_LOCAL_DATABASE_REQUIRED";
  return err;
}

// The existing service is the sole producer of these parameterized statements.
// Only questionnaire first-create and scoped read can reach the deployed adapter.
const dnaRead="SELECT owner_id, product_scope, dna_payload, created_at, updated_at FROM public.investor_dna_profiles WHERE owner_id = $1::uuid AND product_scope = 'PRACTICE'";
const dnaInsert="INSERT INTO public.investor_dna_profiles (owner_id, product_scope, dna_payload) VALUES ($1::uuid, 'PRACTICE', $2::jsonb) ON CONFLICT (owner_id, product_scope) DO NOTHING RETURNING owner_id, product_scope, dna_payload, created_at, updated_at";
async function deployedDNAQuery({pool,env,lookup,text,params}) {
  const sql=String(text).trim().replace(/\s+/g," ");
  const write=sql===dnaInsert;
  if((!write&&sql!==dnaRead)||!Array.isArray(params)||params.length!==(write?2:1)||
    typeof params[0]!=="string"||!uuid.test(params[0]))throw unavailable();
  const owner=params[0],host=assertDeployedPracticeEnabled(env,pool);
  const addresses=await lookup(host,{all:true});checkDeployedPracticeAddresses(addresses);
  const client=await pool.connect();
  let began=false,commitAttempted=false,discard=true;
  try{
    await client.query(write?"BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");began=true;
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const identity=(await client.query(`SELECT current_database() AS database_name,
      host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
      current_setting('transaction_read_only') AS read_only`)).rows;
    checkDeployedPracticeTarget(identity,addresses,write);
    const auth=(await client.query(`SELECT id::text AS owner_id, role::text AS role, status::text AS status,
      created_at::timestamptz AS account_created_at FROM public.auth_users WHERE id=$1::uuid${write?" FOR UPDATE":""}`,[owner])).rows;
    if(auth?.length!==1||auth[0].owner_id!==owner||auth[0].role!=="USER"||auth[0].status!=="ACTIVE")
      practiceFailure("PRACTICE_DNA_ACTIVE_OWNER_REQUIRED");
    // Never fill in missing DNA for an investor with partial authoritative state.
    const existing=await client.query(dnaRead,[owner]);
    if(!Array.isArray(existing.rows)||existing.rows.length>1)throw unavailable();
    let result=existing;
    if(!existing.rows.length){
      assertNewPracticeOwner(env,auth[0]);
      const partial=(await client.query(`SELECT
        EXISTS(SELECT 1 FROM public.practice_account_states WHERE owner_id=$1::uuid AND product_scope='PRACTICE') AS has_state,
        EXISTS(SELECT 1 FROM public.practice_oms_states WHERE owner_id=$1::uuid AND product_scope='PRACTICE') AS has_oms`,[owner])).rows;
      if(partial?.length!==1||partial[0].has_state!==false||partial[0].has_oms!==false)
        practiceFailure("PRACTICE_STARTER_PARTIAL_STATE");
      if(write){
        assertNewPracticeOwner(env,auth[0]);
        recheckPracticeRuntime(env,pool,true,host,assertDeployedPracticeEnabled);
        result=await client.query(text,params);
      }
    }else if(write){
      // Same semantics as the original ON CONFLICT path without even attempting
      // an INSERT for an existing investor. The repository then rereads the winner.
      result={rows:[]};
    }
    recheckPracticeRuntime(env,pool,true,host,assertDeployedPracticeEnabled);
    if(write&&!existing.rows.length){
      assertNewPracticeOwner(env,auth[0]);
      commitAttempted=true;
      try{await client.query("COMMIT");}catch{practiceFailure("PRACTICE_DNA_COMMIT_UNCONFIRMED");}
    }else await client.query("ROLLBACK");
    began=false;discard=false;
    return result;
  }finally{
    try{if(began&&!commitAttempted){await client.query("ROLLBACK");discard=false;}}
    catch{practiceFailure("PRACTICE_DNA_ROLLBACK_UNCONFIRMED");}
    finally{client.release(discard?true:undefined);}
  }
}

export function createLocalPracticeDNAQuery({ pool, env = process.env, lookup = resolveHost }) {
  return async function query(text, params) {
    if(deployedPractice(env))return deployedDNAQuery({pool,env,lookup,text,params});
    if (env.NODE_ENV !== "development" || env.UAT_RELEASE !== "HOLD" ||
        env.RAILWAY_ENVIRONMENT != null || env.RAILWAY_PROJECT_ID != null ||
        env.RAILWAY_ENVIRONMENT_ID != null || env.VERCEL != null ||
        env.CI === "true" || env.PGSERVICE || env.PGSERVICEFILE || env.PGHOSTADDR) {
      throw unavailable();
    }
    const options = pool?.options || {};
    const host = String(options.host || "").toLowerCase();
    if (!localNames.has(host) || Number(options.port || 5432) !== 5432 ||
        options.database !== "gatecep_trader" || options.connectionString) {
      throw unavailable();
    }
    const addresses = await lookup(host, { all: true });
    if (!addresses.length || addresses.some(row => !loopback.has(row.address))) {
      throw unavailable();
    }
    const client = await pool.connect();
    try {
      const identity = await client.query(`
        SELECT current_database() AS database_name,
               host(inet_server_addr()) AS server_address,
               inet_server_port() AS server_port
      `);
      const row = identity.rows?.[0];
      if (identity.rows?.length !== 1 || row.database_name !== "gatecep_trader" ||
          row.server_port !== 5432 || !addresses.some(a => a.address === row.server_address)) {
        throw unavailable();
      }
      return await client.query(text, params);
    } finally {
      client.release();
    }
  };
}

function errorResponse(res, status, code, message = code) {
  return res.status(status).json({ok:false, code, error:message});
}

export function createPracticeDNAHandlers({ service }) {
  function owner(req, res, pathOwner = false) {
    const id = req.user?.id;
    if (typeof id !== "string" || !uuid.test(id)) {
      errorResponse(res, 401, "DNA_AUTHENTICATED_OWNER_REQUIRED");
      return null;
    }
    if (pathOwner && req.params?.userId !== id) {
      errorResponse(res, 403, "INVESTOR_DNA_OWNER_MISMATCH");
      return null;
    }
    return id;
  }

  async function create(req, res) {
    const id = owner(req, res);
    if (!id) return;
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return errorResponse(res, 400, "DNA_INVALID_INPUT");
    }
    if (req.body.userId != null && req.body.userId !== id) {
      return errorResponse(res, 403, "INVESTOR_DNA_OWNER_MISMATCH");
    }
    // Compatibility with the original route: an explicitly matching userId
    // may be present, but it never supplies the authoritative owner.
    const {userId: ignoredOwner, ...payload} = req.body;
    try {
      const result = await service.createIfAbsent(id, payload);
      return res.status(result.created ? 201 : 200).json({ok:true,...result});
    } catch (err) {
      if (invalidInput.has(err?.code)) return errorResponse(res, 400, err.code);
      if (err?.code==="PRACTICE_DNA_ACTIVE_OWNER_REQUIRED") return errorResponse(res,403,err.code);
      if (["PRACTICE_LEGACY_RECOVERY_REQUIRED","PRACTICE_STARTER_PARTIAL_STATE"].includes(err?.code))
        return errorResponse(res,409,err.code);
      return errorResponse(res, 503, "PRACTICE_DNA_UNAVAILABLE");
    }
  }

  async function get(req, res) {
    const id = owner(req, res, true);
    if (!id) return;
    try {
      const result = await service.read(id);
      if (result === null) {
        return errorResponse(res, 404, "PRACTICE_DNA_NOT_FOUND", "Investor DNA not found");
      }
      return res.json({ok:true,...result});
    } catch (err) {
      if (err?.code==="PRACTICE_DNA_ACTIVE_OWNER_REQUIRED") return errorResponse(res,403,err.code);
      if (["PRACTICE_LEGACY_RECOVERY_REQUIRED","PRACTICE_STARTER_PARTIAL_STATE"].includes(err?.code))
        return errorResponse(res,409,err.code);
      return errorResponse(res, 503, "PRACTICE_DNA_UNAVAILABLE");
    }
  }

  async function update(req, res) {
    if (!owner(req, res, true)) return;
    // No active app PATCH consumer was found. The old arbitrary-field Map
    // merge cannot safely update an authoritative persistent record.
    res.set("Allow", "GET");
    return errorResponse(res, 405, "PRACTICE_DNA_EDIT_NOT_YET_AUTHORIZED");
  }

  return Object.freeze({create,get,update});
}
