// Local UAT only. The authenticated investor DNA router supplies authRequired + USER.
import {deployedPractice,assertDeployedPracticeEnabled,checkDeployedPracticeAddresses,
  checkDeployedPracticeTarget,recheckPracticeRuntime} from "../auth/deployedPracticePolicy.js";
import { lookup as resolveHost } from "node:dns/promises";
import { createPracticeGoalRepository, validatePracticeGoalCommand } from "./practiceGoalDetails.repository.candidate.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hosts=new Set(["localhost","127.0.0.1","::1"]);
const loopback=new Set(["127.0.0.1","::1"]);
function fail(code){const error=new Error(code);error.code=code;throw error;}
export function assertLocalPracticeGoalsEnabled(env=process.env,pool){
  if(deployedPractice(env))return assertDeployedPracticeEnabled(env,pool);
  if(env.PRACTICE_LOCAL_GOALS_ENABLED!=="true" ||
    env.NODE_ENV!=="development" || env.UAT_RELEASE!=="HOLD" ||
    env.REAL_DEPLOYED_UAT_ENABLED==="true" || env.RAILWAY_ENVIRONMENT!=null ||
    env.RAILWAY_PROJECT_ID!=null || env.RAILWAY_ENVIRONMENT_ID!=null ||
    env.VERCEL!=null || env.CI==="true" || env.PGSERVICE || env.PGSERVICEFILE || env.PGHOSTADDR ||
    (env.PGHOST && !hosts.has(String(env.PGHOST).toLowerCase())) ||
    (env.PGPORT && Number(env.PGPORT)!==5432) ||
    (env.PGDATABASE && env.PGDATABASE!=="gatecep_trader")) fail("PRACTICE_GOALS_LOCAL_ONLY");
  if(!pool)return;
  const options=pool.options||{}, host=String(options.host||"").toLowerCase();
  if(!hosts.has(host)||Number(options.port||5432)!==5432||options.database!=="gatecep_trader"||options.connectionString)
    fail("PRACTICE_GOALS_LOCAL_ONLY");
  return host;
}

