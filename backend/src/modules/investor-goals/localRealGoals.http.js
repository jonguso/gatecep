// Local UAT and explicitly authorized deployed planning UAT. Global REAL grant remains mandatory.
// No caller-supplied owner or product scope. No Practice, portfolio, DNA, or cash writes.
import { lookup as resolveHost } from "node:dns/promises";
import { createHash } from "node:crypto";
import { assertDeployedPlanningEnabled, assertDeployedPlanningAddresses,
  assertDeployedPlanningTarget } from "../auth/deployedInvestorPlanningPolicy.js";
import { createRealPasswordOnlyVerifier } from "../auth/realPasswordOnlyVerifier.uat01j2.js";
import { createRealGoalRepository, validateRealGoalCommand } from "./realGoalDetails.repository.candidate.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const grantPattern=/^[0-9a-f]{64}$/;
const hosts=new Set(["localhost","127.0.0.1","::1"]);
const loopback=new Set(["127.0.0.1","::1"]);
function fail(code){const error=new Error(code);error.code=code;throw error;}
export function assertLocalRealGoalsEnabled(env=process.env,pool){
  if(env.REAL_DEPLOYED_PLANNING_ENABLED==="true")return assertDeployedPlanningEnabled(env,pool);
  if(env.REAL_LOCAL_GOALS_ENABLED!=="true" ||
    env.REAL_ACCESS_ENABLED!=="true" || env.REAL_LOCAL_UAT_ENABLED!=="true" ||
    env.NODE_ENV!=="development" || env.UAT_RELEASE!=="HOLD" ||
    env.REAL_DEPLOYED_UAT_ENABLED!=="false" || env.RAILWAY_ENVIRONMENT!=null ||
    env.RAILWAY_PROJECT_ID!=null || env.RAILWAY_ENVIRONMENT_ID!=null ||
    env.VERCEL!=null || env.CI==="true" || env.PGSERVICE || env.PGSERVICEFILE || env.PGHOSTADDR ||
    (env.PGHOST && !hosts.has(String(env.PGHOST).toLowerCase())) ||
    (env.PGPORT && Number(env.PGPORT)!==5432) ||
    (env.PGDATABASE && env.PGDATABASE!=="gatecep_trader")) fail("REAL_GOALS_LOCAL_ONLY");
  if(!pool)return;
  const options=pool.options||{}, host=String(options.host||"").toLowerCase();
  if(!hosts.has(host)||Number(options.port||5432)!==5432||options.database!=="gatecep_trader"||options.connectionString)
    fail("REAL_GOALS_LOCAL_ONLY");
  return host;
}

