// Candidate only: do not mount until server-side quote provenance, route and UI integration are verified.
// No REAL writes, no replacement of existing Practice records, no client-supplied portfolio.
import {deployedPractice,assertDeployedPracticeEnabled,checkDeployedPracticeAddresses,
  checkDeployedPracticeTarget,recheckPracticeRuntime,assertNewPracticeOwner,practiceFailure} from "../auth/deployedPracticePolicy.js";
import {lookup as resolveHost} from "node:dns/promises";
import {createPersistentPracticeInvestorDNA} from "../investor-dna/investorDNA.persistentPractice.candidate.js";
import {createPracticeAccountStateRepository,validatePracticeSnapshot,practiceSnapshotDigest} from "./practiceAccountState.repository.candidate.js";
import {decodePracticeOmsRow,practiceOmsDigest} from "./practiceOmsState.repository.candidate.js";
import {buildPracticeStarterPreview,starterRequire as check} from "./practiceStarterAllocation.candidate.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const digest=/^[a-f0-9]{64}$/;
const loopback=new Set(["127.0.0.1","::1"]);
const ownerError="PRACTICE_STARTER_OWNER_REQUIRED",localError="PRACTICE_STARTER_LOCAL_ONLY";
const norm=s=>s.trim().replace(/\s+/g," ");
const dnaSelect="SELECT owner_id, product_scope, dna_payload, created_at, updated_at FROM public.investor_dna_profiles WHERE owner_id = $1::uuid AND product_scope = 'PRACTICE'";
const stateSelect="SELECT owner_id, product_scope, state_revision, state_origin, snapshot_version, snapshot_payload, snapshot_sha256 FROM public.practice_account_states WHERE owner_id=$1 AND product_scope='PRACTICE'";
const omsSelect="SELECT owner_id, product_scope, oms_revision, snapshot_version, execution_raw, execution_sha256 FROM public.practice_oms_states WHERE owner_id=$1 AND product_scope='PRACTICE'";
const oneOrNone=result=>{
  check(Array.isArray(result?.rows)&&result.rows.length<=1,"PRACTICE_STARTER_DB_RESPONSE_INVALID");
  return result.rows[0]||null;
};
function localOnly(env,pool,owner){
  if(deployedPractice(env)){
    check(typeof owner==="string"&&uuid.test(owner),ownerError);
    return assertDeployedPracticeEnabled(env,pool);
  }
  check(typeof owner==="string"&&uuid.test(owner)&&owner===env.PRACTICE_LOCAL_STARTER_OWNER_ID&&
    owner!=="f360c56b-8ff1-4d90-896d-7cfeb35de037",ownerError);
  check(env.NODE_ENV==="development"&&env.UAT_RELEASE==="HOLD"&&
    env.PRACTICE_LOCAL_STARTER_ENABLED==="true"&&env.PRACTICE_LOCAL_STATE_MUTATION_ENABLED==="true"&&
    env.PRACTICE_LOCAL_OMS_MUTATION_ENABLED==="true"&&env.REAL_DEPLOYED_UAT_ENABLED!=="true"&&
    env.CI!=="true"&&["RAILWAY_ENVIRONMENT","RAILWAY_PROJECT_ID","RAILWAY_ENVIRONMENT_ID","VERCEL",
      "PGSERVICE","PGSERVICEFILE","PGHOSTADDR"].every(k=>env[k]==null),localError);
  const options=pool?.options||{},host=String(options.host||"").toLowerCase();
  check((loopback.has(host)||host==="localhost")&&Number(options.port||5432)===5432&&
    options.database==="gatecep_trader"&&!options.connectionString,localError);
  return host;
}
function validateConfirmation(body){
  check(body&&typeof body==="object"&&!Array.isArray(body)&&
    Object.keys(body).sort().join(",")==="confirmed,planSha256"&&body.confirmed===true&&
    typeof body.planSha256==="string"&&digest.test(body.planSha256),"PRACTICE_STARTER_CONFIRMATION_REQUIRED");
}
function snapshotFromPlan(owner,plan,now){
  const portfolio={ownerId:owner,productScope:"PRACTICE",brokerId:"GDB",
    type:"GATECEP_PRACTICE_PORTFOLIO",capitalModel:"GATECEP_PRACTICE_INVEST_MAX_V1",
    investorPlanningAmount:plan.investorPlanningAmount,initialInvestmentCapital:plan.startingAmount,
    initialAllocationRemainder:plan.availableCash,status:"ACTIVE",investorType:plan.investorType,
    riskProfile:plan.riskProfile,startingAmount:plan.startingAmount,investedAmount:plan.investedAmount,
    availableCash:plan.availableCash,holdings:plan.holdings,practiceRevision:0,
    practiceOperations:{},practiceSettlements:{},createdAt:now,updatedAt:now,
    starterPlanSha256:plan.planSha256};
  return validatePracticeSnapshot(owner,{practicePortfolio:JSON.stringify(portfolio),
    practiceSimulatedTrades:"[]",practiceFundingEvents:"[]",practiceExecutionHistory:"[]",
    practicePendingFundingIntent:null,practiceCorporateActionProjections:null});
}

