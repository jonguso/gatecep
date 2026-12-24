import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {validateStarterStatus} from "../../../mobile/src/features/investor/practiceStarterClient.js";
import {assertDeployedPracticeEnabled,assertNewPracticeOwner} from "../../src/modules/auth/deployedPracticePolicy.js";
import {createLocalPracticeDNAQuery,createPracticeDNAHandlers} from "../../src/modules/investor-dna/localPracticeDNA.http.js";
import {createPersistentPracticeInvestorDNA} from "../../src/modules/investor-dna/investorDNA.persistentPractice.candidate.js";
import {buildInvestorDNARecord,generateWealthBlueprint} from "../../src/modules/investor-dna/investorDNA.service.js";
import {createLocalPracticeStarter,createPracticeStarterHandlers} from "../../src/modules/practice-state/localPracticeStarter.candidate.js";
import {buildPracticeStarterPreview} from "../../src/modules/practice-state/practiceStarterAllocation.candidate.js";
import {projectVerifiedPracticeStarterQuotes} from "../../src/modules/practice-state/practiceStarterQuoteAdapter.js";
import {createLocalPracticeAccountStateReader} from "../../src/modules/practice-state/localPracticeAccountState.http.js";
import {createLocalPracticeStateTransaction} from "../../src/modules/practice-state/localPracticeStateTransaction.candidate.js";
import {createPracticeFundingCommand} from "../../src/modules/practice-state/practiceFundingCommand.js";
import {assertLocalFundingEnabled} from "../../src/modules/practice-state/localPracticeFunding.http.js";
import {createLocalPracticeOmsReader,createLocalPracticeOmsCommander,createPracticeOmsHandlers} from "../../src/modules/practice-state/localPracticeOms.http.js";
import {createLocalPracticeGoalsService,createPracticeGoalsHandlers} from "../../src/modules/investor-goals/localPracticeGoals.http.js";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {practiceOmsDigest} from "../../src/modules/practice-state/practiceOmsState.repository.candidate.js";
import {classifyRealRequestPath} from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";

const deployed={NODE_ENV:"production",UAT_RELEASE:"AUTHORIZED",
  PRACTICE_DEPLOYED_PERSISTENCE_ENABLED:"true",PRACTICE_DEPLOYED_STARTER_ENABLED:"true",
  PRACTICE_DEPLOYED_STARTER_NOT_BEFORE:"2020-01-01T00:00:00.000Z",
  PRACTICE_DEPLOYED_QUOTE_PROVIDER:"NSE_VERIFIED",
  RAILWAY_PROJECT_ID:"fixture-project",GATECEP_UAT_PROJECT_ID:"fixture-project",
  RAILWAY_ENVIRONMENT_ID:"fixture-env",GATECEP_UAT_ENVIRONMENT_ID:"fixture-env",
  REAL_ACCESS_ENABLED:"false",REAL_DEPLOYED_UAT_ENABLED:"false",REAL_LOCAL_UAT_ENABLED:"false",
  DATABASE_URL:"postgresql://fixture:fixture@postgres.railway.internal:5432/railway"};
const options={connectionString:deployed.DATABASE_URL};
const address="fd00::42";
test("deployed PRACTICE is independent of REAL grants, default-off and pinned to the private UAT database",()=>{
  assert.equal(assertDeployedPracticeEnabled(deployed,{options}),"postgres.railway.internal");
  for(const patch of [{PRACTICE_DEPLOYED_PERSISTENCE_ENABLED:"false"},{NODE_ENV:"development"},{UAT_RELEASE:"HOLD"},
    {GATECEP_UAT_PROJECT_ID:"wrong"},{GATECEP_UAT_ENVIRONMENT_ID:"wrong"},{REAL_LOCAL_UAT_ENABLED:"true"},{PGHOSTADDR:"127.0.0.1"}])
    assert.throws(()=>assertDeployedPracticeEnabled({...deployed,...patch},{options}),/PRACTICE_DEPLOYED_TARGET_REQUIRED/);
  assert.throws(()=>assertDeployedPracticeEnabled(deployed,{options:{connectionString:"different"}}),/TARGET_REQUIRED/);
  assert.throws(()=>assertDeployedPracticeEnabled({...deployed,DATABASE_URL:"postgresql://fixture:fixture@localhost/railway"},
    {options:{connectionString:"postgresql://fixture:fixture@localhost/railway"}}),/TARGET_REQUIRED/);
});
test("fresh-account cutoff is a separately held explicit decision, not a missing-row inference",()=>{
  const now=Date.parse("2026-12-23T00:00:00Z");
  assert.doesNotThrow(()=>assertNewPracticeOwner(deployed,{account_created_at:"2026-12-22T00:00:00Z"},now));
  for(const date of ["2019-12-31T23:59:59Z",null,"2027-01-01T00:00:00Z"])
    assert.throws(()=>assertNewPracticeOwner(deployed,{account_created_at:date},now),/LEGACY_RECOVERY_REQUIRED/);
  for(const override of [{PRACTICE_DEPLOYED_STARTER_ENABLED:"false"},{PRACTICE_DEPLOYED_STARTER_NOT_BEFORE:undefined},
    {PRACTICE_DEPLOYED_STARTER_NOT_BEFORE:"2026-02-30T00:00:00.000Z"}])
    assert.throws(()=>assertNewPracticeOwner({...deployed,...override},{account_created_at:"2026-12-22T00:00:00Z"},now),/STARTER_HELD/);
});
test("deployed starter prices use only configured verified market cache and preserve actual provider provenance",()=>{
  const cache={provider:"NSE_VERIFIED",valuationEligible:true,marketDate:"2026-12-22",count:1,data:[{symbol:"SCOM",price:32.5}]};
  const now=Date.parse("2026-12-23T00:00:00Z");
  const projection=projectVerifiedPracticeStarterQuotes(cache,deployed,now);
  assert.deepEqual(projection,{source:"DEPLOYED_VERIFIED_MARKET",provider:"NSE_VERIFIED",asOf:"2026-12-22",rows:cache.data});
  for(const patch of [{provider:"LOCAL_VERIFIED_EOD"},{valuationEligible:false},{marketDate:"2026-12-01"},
    {marketDate:"2026-12-24"},{count:2},{marketDate:"2026-02-30"}])
    assert.throws(()=>projectVerifiedPracticeStarterQuotes({...cache,...patch},deployed,now),/QUOTES_UNAVAILABLE/);
  assert.throws(()=>projectVerifiedPracticeStarterQuotes(cache,{...deployed,PRACTICE_DEPLOYED_QUOTE_PROVIDER:undefined},now),/QUOTES_UNAVAILABLE/);
});