export function createLocalRealGoalsService({pool,env=process.env,lookup=resolveHost}={}){
  if(!pool||typeof pool.connect!=="function"||typeof lookup!=="function")fail("REAL_GOALS_DEPENDENCIES_REQUIRED");
  async function perform(owner,input,write,grantToken){
    if(typeof owner!=="string"||!uuid.test(owner))fail("REAL_GOAL_OWNER_REQUIRED");
    if(typeof grantToken!=="string"||!grantPattern.test(grantToken))fail("REAL_STEP_UP_REQUIRED");
    const command=write?validateRealGoalCommand(input):null;
    const deployed=env.REAL_DEPLOYED_PLANNING_ENABLED==="true";
    const host=assertLocalRealGoalsEnabled(env,pool);
    const addresses=await lookup(host,{all:true});
    if(deployed)assertDeployedPlanningAddresses(addresses);
    else if(!Array.isArray(addresses)||!addresses.length||addresses.some(a=>!loopback.has(a.address)))
      fail("REAL_GOALS_LOCAL_ONLY");
    const client=await pool.connect();
    let began=false,commitAttempted=false,discard=true;
    try{
      await client.query(write?"BEGIN READ WRITE":"BEGIN READ ONLY");
      began=true;
      await client.query("SET LOCAL statement_timeout = '10s'");
      await client.query("SET LOCAL lock_timeout = '3s'");
      const target=(await client.query(`SELECT current_database() AS database_name,
        host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
        current_setting('transaction_read_only') AS read_only`)).rows;
      if(deployed)assertDeployedPlanningTarget(target,addresses,write);
      else if(target?.length!==1||target[0].database_name!=="gatecep_trader"||
        target[0].server_port!==5432||target[0].read_only!==(write?"off":"on")||
        !addresses.some(a=>a.address===target[0].server_address))fail("REAL_GOALS_LOCAL_ONLY");
      // The global REAL boundary must first bind the header grant to the authenticated
      // request session. Revalidate that same authorized grant inside this transaction.
      // The grant itself identifies its DB session; never accept a session/owner from the body.
      const tokenHash=createHash("sha256").update(grantToken).digest("hex");
      const bound=(await client.query(`SELECT session_id::text AS session_id
        FROM public.auth_real_grants WHERE token_hash=$1 AND user_id=$2::uuid
        AND product_scope='REAL_INVESTOR'`,[tokenHash,owner])).rows;
      if(bound?.length!==1||!uuid.test(bound[0].session_id))fail("REAL_STEP_UP_REQUIRED");
      const sessionId=bound[0].session_id;
      // Same trusted verifier as the request gate. For writes, lock the checked rows
      // until COMMIT to serialize grant/session revocation and entitlement changes.
      const verifier=createRealPasswordOnlyVerifier({pool:{query:(sql,args)=>
        client.query(sql+(write?" FOR SHARE OF g, s, e, u":""),args)}});
      const verify=async()=>{
        if(!await verifier.verify({token:grantToken,userId:owner,sessionId}))
          fail("REAL_STEP_UP_REQUIRED");
      };
      await verify();
      const repo=createRealGoalRepository({query:(sql,args)=>client.query(sql,args)});
      const result=write?await repo.save(owner,command):await repo.list(owner);
      // Recheck the runtime interlock and grant before committing or disclosing data.
      await verify();
      if(deployed!==(env.REAL_DEPLOYED_PLANNING_ENABLED==="true") ||
        assertLocalRealGoalsEnabled(env,pool)!==host)fail("REAL_GOALS_LOCAL_ONLY");
      if(write){
        commitAttempted=true;
        try{await client.query("COMMIT");}catch{fail("REAL_GOAL_COMMIT_UNCONFIRMED");}
      }else{
        try{await client.query("ROLLBACK");}catch{began=false;fail("REAL_GOAL_ROLLBACK_UNCONFIRMED");}
      }
      began=false;discard=false;
      return result;
    }finally{
      try{
        if(began&&!commitAttempted){
          try{await client.query("ROLLBACK");discard=false;}
          catch{fail("REAL_GOAL_ROLLBACK_UNCONFIRMED");}
        }
      }finally{client.release(discard?true:undefined);}
    }
  }
  return Object.freeze({
    list:(owner,grantToken)=>perform(owner,null,false,grantToken),
    save:(owner,input,grantToken)=>perform(owner,input,true,grantToken)
  });
}

function checkedGoal(goal){
  if(!goal||goal.currency!=="KES"||goal.priority!=="MEDIUM"||
    goal.source!=="SERVER_REAL_GOALS"||!Number.isInteger(goal.revision)||goal.revision<1||
    goal.revision>2147483647||typeof goal.updatedAt!=="string"||
    !Number.isFinite(Date.parse(goal.updatedAt)))fail("REAL_GOAL_RESPONSE_INVALID");
  let g;
  try{g=validateRealGoalCommand({id:goal.id,name:goal.name,targetAmount:goal.targetAmount,
    targetDate:goal.targetDate,expectedRevision:0});}
  catch{fail("REAL_GOAL_RESPONSE_INVALID");}
  if(goal.name!==g.name||goal.targetAmount!==g.targetAmount)fail("REAL_GOAL_RESPONSE_INVALID");
  // Return only the validated goal projection.
  return {id:g.id,name:g.name,targetAmount:g.targetAmount,targetDate:g.targetDate,
    currency:"KES",priority:"MEDIUM",source:"SERVER_REAL_GOALS",
    revision:goal.revision,updatedAt:goal.updatedAt};
}
const invalid=new Set(["REAL_GOAL_FIELDS_INVALID","REAL_GOAL_ID_INVALID","REAL_GOAL_NAME_INVALID",
  "REAL_GOAL_AMOUNT_INVALID","REAL_GOAL_DATE_INVALID","REAL_GOAL_REVISION_INVALID"]);