export function createLocalPracticeStarter({pool,env=process.env,lookup=resolveHost,readVerifiedQuotes,clock=()=>new Date()}={}){
  check(typeof pool?.connect==="function"&&typeof readVerifiedQuotes==="function","PRACTICE_STARTER_DEPENDENCIES_REQUIRED");
  async function run(owner,body,isConfirmation){
    if(isConfirmation)validateConfirmation(body);
    const deployed=deployedPractice(env);
    const host=localOnly(env,pool,owner);
    const addresses=await lookup(host,{all:true});
    if(deployed)checkDeployedPracticeAddresses(addresses);
    else check(Array.isArray(addresses)&&addresses.length>0&&addresses.every(a=>loopback.has(a.address)),localError);
    const client=await pool.connect();
    let began=false,committing=false,discard=true;
    try{
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE");
      began=true;
      await client.query("SET LOCAL statement_timeout = '10s'");
      await client.query("SET LOCAL lock_timeout = '3s'");
      if(deployed)await client.query("SET LOCAL TIME ZONE 'UTC'");
      const identity=oneOrNone(await client.query(`SELECT current_database() AS database_name,
        host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
        current_setting('transaction_read_only') AS read_only`));
      if(deployed)checkDeployedPracticeTarget([identity],addresses,true);
      else check(identity?.database_name==="gatecep_trader"&&identity.server_port===5432&&identity.read_only==="off"&&
        addresses.some(a=>a.address===identity.server_address),localError);
      // Existing financial commands lock owner before DNA, account state and OMS.
      // An exclusive owner lock serializes first initialization even when child rows are absent.
      const auth=oneOrNone(await client.query(`SELECT id::text AS owner_id, username, role::text AS role,
        status::text AS status, email_verified_at IS NOT NULL AS email_verified,
        phone_verified_at IS NOT NULL AS phone_verified${deployed?", created_at::timestamptz AS account_created_at":""} FROM public.auth_users WHERE id=$1::uuid FOR UPDATE`,[owner]));
      if(deployed)check(auth?.owner_id===owner&&auth.role==="USER"&&auth.status==="ACTIVE",ownerError);
      else check(auth?.owner_id===owner&&auth.username==="bponguso"&&auth.role==="USER"&&auth.status==="ACTIVE"&&
        auth.email_verified===true&&auth.phone_verified===true,ownerError);
      const only=(expected,lock)=>(sql,params)=>{
        check(norm(sql)===expected&&Array.isArray(params)&&params.length===1&&params[0]===owner,
          "PRACTICE_STARTER_QUERY_NOT_AUTHORIZED");
        return client.query(sql.trim()+" "+lock,params);
      };
      const dna=await createPersistentPracticeInvestorDNA({query:only(dnaSelect,"FOR SHARE")}).read(owner);
      const repository=createPracticeAccountStateRepository({query:only(stateSelect,"FOR UPDATE"),authorizeLegacyCapture:async()=>false});
      const readOms=async()=>{
        const row=oneOrNone(await client.query(omsSelect+" FOR UPDATE",[owner]));
        return row?decodePracticeOmsRow(owner,row):null;
      };
      const state=await repository.read(owner),oms=await readOms();
      check(Boolean(state)===Boolean(oms)&&(!state||!!dna),"PRACTICE_STARTER_PARTIAL_STATE");
      const result=(status,extra={})=>({ownerId:owner,productScope:"PRACTICE",status,...extra});
      async function finish(value){
        recheckPracticeRuntime(env,pool,deployed,host,(e,p)=>localOnly(e,p,owner));
        await client.query("ROLLBACK");began=false;discard=false;return value;
      }
      if(state){
        // No reset and no new funds, including when a response was lost or a second tab confirms.
        return await finish(result("READY",{created:false,stateRevision:state.stateRevision,omsRevision:oms.omsRevision}));
      }
      if(deployed)assertNewPracticeOwner(env,auth);
      if(!dna){
        check(!isConfirmation,"PRACTICE_STARTER_DNA_REQUIRED");
        return await finish(result("WELCOME_REQUIRED"));
      }
      const quotes=await readVerifiedQuotes();
      if(deployed)check(quotes?.source==="DEPLOYED_VERIFIED_MARKET"&&quotes.provider===env.PRACTICE_DEPLOYED_QUOTE_PROVIDER,
        "PRACTICE_STARTER_QUOTES_UNAVAILABLE");
      else check(quotes?.source==="LOCAL_VERIFIED_EOD","PRACTICE_STARTER_QUOTES_UNAVAILABLE");
      const plan=buildPracticeStarterPreview(owner,dna,quotes);
      if(!isConfirmation)return await finish(result("STARTER_REQUIRED",{plan}));
      check(plan.planSha256===body.planSha256,"PRACTICE_STARTER_PREVIEW_CHANGED");
      const snapshot=snapshotFromPlan(owner,plan,clock().toISOString());
      const stateSha=practiceSnapshotDigest(owner,snapshot),omsSha=practiceOmsDigest(owner,null);
      recheckPracticeRuntime(env,pool,deployed,host,(e,p)=>localOnly(e,p,owner));
      const inserted=await client.query(`INSERT INTO public.practice_account_states
        (owner_id,product_scope,state_revision,state_origin,snapshot_version,snapshot_payload,snapshot_sha256)
        VALUES ($1,'PRACTICE',1,'SERVER_INITIALIZED',1,$2::jsonb,$3)`,[owner,JSON.stringify(snapshot),stateSha]);
      check(inserted.rowCount===1,"PRACTICE_STARTER_STATE_INSERT_FAILED");
      const insertedOms=await client.query(`INSERT INTO public.practice_oms_states
        (owner_id,product_scope,oms_revision,snapshot_version,execution_raw,execution_sha256)
        VALUES ($1,'PRACTICE',1,1,NULL,$2)`,[owner,omsSha]);
      check(insertedOms.rowCount===1,"PRACTICE_STARTER_OMS_INSERT_FAILED");
      const saved=await repository.read(owner),savedOms=await readOms();
      check(saved?.stateRevision===1&&saved.source==="SERVER_INITIALIZED"&&saved.sha256===stateSha&&
        savedOms?.omsRevision===1&&savedOms.executionRaw===null&&savedOms.sha256===omsSha,
        "PRACTICE_STARTER_PERSISTENCE_UNVERIFIED");
      recheckPracticeRuntime(env,pool,deployed,host,(e,p)=>localOnly(e,p,owner));
      if(deployed)assertNewPracticeOwner(env,auth);
      committing=true;
      await client.query("COMMIT");began=false;discard=false;
      return result("READY",{created:true,stateRevision:1,omsRevision:1});
    }catch(error){
      if(began){try{await client.query("ROLLBACK");began=false;discard=committing;}catch{discard=true;}}
      if(committing)check(false,"PRACTICE_STARTER_COMMIT_UNCONFIRMED");
      throw error;
    }finally{client.release(discard?true:undefined);}
  }
  return Object.freeze({status:owner=>run(owner,null,false),confirm:(owner,body)=>run(owner,body,true)});
}