const verifiedEodProvider="LOCAL_VERIFIED_EOD";
const verifiedEodUpstream="APIFY_NSE_KENYA_MARKET_DATA";
const verifiedEodEnv={...deployed,PRACTICE_DEPLOYED_QUOTE_PROVIDER:verifiedEodProvider};
const verifiedEodNow=Date.parse("2026-12-23T23:00:00Z");
const verifiedEodCache=()=>({provider:verifiedEodProvider,upstreamSource:verifiedEodUpstream,
  valuationEligible:true,marketDate:"2026-12-23",count:7,
  data:[["SCOM",32.5],["KEGN",10],["EQTY",93.5],["EABL",273.5],["COOP",36.3],
    ["GLD",4405],["SMWF",914]].map(([symbol,price])=>({symbol,price}))});

test("deployed starter accepts exactly configured verified EOD cache with approved upstream and preserves actual provenance",()=>{
  const cache=verifiedEodCache(),before=structuredClone(cache);
  const projection=projectVerifiedPracticeStarterQuotes(cache,verifiedEodEnv,verifiedEodNow);
  assert.deepEqual(projection,{source:"DEPLOYED_VERIFIED_MARKET",provider:verifiedEodProvider,
    asOf:cache.marketDate,rows:cache.data});
  assert.notEqual(projection.rows,cache.data);
  assert.deepEqual(cache,before);
});
test("verified EOD exception refuses missing, foreign, modified or unverified upstream provenance",()=>{
  for(const upstreamSource of [undefined,null,"","APIFY","APIFY_NSE_KENYA_MARKET_DATA_TEST",
    "apify_nse_kenya_market_data","APIFY_NSE_KENYA_MARKET_DATA ","MOCK","MYSTOCKS_MANUAL_EXPORT",{}]){
    assert.throws(()=>projectVerifiedPracticeStarterQuotes({...verifiedEodCache(),upstreamSource},
      verifiedEodEnv,verifiedEodNow),/QUOTES_UNAVAILABLE/);
  }
});
test("verified EOD exception does not bypass deployment identity, explicit provider selection or forbidden provider names",()=>{
  for(const provider of [undefined,"","NSE_VERIFIED","LOCAL_OTHER","LOCAL_VERIFIED_EOD_TEST",
    "LOCAL_VERIFIED_EOD_EXTRA","UNKNOWN","MOCK_MARKET","DEMO_MARKET","TEST_MARKET","SYNTHETIC_MARKET"]){
    assert.throws(()=>projectVerifiedPracticeStarterQuotes(verifiedEodCache(),
      {...verifiedEodEnv,PRACTICE_DEPLOYED_QUOTE_PROVIDER:provider},verifiedEodNow),/QUOTES_UNAVAILABLE/);
    if(provider!=="NSE_VERIFIED"){
      assert.throws(()=>projectVerifiedPracticeStarterQuotes({...verifiedEodCache(),provider},
        {...verifiedEodEnv,PRACTICE_DEPLOYED_QUOTE_PROVIDER:provider},verifiedEodNow),/QUOTES_UNAVAILABLE/);
    }
  }
  for(const patch of [{NODE_ENV:"development"},{UAT_RELEASE:"HOLD"},{REAL_LOCAL_UAT_ENABLED:"true"},
    {GATECEP_UAT_PROJECT_ID:"wrong"},{GATECEP_UAT_ENVIRONMENT_ID:"wrong"}]){
    assert.throws(()=>projectVerifiedPracticeStarterQuotes(verifiedEodCache(),
      {...verifiedEodEnv,...patch},verifiedEodNow),/PRACTICE_DEPLOYED_TARGET_REQUIRED/);
  }
});
test("verified EOD exception retains eligibility, date freshness, bounded data and count checks",()=>{
  for(const patch of [{valuationEligible:false},{valuationEligible:"true"},{marketDate:undefined},
    {marketDate:"2026-02-30"},{marketDate:"2026-12-24"},{marketDate:"2026-12-16"},
    {count:6},{count:"7"},{data:[]},{data:null},{count:5001,data:Array(5001).fill({symbol:"SCOM",price:1})}]){
    assert.throws(()=>projectVerifiedPracticeStarterQuotes({...verifiedEodCache(),...patch},
      verifiedEodEnv,verifiedEodNow),/QUOTES_UNAVAILABLE/);
  }
  const midnight=Date.parse("2026-12-23T00:00:00Z");
  const boundary={...verifiedEodCache(),marketDate:"2026-12-16"};
  assert.equal(projectVerifiedPracticeStarterQuotes(boundary,verifiedEodEnv,midnight).asOf,"2026-12-16");
  assert.throws(()=>projectVerifiedPracticeStarterQuotes(boundary,verifiedEodEnv,midnight+1),/QUOTES_UNAVAILABLE/);
});
test("local verified EOD behavior remains backward compatible and distinct from deployed authority",()=>{
  const cache=verifiedEodCache();
  delete cache.upstreamSource;
  const local={...verifiedEodEnv,PRACTICE_DEPLOYED_PERSISTENCE_ENABLED:"false"};
  assert.deepEqual(projectVerifiedPracticeStarterQuotes(cache,local,verifiedEodNow),
    {source:"LOCAL_VERIFIED_EOD",asOf:cache.marketDate,rows:cache.data});
  assert.throws(()=>projectVerifiedPracticeStarterQuotes(cache,verifiedEodEnv,verifiedEodNow),/QUOTES_UNAVAILABLE/);
});
test("approved EOD projection feeds unchanged starter allocation with KES 10000 conserved",()=>{
  const owner="11111111-1111-4111-8111-111111111111";
  const dna=buildInvestorDNARecord({goal:"WEALTH_GROWTH",timeHorizon:"10_PLUS_YEARS",
    marketDrop:"BUY_MORE",contribution:"MONTHLY",experience:"ADVANCED",amount:25000});
  const record={dna:{...dna,id:"DNA-"+owner,userId:owner,productScope:"PRACTICE",updatedAt:"2026-12-23T00:00:00Z"},
    wealthBlueprint:generateWealthBlueprint(dna)};
  const cache=verifiedEodCache(),quote=projectVerifiedPracticeStarterQuotes(cache,verifiedEodEnv,verifiedEodNow);
  const plan=buildPracticeStarterPreview(owner,record,quote);
  assert.equal(plan.quoteSource,"DEPLOYED_VERIFIED_MARKET");
  assert.equal(plan.quoteProvider,verifiedEodProvider);
  assert.equal(plan.startingAmount,10000);
  assert(plan.holdings.length>0);
  assert.equal(Math.round((plan.availableCash+plan.investedAmount)*100),1000000);
  const dup={...cache,count:8,data:[...cache.data,cache.data[0]]};
  assert.throws(()=>buildPracticeStarterPreview(owner,record,
    projectVerifiedPracticeStarterQuotes(dup,verifiedEodEnv,verifiedEodNow)),/DUPLICATE_QUOTE/);
});