export function createRealGoalsHandlers({service,env=process.env}={}){
  if(typeof service?.list!=="function"||typeof service?.save!=="function")fail("REAL_GOALS_DEPENDENCIES_REQUIRED");
  function handler(method){
    return async function(req,res){
      res.set("Cache-Control","private, no-store");res.set("Pragma","no-cache");
      const reject=(status,code)=>res.status(status).json({ok:false,code});
      if(req.method!==method){res.set("Allow",method);return reject(405,"REAL_GOAL_METHOD_NOT_ALLOWED");}
      const owner=req.user?.id;
      if(typeof owner!=="string"||!uuid.test(owner))return reject(401,"REAL_GOAL_AUTHENTICATED_OWNER_REQUIRED");
      if(req.user?.role!=="USER"||Object.keys(req.params||{}).length!==0)return reject(403,"REAL_GOAL_OWNER_MISMATCH");
      if(Object.keys(req.query||{}).length)return reject(400,"REAL_GOAL_QUERY_NOT_ALLOWED");
      if(method==="GET"&&req.body!=null&&Object.keys(req.body).length)return reject(400,"REAL_GOAL_BODY_NOT_ALLOWED");
      try{
        assertLocalRealGoalsEnabled(env);
        const cmd=method==="POST"?validateRealGoalCommand(req.body):null;
        const grantToken=req.get?.("X-Real-Grant");
        if(typeof grantToken!=="string"||!grantPattern.test(grantToken))fail("REAL_STEP_UP_REQUIRED");
        const result=cmd?await service.save(owner,cmd,grantToken):await service.list(owner,grantToken);
        if(result?.ownerId!==owner||result.productScope!=="REAL")fail("REAL_GOAL_RESPONSE_INVALID");
        assertLocalRealGoalsEnabled(env);
        if(cmd){
          const goal=checkedGoal(result.goal);
          if(goal.id!==cmd.id||goal.name!==cmd.name||goal.targetAmount!==cmd.targetAmount||
            goal.targetDate!==cmd.targetDate||goal.revision!==cmd.expectedRevision+1)fail("REAL_GOAL_RESPONSE_INVALID");
          return res.status(200).json({ok:true,ownerId:owner,productScope:"REAL",goal});
        }
        if(!Array.isArray(result.goals))fail("REAL_GOAL_RESPONSE_INVALID");
        const goals=result.goals.map(checkedGoal);
        if(new Set(goals.map(g=>g.id)).size!==goals.length)fail("REAL_GOAL_RESPONSE_INVALID");
        return res.status(200).json({ok:true,ownerId:owner,productScope:"REAL",goals});
      }catch(error){
        const code=error?.code;
        if(invalid.has(code))return reject(400,code);
        if(code==="REAL_STEP_UP_REQUIRED")return reject(403,code);
        if(code==="REAL_GOAL_ACTIVE_OWNER_REQUIRED")return reject(403,code);
        if(code==="REAL_GOAL_REVISION_CONFLICT")return reject(409,code);
        if(code==="REAL_GOAL_COMMIT_UNCONFIRMED"||code==="REAL_GOAL_ROLLBACK_UNCONFIRMED"||
          code==="REAL_DEPLOYED_PLANNING_TARGET_REQUIRED"||
          code==="REAL_GOALS_LOCAL_ONLY")return reject(503,code);
        return reject(503,"REAL_GOALS_UNAVAILABLE");
      }
    };
  }
  return Object.freeze({getRealGoals:handler("GET"),postRealGoal:handler("POST")});
}