export function createLocalPracticeGoalsService({pool,env=process.env,lookup=resolveHost}={}){
  if(!pool||typeof pool.connect!=="function"||typeof lookup!=="function")fail("PRACTICE_GOALS_DEPENDENCIES_REQUIRED");
  async function perform(owner,input,write){
    if(typeof owner!=="string"||!uuid.test(owner))fail("PRACTICE_GOAL_OWNER_REQUIRED");
    const command=write?validatePracticeGoalCommand(input):null;
    const deployed=deployedPractice(env);
    const host=assertLocalPracticeGoalsEnabled(env,pool);
    const addresses=await lookup(host,{all:true});
    if(deployed)checkDeployedPracticeAddresses(addresses);
    else if(!Array.isArray(addresses)||!addresses.length||addresses.some(a=>!loopback.has(a.address)))
      fail("PRACTICE_GOALS_LOCAL_ONLY");
    const client=await pool.connect();
    let began=false,commitAttempted=false,discard=true;
    try{
      await client.query(write?"BEGIN READ WRITE":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      began=true;
      await client.query("SET LOCAL statement_timeout = '10s'");
      await client.query("SET LOCAL lock_timeout = '3s'");
      const target=(await client.query(`SELECT current_database() AS database_name,
        host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
        current_setting('transaction_read_only') AS read_only`)).rows;
      if(deployed)checkDeployedPracticeTarget(target,addresses,write);
      else if(target?.length!==1||target[0].database_name!=="gatecep_trader"||
        target[0].server_port!==5432||target[0].read_only!==(write?"off":"on")||
        !addresses.some(a=>a.address===target[0].server_address))fail("PRACTICE_GOALS_LOCAL_ONLY");
      const lock=write?" FOR SHARE":"";
      const auth=(await client.query(`SELECT id::text AS owner_id, role::text AS role, status::text AS status
        FROM public.auth_users WHERE id=$1::uuid${lock}`,[owner])).rows;
      if(auth?.length!==1||auth[0].owner_id!==owner||auth[0].role!=="USER"||
        auth[0].status!=="ACTIVE")fail("PRACTICE_GOAL_ACTIVE_OWNER_REQUIRED");
      const dna=(await client.query(`SELECT owner_id::text AS owner_id, product_scope,
        jsonb_typeof(dna_payload) AS payload_type FROM public.investor_dna_profiles
        WHERE owner_id=$1::uuid AND product_scope='PRACTICE'${lock}`,[owner])).rows;
      if(dna?.length!==1||dna[0].owner_id!==owner||dna[0].product_scope!=="PRACTICE"||
        dna[0].payload_type!=="object")fail("PRACTICE_GOAL_DNA_REQUIRED");
      const repo=createPracticeGoalRepository({query:(sql,args)=>client.query(sql,args)});
      const result=write?await repo.save(owner,command):await repo.list(owner);
      // Recheck the runtime interlock before finalizing the transaction.
      recheckPracticeRuntime(env,pool,deployed,host,assertLocalPracticeGoalsEnabled);
      if(write){
        commitAttempted=true;
        try{await client.query("COMMIT");}catch{fail("PRACTICE_GOAL_COMMIT_UNCONFIRMED");}
      }else{
        try{await client.query("ROLLBACK");}catch{began=false;fail("PRACTICE_GOAL_ROLLBACK_UNCONFIRMED");}
      }
      began=false;discard=false;
      return result;
    }finally{
      try{
        if(began&&!commitAttempted){
          try{await client.query("ROLLBACK");discard=false;}
          catch{fail("PRACTICE_GOAL_ROLLBACK_UNCONFIRMED");}
        }
      }finally{client.release(discard?true:undefined);}
    }
  }
  return Object.freeze({
    list:owner=>perform(owner,null,false),
    save:(owner,input)=>perform(owner,input,true)
  });
}

function checkedGoal(goal){
  if(!goal||goal.currency!=="KES"||goal.priority!=="MEDIUM"||
    goal.source!=="SERVER_PRACTICE_GOALS"||!Number.isInteger(goal.revision)||goal.revision<1||
    goal.revision>2147483647||typeof goal.updatedAt!=="string"||
    !Number.isFinite(Date.parse(goal.updatedAt)))fail("PRACTICE_GOAL_RESPONSE_INVALID");
  let g;
  try{g=validatePracticeGoalCommand({id:goal.id,name:goal.name,targetAmount:goal.targetAmount,
    targetDate:goal.targetDate,expectedRevision:0});}
  catch{fail("PRACTICE_GOAL_RESPONSE_INVALID");}
  if(goal.name!==g.name||goal.targetAmount!==g.targetAmount)fail("PRACTICE_GOAL_RESPONSE_INVALID");
  // Return only the validated goal projection.
  return {id:g.id,name:g.name,targetAmount:g.targetAmount,targetDate:g.targetDate,
    currency:"KES",priority:"MEDIUM",source:"SERVER_PRACTICE_GOALS",
    revision:goal.revision,updatedAt:goal.updatedAt};
}
const invalid=new Set(["PRACTICE_GOAL_FIELDS_INVALID","PRACTICE_GOAL_ID_INVALID","PRACTICE_GOAL_NAME_INVALID",
  "PRACTICE_GOAL_AMOUNT_INVALID","PRACTICE_GOAL_DATE_INVALID","PRACTICE_GOAL_REVISION_INVALID"]);
export function createPracticeGoalsHandlers({service,env=process.env}={}){
  if(typeof service?.list!=="function"||typeof service?.save!=="function")fail("PRACTICE_GOALS_DEPENDENCIES_REQUIRED");
  function handler(method){
    return async function(req,res){
      res.set("Cache-Control","private, no-store");res.set("Pragma","no-cache");
      const reject=(status,code)=>res.status(status).json({ok:false,code});
      if(req.method!==method){res.set("Allow",method);return reject(405,"PRACTICE_GOAL_METHOD_NOT_ALLOWED");}
      const owner=req.user?.id;
      if(typeof owner!=="string"||!uuid.test(owner))return reject(401,"PRACTICE_GOAL_AUTHENTICATED_OWNER_REQUIRED");
      if(req.user?.role!=="USER"||req.params?.userId!==owner)return reject(403,"PRACTICE_GOAL_OWNER_MISMATCH");
      if(Object.keys(req.query||{}).length)return reject(400,"PRACTICE_GOAL_QUERY_NOT_ALLOWED");
      if(method==="GET"&&req.body!=null&&Object.keys(req.body).length)return reject(400,"PRACTICE_GOAL_BODY_NOT_ALLOWED");
      try{
        assertLocalPracticeGoalsEnabled(env);
        const cmd=method==="POST"?validatePracticeGoalCommand(req.body):null;
        const result=cmd?await service.save(owner,cmd):await service.list(owner);
        if(result?.ownerId!==owner||result.productScope!=="PRACTICE")fail("PRACTICE_GOAL_RESPONSE_INVALID");
        assertLocalPracticeGoalsEnabled(env);
        if(cmd){
          const goal=checkedGoal(result.goal);
          if(goal.id!==cmd.id||goal.name!==cmd.name||goal.targetAmount!==cmd.targetAmount||
            goal.targetDate!==cmd.targetDate||goal.revision!==cmd.expectedRevision+1)fail("PRACTICE_GOAL_RESPONSE_INVALID");
          return res.status(200).json({ok:true,ownerId:owner,productScope:"PRACTICE",goal});
        }
        if(!Array.isArray(result.goals))fail("PRACTICE_GOAL_RESPONSE_INVALID");
        const goals=result.goals.map(checkedGoal);
        if(new Set(goals.map(g=>g.id)).size!==goals.length)fail("PRACTICE_GOAL_RESPONSE_INVALID");
        return res.status(200).json({ok:true,ownerId:owner,productScope:"PRACTICE",goals});
      }catch(error){
        const code=error?.code;
        if(invalid.has(code))return reject(400,code);
        if(code==="PRACTICE_GOAL_ACTIVE_OWNER_REQUIRED")return reject(403,code);
        if(code==="PRACTICE_GOAL_DNA_REQUIRED"||code==="PRACTICE_GOAL_REVISION_CONFLICT")return reject(409,code);
        if(code==="PRACTICE_GOAL_COMMIT_UNCONFIRMED"||code==="PRACTICE_GOAL_ROLLBACK_UNCONFIRMED"||
          code==="PRACTICE_GOALS_LOCAL_ONLY")return reject(503,code);
        return reject(503,"PRACTICE_GOALS_UNAVAILABLE");
      }
    };
  }
  return Object.freeze({getPracticeGoals:handler("GET"),postPracticeGoal:handler("POST")});
}