{
const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const time="2026-12-23T00:00:00.000Z";
const answers={goal:"WEALTH_GROWTH",timeHorizon:"10_PLUS_YEARS",marketDrop:"BUY_MORE",contribution:"MONTHLY",experience:"ADVANCED",amount:25000};
const dna=buildInvestorDNARecord(answers);
const record={dna:{...dna,id:"DNA-"+owner,userId:owner,productScope:"PRACTICE",updatedAt:time},wealthBlueprint:generateWealthBlueprint(dna)};
const quotes={source:"DEPLOYED_VERIFIED_MARKET",provider:"NSE_VERIFIED",asOf:"2026-12-21",rows:[
  ["SCOM",32.5],["KEGN",10],["EQTY",93.5],["EABL",273.5],["COOP",36.3],["GLD",4405],["SMWF",914]
].map(([symbol,price])=>({symbol,price}))};
const clone=structuredClone;
const env={...deployed};
function fixture({hasDna=true}={}){
  const db={dna:hasDna?{owner_id:owner,product_scope:"PRACTICE",dna_payload:dna,created_at:time,updated_at:time}:null,
    state:null,oms:null};
  const f={db,calls:[],connects:0,quoteReads:0,commits:0,rollbacks:0,env:{...env},quotes:clone(quotes),
    auth:{owner_id:owner,username:"new-investor",role:"USER",status:"ACTIVE",email_verified:false,phone_verified:false,account_created_at:time},
    identity:{database_name:"railway",server_address:address,server_port:5432,read_only:"off"}};
  let tail=Promise.resolve();
  const pool={options:{...options},async connect(){
    f.connects++;let pending,unlock,readOnly;
    const releaseLock=()=>{if(unlock){unlock();unlock=null;}};
    return {async query(sql,params){
      const s=sql.trim().replace(/\s+/g," ");f.calls.push(s);
      if(s.startsWith("BEGIN")){readOnly=s.includes("READ ONLY");return {};}
      if(s.startsWith("SET LOCAL"))return {};
      if(s.startsWith("SELECT current_database"))return {rows:[{...f.identity,read_only:readOnly?"on":"off"}]};
      if(s.includes("FROM public.auth_users")){
        assert.deepEqual(params,[owner]);
        const before=tail;tail=new Promise(r=>{unlock=r;});await before;pending=clone(db);
        return {rows:[f.auth]};
      }
      if(s==="ROLLBACK"){f.rollbacks++;releaseLock();return {};}
      if(s==="COMMIT"){
        Object.assign(db,pending);f.commits++;releaseLock();
        if(f.loseCommit)throw Error("transport");
        return {};
      }
      assert.equal(params[0],owner);
      assert.match(s,/'PRACTICE'/);
      assert.doesNotMatch(s,/\bDELETE\b|\bUPDATE\s+public\./);
      if(s.startsWith("SELECT")&&s.includes("FROM public.investor_dna_profiles")){
        return {rows:pending.dna?[pending.dna]:[]};
      }
      if(s.startsWith("SELECT EXISTS("))return {rows:[{has_state:!!pending.state,has_oms:!!pending.oms}]};
      if(s.startsWith("INSERT INTO public.investor_dna_profiles")){
        assert.equal(pending.dna,null);
        pending.dna={owner_id:owner,product_scope:"PRACTICE",dna_payload:JSON.parse(params[1]),created_at:time,updated_at:time};
        return {rows:[pending.dna]};
      }
      if(s.includes("FROM public.practice_account_states"))return {rows:pending.state?[pending.state]:[]};
      if(s.includes("FROM public.practice_oms_states"))return {rows:pending.oms?[pending.oms]:[]};
      if(s.startsWith("INSERT INTO public.practice_account_states")){
        assert.equal(pending.state,null);pending.state={owner_id:owner,product_scope:"PRACTICE",state_revision:"1",
          state_origin:"SERVER_INITIALIZED",snapshot_version:1,snapshot_payload:JSON.parse(params[1]),snapshot_sha256:params[2]};
        return {rowCount:1};
      }
      if(s.startsWith("INSERT INTO public.practice_oms_states")){
        if(f.failOms)throw Error("simulated OMS failure");
        assert.equal(pending.oms,null);pending.oms={owner_id:owner,product_scope:"PRACTICE",oms_revision:"1",
          snapshot_version:1,execution_raw:null,execution_sha256:params[1]};
        return {rowCount:1};
      }
      throw Error("Unexpected SQL "+s);
    },release(){releaseLock();}};
  }};
  f.pool=pool;
  f.dnaService=createPersistentPracticeInvestorDNA({query:createLocalPracticeDNAQuery({pool,env:f.env,lookup:async()=>f.addresses||[{address}]})});
  f.starter=createLocalPracticeStarter({pool,env:f.env,lookup:async()=>f.addresses||[{address}],
    clock:()=>new Date(time),readVerifiedQuotes:async()=>{f.quoteReads++;return f.quotes;}});
  return f;
}
const confirmation=plan=>({confirmed:true,planSha256:plan.planSha256});
async function preview(f){const value=await f.starter.status(owner);assert.equal(value.status,"STARTER_REQUIRED");return value.plan;}

test("new active investor with unverified contacts creates DNA, confirms KES 10000 starter once and restores",async()=>{
  const f=fixture({hasDna:false});
  assert.equal((await f.starter.status(owner)).status,"WELCOME_REQUIRED");
  assert.equal(await f.dnaService.read(owner),null);
  const saved=await f.dnaService.createIfAbsent(owner,answers);assert.equal(saved.created,true);
  const plan=await preview(f);
  assert.equal(plan.quoteSource,"DEPLOYED_VERIFIED_MARKET");assert.equal(plan.quoteProvider,"NSE_VERIFIED");
  assert.equal(plan.startingAmount,10000);
  assert.equal(Math.round((plan.availableCash+plan.investedAmount)*100),1000000);
  const outcomes=await Promise.all([f.starter.confirm(owner,confirmation(plan)),f.starter.confirm(owner,confirmation(plan))]);
  assert.deepEqual(outcomes.map(x=>x.created).sort(),[false,true]);
  assert.equal(f.commits,2);assert.equal((await f.starter.status(owner)).status,"READY");
  assert.equal(f.db.state.state_origin,"SERVER_INITIALIZED");assert.equal(f.db.oms.execution_raw,null);
  const before=structuredClone(f.db);
  f.auth.account_created_at="2019-12-31T00:00:00Z"; f.env.PRACTICE_DEPLOYED_STARTER_ENABLED="false";
  assert.equal((await f.starter.status(owner)).status,"READY");
  assert.equal((await f.dnaService.createIfAbsent(owner,answers)).created,false);
  assert.deepEqual(f.db,before);assert.equal(f.commits,2);
});
test("approved EOD starter confirms one persistent virtual opening balance and restores without a second credit",async()=>{
  const f=fixture({hasDna:false});
  f.env.PRACTICE_DEPLOYED_QUOTE_PROVIDER=verifiedEodProvider;
  f.quotes=projectVerifiedPracticeStarterQuotes(verifiedEodCache(),f.env,verifiedEodNow);
  assert.equal((await f.starter.status(owner)).status,"WELCOME_REQUIRED");
  assert.equal((await f.dnaService.createIfAbsent(owner,answers)).created,true);
  const plan=await preview(f);
  assert.equal(plan.quoteSource,"DEPLOYED_VERIFIED_MARKET");
  assert.equal(plan.quoteProvider,verifiedEodProvider);
  assert.equal(plan.startingAmount,10000);
  assert.equal((await f.starter.confirm(owner,confirmation(plan))).created,true);
  const saved=structuredClone(f.db);
  assert.equal((await f.starter.confirm(owner,confirmation(plan))).created,false);
  assert.equal((await f.starter.status(owner)).status,"READY");
  assert.deepEqual(f.db,saved);
  assert.equal(f.commits,2);
  assert.equal(f.db.state.state_origin,"SERVER_INITIALIZED");
  assert.equal(f.db.oms.execution_raw,null);
});
// Exercise the real HTTP response contract, not a hand-built frontend preview.
// The existing fake pool is confined to this regression; no database is contacted.
async function starterHttpResponse(f,method="GET",body){
  const handlers=createPracticeStarterHandlers({starter:f.starter});
  let statusCode,payload;
  const res={set(){return this;},status(v){statusCode=v;return this;},
    json(v){payload=JSON.parse(JSON.stringify(v));return this;}};
  await handlers[method==="GET"?"get":"post"]({method,user:{id:owner,role:"USER"},
    params:{userId:owner},query:{},body},res);
  assert.equal(statusCode,200);
  return payload;
}
function verifiedEodFixture(options){
  const f=fixture(options);
  f.env.PRACTICE_DEPLOYED_QUOTE_PROVIDER=verifiedEodProvider;
  f.quotes=projectVerifiedPracticeStarterQuotes(verifiedEodCache(),f.env,verifiedEodNow);
  return f;
}
test("approved EOD HTTP preview validates in deployed frontend and confirms exactly one server-owned starter",async()=>{
  const f=verifiedEodFixture({hasDna:false});
  const welcome=await starterHttpResponse(f);
  assert.equal(validateStarterStatus(welcome,owner,{deployed:true}).status,"WELCOME_REQUIRED");
  assert.equal((await f.dnaService.createIfAbsent(owner,answers)).created,true);
  const response=await starterHttpResponse(f);
  assert.equal(response.status,"STARTER_REQUIRED");
  assert.equal(response.plan.quoteSource,"DEPLOYED_VERIFIED_MARKET");
  assert.equal(response.plan.quoteProvider,verifiedEodProvider);
  assert.equal(validateStarterStatus(response,owner,{deployed:true}),response);
  assert.equal(response.plan.startingAmount,10000);
  assert.equal(Math.round((response.plan.availableCash+response.plan.investedAmount)*100),1000000);
  const body=confirmation(response.plan);
  const ready=validateStarterStatus(await starterHttpResponse(f,"POST",body),owner,{deployed:true});
  assert.equal(ready.status,"READY");assert.equal(ready.created,true);
  const saved=structuredClone(f.db);
  const retry=validateStarterStatus(await starterHttpResponse(f,"POST",body),owner,{deployed:true});
  assert.equal(retry.status,"READY");assert.equal(retry.created,false);
  assert.equal(validateStarterStatus(await starterHttpResponse(f),owner,{deployed:true}).status,"READY");
  assert.deepEqual(f.db,saved);assert.equal(f.commits,2);
});
test("frontend compatibility exception rejects every other test/local provider and the local source in deployed mode",async()=>{
  const f=verifiedEodFixture(),response=await starterHttpResponse(f);
  for(const quoteProvider of [undefined,null,"","local_verified_eod","LOCAL_OTHER","LOCAL_VERIFIED_EOD_TEST",
    "LOCAL_VERIFIED_EOD_EXTRA","LOCAL_VERIFIED_EOD ","MOCK_MARKET","DEMO_MARKET","TEST_MARKET",
    "UNKNOWN","SYNTHETIC_MARKET","NSE VERIFIED"]){
    assert.throws(()=>validateStarterStatus({...response,plan:{...response.plan,quoteProvider}},owner,{deployed:true}),/PRACTICE_STARTER_PREVIEW_INVALID/);
  }
  assert.throws(()=>validateStarterStatus({...response,plan:{...response.plan,quoteSource:"LOCAL_VERIFIED_EOD"}},owner,{deployed:true}),/PREVIEW_INVALID/);
  assert.throws(()=>validateStarterStatus(response,owner),/PREVIEW_INVALID/);
  assert.equal(f.commits,0);assert.equal(f.db.state,null);assert.equal(f.db.oms,null);
});
test("existing approved deployed and local provider contracts remain distinct",async()=>{
  const f=fixture();
  f.quotes=projectVerifiedPracticeStarterQuotes({...verifiedEodCache(),provider:"NSE_VERIFIED"},f.env,verifiedEodNow);
  const response=await starterHttpResponse(f);
  assert.equal(response.plan.quoteProvider,"NSE_VERIFIED");
  assert.equal(validateStarterStatus(response,owner,{deployed:true}),response);
  const localEnv={...verifiedEodEnv,PRACTICE_DEPLOYED_PERSISTENCE_ENABLED:"false"};
  const localPlan=buildPracticeStarterPreview(owner,record,projectVerifiedPracticeStarterQuotes(verifiedEodCache(),localEnv,verifiedEodNow));
  const localResponse={...response,plan:localPlan};
  assert.equal(localPlan.quoteSource,"LOCAL_VERIFIED_EOD");
  assert.equal(validateStarterStatus(localResponse,owner),localResponse);
  assert.throws(()=>validateStarterStatus(localResponse,owner,{deployed:true}),/PREVIEW_INVALID/);
});
test("approved EOD response retains frontend identity, scope, digest, date, capital and holdings checks",async()=>{
  const f=verifiedEodFixture(),response=await starterHttpResponse(f),p=response.plan;
  for(const patch of [{ownerId:other},{productScope:"REAL"},{brokerId:"REAL"},{dnaId:"DNA-"+other},
    {planVersion:2},{planSha256:"not-a-digest"},{quoteAsOf:"2026-02-30"},{startingAmount:20000},
    {availableCash:p.availableCash+1},{holdings:[]},{holdings:[...p.holdings,p.holdings[0]]},
    {holdings:p.holdings.map(h=>({...h,isPractice:false}))}]){
    assert.throws(()=>validateStarterStatus({...response,plan:{...p,...patch}},owner,{deployed:true}),/PRACTICE_STARTER_PREVIEW_INVALID/);
  }
  assert.throws(()=>validateStarterStatus({...response,ownerId:other},owner,{deployed:true}),/PRACTICE_STARTER_RESPONSE_INVALID/);
  assert.equal(f.commits,0);
});

test("older missing investor, ADMIN, partial state and held starter never create DNA or portfolio",async()=>{
  const f=fixture({hasDna:false});f.auth.account_created_at="2019-12-31T00:00:00Z";
  await assert.rejects(f.starter.status(owner),/LEGACY_RECOVERY_REQUIRED/);
  await assert.rejects(f.dnaService.read(owner),/LEGACY_RECOVERY_REQUIRED/);
  await assert.rejects(f.dnaService.createIfAbsent(owner,answers),/LEGACY_RECOVERY_REQUIRED/);
  assert.equal(f.db.dna,null);assert.equal(f.db.state,null);assert.equal(f.quoteReads,0);assert.equal(f.commits,0);
  const admin=fixture({hasDna:false});admin.auth.role="ADMIN";
  await assert.rejects(admin.dnaService.createIfAbsent(owner,answers),/ACTIVE_OWNER_REQUIRED/);
  await assert.rejects(admin.starter.status(owner),/OWNER_REQUIRED/);
  const partial=fixture({hasDna:false});partial.db.oms={};await assert.rejects(partial.dnaService.createIfAbsent(owner,answers),/PARTIAL_STATE/);
  const held=fixture({hasDna:false});held.env.PRACTICE_DEPLOYED_STARTER_ENABLED="false";
  await assert.rejects(held.dnaService.createIfAbsent(owner,answers),/STARTER_HELD/);
});
test("deployed starter rejects public endpoint, wrong connected DB, changed quote and lost response without duplicate capital",async()=>{
  const wrong=fixture();wrong.identity.database_name="wrong";await assert.rejects(wrong.starter.status(owner),/TARGET_REQUIRED/);
  const publicDns=fixture();publicDns.addresses=[{address:"192.0.2.1"}];
  await assert.rejects(publicDns.starter.status(owner),/TARGET_REQUIRED/);assert.equal(publicDns.connects,0);
  const f=fixture(),p=await preview(f);f.quotes.rows[0].price=33;
  await assert.rejects(f.starter.confirm(owner,confirmation(p)),/PREVIEW_CHANGED/);assert.equal(f.commits,0);
  const p2=await preview(f);f.loseCommit=true;
  await assert.rejects(f.starter.confirm(owner,confirmation(p2)),/COMMIT_UNCONFIRMED/);f.loseCommit=false;
  assert.equal((await f.starter.confirm(owner,confirmation(p2))).created,false);assert.equal(f.commits,1);
});
}
{
const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const enabled={...deployed};
const clock=()=>new Date("2026-12-21T23:00:00Z"),lookup=async()=>[{address}];
function snapshot(cash=1000){return {practicePortfolio:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",ownerId:owner,productScope:"PRACTICE",
  availableCash:cash,holdings:[{symbol:"EQT",quantity:5,averagePrice:100,marketPrice:100},{symbol:"OLD-UAT",quantity:2,averagePrice:20}],
  practiceRevision:15,practiceOperations:{},practiceSettlements:{}}),
  practiceSimulatedTrades:"[]",practiceFundingEvents:"[]",practiceExecutionHistory:"[]",
  practicePendingFundingIntent:null,practiceCorporateActionProjections:null};}