// Requires existing authenticated USER middleware before these handlers.
// The owner path is checked, never trusted to choose a different investor.
export function createPracticeStarterHandlers({starter}){
  check(typeof starter?.status==="function"&&typeof starter?.confirm==="function","PRACTICE_STARTER_DEPENDENCIES_REQUIRED");
  function handler(method){
    return async(req,res)=>{
      res.set("Cache-Control","private, no-store");res.set("Pragma","no-cache");
      const error=(status,code)=>res.status(status).json({ok:false,code});
      if(req.method!==method){res.set("Allow",method);return error(405,"PRACTICE_STARTER_METHOD_NOT_ALLOWED");}
      const owner=req.user?.id;
      if(typeof owner!=="string"||!uuid.test(owner))return error(401,ownerError);
      if(req.user?.role!=="USER"||req.params?.userId!==owner)return error(403,ownerError);
      if(Object.keys(req.query||{}).length)return error(400,"PRACTICE_STARTER_QUERY_NOT_ALLOWED");
      try{
        const value=method==="GET"?await starter.status(owner):await starter.confirm(owner,req.body);
        check(value?.ownerId===owner&&value.productScope==="PRACTICE","PRACTICE_STARTER_RESPONSE_INVALID");
        return res.status(200).json({ok:true,...value});
      }catch(err){
        const code=err?.code;
        if(code===ownerError)return error(403,code);
        if(code==="PRACTICE_STARTER_CONFIRMATION_REQUIRED")return error(400,code);
        if(["PRACTICE_LEGACY_RECOVERY_REQUIRED","PRACTICE_STARTER_PARTIAL_STATE","PRACTICE_STARTER_PREVIEW_CHANGED","PRACTICE_STARTER_DNA_REQUIRED"].includes(code))return error(409,code);
        if(code==="PRACTICE_STARTER_COMMIT_UNCONFIRMED")return error(503,code);
        return error(503,"PRACTICE_STARTER_UNAVAILABLE");
      }
    };
  }
  return Object.freeze({get:handler("GET"),post:handler("POST")});
}