const create={type:"CREATE",requestId:"review-uat",forceNew:false,basket:{id:"B-1",executionMode:"PRACTICE",brokerId:"GDB",
  items:[{id:"B1",symbol:"EQT",side:"BUY",quantity:2,price:100},{id:"B2",symbol:"OLD-UAT",side:"SELL",quantity:1,price:20}]}};
const id="EXEC-review-uat",orderIds=["EO-review-uat-0","EO-review-uat-1"];
const batch=(type,ids=orderIds)=>({type,executionId:id,orderIds:ids});
const request=(bundle,command)=>({expectedRevision:bundle.state.stateRevision,expectedSha256:bundle.state.sha256,
  expectedOmsRevision:bundle.oms.omsRevision,expectedOmsSha256:bundle.oms.sha256,command});
function fixture({cash=1000,env={...enabled},host="::1",resolve=lookup,missing=false,badIdentity=false,inactive=false,rollbackFailure=false}={}){
  const initial=snapshot(cash),log=[];
  let state={owner_id:owner,product_scope:"PRACTICE",state_revision:"3",state_origin:"LOCAL_UAT_LEGACY_BASELINE",snapshot_version:1,
    snapshot_payload:initial,snapshot_sha256:practiceSnapshotDigest(owner,initial)};
  let oms=missing?null:{owner_id:owner,product_scope:"PRACTICE",oms_revision:"1",snapshot_version:1,execution_raw:"",execution_sha256:practiceOmsDigest(owner,"")};
  const pool={options:{...options},connect:async()=>{
    log.push("CONNECT");
    let readOnly,proposedState=state,proposedOms=oms;
    const rows=(...values)=>({rows:values});
    return {release(discard){log.push(discard?"DESTROY":"RELEASE");},query:async(sql,args)=>{
      const q=sql.trim().replace(/\s+/g," ");log.push(q);
      if(q.startsWith("BEGIN")){readOnly=q.includes("READ ONLY");return rows();}
      if(q.startsWith("SET LOCAL"))return rows();
      if(q==="ROLLBACK"){if(rollbackFailure)throw Error("PRIVATE_DATABASE_DETAIL");return rows();}
      if(q==="COMMIT"){assert.equal(readOnly,false);state=proposedState;oms=proposedOms;return rows();}
      if(q.includes("current_database()"))return rows({database_name:badIdentity?"other":"railway",server_address:address,server_port:5432,read_only:readOnly?"on":"off"});
      if(q.includes("FROM public.auth_users"))return rows({owner_id:owner,role:"USER",status:inactive?"DISABLED":"ACTIVE"});
      if(q.includes("FROM public.investor_dna_profiles"))return rows({owner_id:owner,product_scope:"PRACTICE",payload_type:"object"});
      if(q.startsWith("SELECT")&&q.includes("FROM public.practice_account_states"))return rows(proposedState);
      if(q.startsWith("SELECT")&&q.includes("FROM public.practice_oms_states"))return proposedOms?rows(proposedOms):rows();
      if(q.startsWith("UPDATE public.practice_account_states")){
        assert.equal(readOnly,false);assert.deepEqual(args.slice(0,3),[owner,Number(proposedState.state_revision),proposedState.snapshot_sha256]);
        proposedState={...proposedState,state_revision:String(Number(proposedState.state_revision)+1),snapshot_payload:JSON.parse(args[3]),snapshot_sha256:args[4]};
        return rows(proposedState);
      }
      if(q.startsWith("UPDATE public.practice_oms_states")){
        assert.equal(readOnly,false);assert.deepEqual(args.slice(0,3),[owner,Number(proposedOms.oms_revision),proposedOms.execution_sha256]);
        proposedOms={...proposedOms,oms_revision:String(Number(proposedOms.oms_revision)+1),execution_raw:args[3],execution_sha256:args[4]};
        return rows(proposedOms);
      }
      throw Error("UNEXPECTED_QUERY "+q);
    }};
  }};
  const read=createLocalPracticeOmsReader({pool,env,lookup:resolve});
  const mutate=createLocalPracticeOmsCommander({pool,env,lookup:resolve,clock});
  const handlers=createPracticeOmsHandlers({read,mutate,env});
  return {log,read,mutate,handlers,initial,pool,env,get state(){return state;},get oms(){return oms;}};
}
async function http(handler,{method="GET",user={id:owner,role:"USER"},userId=owner,query={},body}={}){
  const response={headers:{},set(k,v){this.headers[k]=v;return this;},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};
  await handler({method,user,params:{userId},query,body},response);return response;
}
async function get(f){const r=await http(f.handlers.getPracticeOms);assert.equal(r.code,200);return r.body;}
async function post(f,b,c){return http(f.handlers.postPracticeOmsCommand,{method:"POST",body:request(b,c)});}
async function successful(f,b,c){const r=await post(f,b,c);assert.equal(r.code,200,JSON.stringify(r.body));return r.body;}

test("deployed state read and funding use existing revisioned ledger and preserve OMS; no REAL grant",async()=>{
  const f=fixture(),read=createLocalPracticeAccountStateReader({pool:f.pool,env:f.env,lookup});
  const mutate=createLocalPracticeStateTransaction({pool:f.pool,env:f.env,lookup});
  const fund=createPracticeFundingCommand({mutate,read,assertEnabled:()=>assertLocalFundingEnabled(f.env),clock});
  const initial=await read(owner);assert.equal(initial.sha256,f.state.snapshot_sha256);
  const prior=structuredClone(f.oms),cmd={operationId:"deployed-deposit",type:"PRACTICE_DEPOSIT",amount:25.25,
    expectedRevision:initial.stateRevision,expectedSha256:initial.sha256};
  const first=await fund(owner,cmd);assert.equal(JSON.parse(first.state.snapshot.practicePortfolio).availableCash,1025.25);
  assert.equal(first.result.event.affectsRealCash,false);assert.deepEqual(f.oms,prior);
  assert.equal((await fund(owner,cmd)).changed,false);
  assert.equal((await read(owner)).sha256,first.state.sha256);
  assert.ok(f.log.some(x=>x.startsWith("UPDATE public.practice_account_states")));
  assert.ok(!f.log.some(x=>/^(INSERT|UPDATE|DELETE)/.test(x)&&!x.includes("public.practice_account_states")));
});
test("deployed selective preparation checks funds, requires confirmation and settles only chosen order",async()=>{
  const under=fixture({cash:5});let low=await get(under);low=await successful(under,low,create);
  const rejected=await post(under,low,batch("PREPARE",[orderIds[0]]));
  assert.equal(rejected.body.code,"INSUFFICIENT_PRACTICE_CASH");
  const f=fixture();let b=await get(f);b=await successful(f,b,create);const before=b.state;
  b=await successful(f,b,batch("PREPARE",[orderIds[0]]));assert.deepEqual(b.state,before);
  assert.equal((await post(f,b,batch("ROUTE",[orderIds[0]]))).code,409);
  b=await successful(f,b,batch("CONFIRM_PREPARED",[orderIds[0]]));
  b=await successful(f,b,batch("ROUTE",[orderIds[0]]));b=await successful(f,b,batch("FILL",[orderIds[0]]));
  assert.deepEqual(JSON.parse(b.oms.executionRaw).orders.map(x=>x.status),["FILLED","REVIEW"]);
  assert.equal(JSON.parse(b.state.snapshot.practiceSimulatedTrades).length,1);
  assert.equal((await successful(f,b,batch("FILL",[orderIds[0]]))).changed,false);
});
test("deployed state and OMS require exact owner, active account, private DNS and actual database",async()=>{
  const f=fixture();assert.equal((await http(f.handlers.getPracticeOms,{userId:other})).code,403);assert.equal(f.log.length,0);
  const bad=fixture({badIdentity:true});assert.equal((await http(bad.handlers.getPracticeOms)).code,503);
  assert.ok(!bad.log.some(q=>q.includes("FROM public.practice_account_states")));
  const disabled=fixture({inactive:true});assert.equal((await http(disabled.handlers.getPracticeOms)).code,403);
  const held=fixture({env:{...deployed,PRACTICE_DEPLOYED_PERSISTENCE_ENABLED:"false"}});
  assert.equal((await http(held.handlers.getPracticeOms)).code,503);assert.equal(held.log.length,0);
  const publicDns=fixture({resolve:async()=>[{address:"192.0.2.1"}]});
  assert.equal((await http(publicDns.handlers.getPracticeOms)).code,503);assert.equal(publicDns.log.length,0);
});
}
{
const owner="11111111-1111-4111-8111-111111111111", other="22222222-2222-4222-8222-222222222222";
const env={...deployed};
const command={id:"GOAL_GROWTH",name:"Growth",targetAmount:1250000,targetDate:"2027-03-31",expectedRevision:0};
const now="2026-12-21T12:00:00.000Z";
const lookup=async()=>[{address: "fd00::42"}];
function db({authStatus="ACTIVE",dna=true,dbName="railway",commitFails=false,rollbackFails=false,address="fd00::42"}={}){
  const calls=[],rows=new Map();let readOnly="on",pending,connections=0,released;
  const row=(id,name,amount,date,revision)=>({user_id:owner,product_scope:"PRACTICE",goal_key:id,goal_name:name,
    target_amount:Number(amount).toFixed(4),target_date:date,goal_revision:revision,updated_at:now});
  const client={
    async query(sql,args){
      const q=sql.trim().replace(/\s+/g," ");calls.push({sql:q,args});
      if(q.startsWith("BEGIN")) {readOnly=q.includes("READ WRITE")?"off":"on";pending=new Map(rows);return {rows:[]};}
      if(q.startsWith("SET LOCAL"))return {rows:[]};
      if(q.startsWith("SELECT current_database"))return {rows:[{database_name:dbName,server_address:address,server_port:5432,read_only:readOnly}]};
      if(q.includes("FROM public.auth_users"))return {rows:[{owner_id:owner,role:"USER",status:authStatus}]};
      if(q.includes("FROM public.investor_dna_profiles"))return {rows:dna?[{owner_id:owner,product_scope:"PRACTICE",payload_type:"object"}]:[]};
      if(q.startsWith("SELECT")&&q.includes("FROM public.user_goals")){
        assert.deepEqual(args,[owner]);return {rows:[...pending.values()]};
      }
      if(q.startsWith("INSERT INTO public.user_goals")){
        assert.equal(readOnly,"off");assert.equal(args[1],owner);
        const [, ,id,name,amount,date]=args;
        if(pending.has(id))return {rows:[]};
        const r=row(id,name,amount,date,1);pending.set(id,r);return {rows:[r]};
      }
      if(q.startsWith("UPDATE public.user_goals")){
        assert.equal(readOnly,"off");assert.equal(args[0],owner);
        const [,id,name,amount,date,revision]=args;
        if(pending.get(id)?.goal_revision!==revision)return {rows:[]};
        const r=row(id,name,amount,date,revision+1);pending.set(id,r);return {rows:[r]};
      }
      if(q==="COMMIT"){
        if(commitFails)throw Error("private socket failure");
        rows.clear();for(const [k,v] of pending)rows.set(k,v);return {rows:[]};
      }
      if(q==="ROLLBACK"){
        if(rollbackFails)throw Error("private rollback failure");
        pending=null;return {rows:[]};
      }
      throw Error("unexpected query "+q);
    },
    release(value){released=value;}
  };
  const pool={options:{...options},async connect(){connections++;return client;}};
  return {pool,calls,rows,connections:()=>connections,released:()=>released};
}
function req(method,extras={}){
  return {method,user:{id:owner,role:"USER"},params:{userId:owner},query:{},
    ...(method==="POST"?{body:command}:{}),...extras};
}
async function invoke(handler,request){
  const out={headers:{}},res={set(k,v){out.headers[k]=v;return this;},status(n){out.status=n;return this;},
    json(x){out.body=x;return this;}};
  await handler(request,res);return out;
}

test("deployed goals use authenticated PRACTICE scope and revision conflict preserves latest saved goal",async()=>{
  const f=db(),service=createLocalPracticeGoalsService({pool:f.pool,env,lookup});
  const handlers=createPracticeGoalsHandlers({service,env});
  assert.deepEqual((await invoke(handlers.getPracticeGoals,req("GET"))).body.goals,[]);
  const save=await invoke(handlers.postPracticeGoal,req("POST"));
  assert.equal(save.status,200);assert.equal(save.body.productScope,"PRACTICE");assert.equal(save.body.goal.revision,1);
  assert.equal((await invoke(handlers.postPracticeGoal,req("POST"))).status,409);
  assert.equal((await invoke(handlers.getPracticeGoals,req("GET"))).body.goals[0].targetAmount,command.targetAmount);
  assert.ok(f.calls.filter(x=>x.sql.includes("public.user_goals")).every(x=>x.sql.includes("'PRACTICE'")||x.args.includes("PRACTICE")));
});
}
test("deployed Practice routes remain behind authenticated USER router, no generic replacement or REAL route bypass",()=>{
  const route=readFileSync(new URL("../../src/modules/investor-dna/investorDNA.routes.js",import.meta.url),"utf8");
  assert.ok(route.indexOf('router.use(authRequired, requireRole("USER"))')<route.indexOf('router.get("/:userId/practice-state/starter"'));
  assert.match(route,/PRACTICE_DEPLOYED_PERSISTENCE_ENABLED === "true"/);
  assert.doesNotMatch(route,/router\.(?:post|put|patch|delete)\("\/:userId\/practice-state"/);
  assert.equal(classifyRealRequestPath("/investor-dna/11111111-1111-4111-8111-111111111111/practice-state/starter"),"OTHER");
  assert.equal(classifyRealRequestPath("/user-portfolio"),"REAL");
});
