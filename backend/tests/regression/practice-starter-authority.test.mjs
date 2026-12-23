import assert from "node:assert/strict";
import {test} from "node:test";
import {buildInvestorDNARecord,generateWealthBlueprint} from "../../src/modules/investor-dna/investorDNA.service.js";
import {buildPracticeStarterPreview} from "../../src/modules/practice-state/practiceStarterAllocation.candidate.js";
import {createLocalPracticeStarter,createPracticeStarterHandlers} from "../../src/modules/practice-state/localPracticeStarter.candidate.js";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {practiceOmsDigest} from "../../src/modules/practice-state/practiceOmsState.repository.candidate.js";

const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const time="2026-12-23T00:00:00.000Z";
const answers={goal:"WEALTH_GROWTH",timeHorizon:"10_PLUS_YEARS",marketDrop:"BUY_MORE",contribution:"MONTHLY",experience:"ADVANCED",amount:25000};
const dna=buildInvestorDNARecord(answers);
const record={dna:{...dna,id:"DNA-"+owner,userId:owner,productScope:"PRACTICE",updatedAt:time},wealthBlueprint:generateWealthBlueprint(dna)};
const quotes={source:"LOCAL_VERIFIED_EOD",asOf:"2026-12-21",rows:[
  ["SCOM",32.5],["KEGN",10],["EQTY",93.5],["EABL",273.5],["COOP",36.3],["GLD",4405],["SMWF",914]
].map(([symbol,price])=>({symbol,price}))};
const clone=structuredClone;
const env={NODE_ENV:"development",UAT_RELEASE:"HOLD",PRACTICE_LOCAL_STARTER_ENABLED:"true",
  PRACTICE_LOCAL_STARTER_OWNER_ID:owner,PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"true",
  PRACTICE_LOCAL_OMS_MUTATION_ENABLED:"true",CI:"false"};
function fixture({hasDna=true}={}){
  const db={dna:hasDna?{owner_id:owner,product_scope:"PRACTICE",dna_payload:dna,created_at:time,updated_at:time}:null,
    state:null,oms:null};
  const f={db,calls:[],connects:0,quoteReads:0,commits:0,rollbacks:0,env:{...env},quotes:clone(quotes),
    auth:{owner_id:owner,username:"bponguso",role:"USER",status:"ACTIVE",email_verified:true,phone_verified:true},
    identity:{database_name:"gatecep_trader",server_address:"::1",server_port:5432,read_only:"off"}};
  let tail=Promise.resolve();
  const pool={options:{host:"::1",port:5432,database:"gatecep_trader"},async connect(){
    f.connects++;let pending,unlock;
    const releaseLock=()=>{if(unlock){unlock();unlock=null;}};
    return {async query(sql,params){
      const s=sql.trim().replace(/\s+/g," ");f.calls.push(s);
      if(s.startsWith("BEGIN")||s.startsWith("SET LOCAL"))return {};
      if(s.startsWith("SELECT current_database"))return {rows:[f.identity]};
      if(s.includes("FROM public.auth_users")){
        assert.match(s,/FOR UPDATE$/);assert.deepEqual(params,[owner]);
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
      if(s.includes("FROM public.investor_dna_profiles")){
        assert.match(s,/FOR SHARE$/);return {rows:pending.dna?[pending.dna]:[]};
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
  f.starter=createLocalPracticeStarter({pool,env:f.env,lookup:async()=>f.addresses||[{address:"::1"}],
    clock:()=>new Date(time),readVerifiedQuotes:async()=>{f.quoteReads++;return f.quotes;}});
  return f;
}
const confirmation=plan=>({confirmed:true,planSha256:plan.planSha256});
async function preview(f){const value=await f.starter.status(owner);assert.equal(value.status,"STARTER_REQUIRED");return value.plan;}

test("original risk-based security selection, consolidation and capital conservation",()=>{
  const p=buildPracticeStarterPreview(owner,record,quotes);
  assert.equal(p.startingAmount,10000);assert.equal(p.investorPlanningAmount,25000);
  assert.equal(p.brokerId,"GDB");assert.equal(p.productScope,"PRACTICE");
  assert.deepEqual(p.allocations.map(a=>a.name),["Growth Stocks","Dividend Stocks"]);
  assert.equal(p.holdings.filter(h=>h.symbol==="SCOM").length,1);
  assert.equal(p.holdings.find(h=>h.symbol==="SCOM").quantity,
    Math.floor(10000*85/90/3/32.5)+Math.floor(10000*5/90/3/32.5));
  assert(p.holdings.every(h=>Number.isSafeInteger(h.quantity)&&h.quantity>0&&h.isPractice));
  assert.equal(Math.round((p.investedAmount+p.availableCash)*100),1000000);
  assert.equal(Math.round(p.holdings.reduce((v,h)=>v+h.marketValue,0)*100),Math.round(p.investedAmount*100));
  assert.equal(p.planSha256,buildPracticeStarterPreview(owner,record,quotes).planSha256);
  const balanced={...record,dna:{...record.dna,riskProfile:"BALANCED"},wealthBlueprint:generateWealthBlueprint({...dna,riskProfile:"BALANCED"})};
  const plan=buildPracticeStarterPreview(owner,balanced,quotes);
  assert.equal(plan.allocations[0].name,"ETF / Diversifier");
  assert(plan.holdings.some(h=>h.symbol==="SMWF"));
});
test("quote provenance, duplicate prices, missing holdings and fractional cent input fail safely",()=>{
  assert.throws(()=>buildPracticeStarterPreview(owner,record,{...quotes,source:"CLIENT"}),/QUOTES_UNAVAILABLE/);
  assert.throws(()=>buildPracticeStarterPreview(owner,record,{...quotes,rows:[...quotes.rows,quotes.rows[0]]}),/DUPLICATE_QUOTE/);
  assert.throws(()=>buildPracticeStarterPreview(owner,record,{...quotes,rows:[{symbol:"SCOM",price:"0.001"}]}),/NO_HOLDINGS/);
  const p=buildPracticeStarterPreview(owner,record,{...quotes,rows:[{symbol:"SCOM",price:"32.5000"}]});
  assert(p.missingSymbols.includes("KEGN"));assert.equal(p.holdings.length,1);
  assert(p.availableCash>0);
});
test("absent DNA yields Welcome; confirmation cannot create DNA or money",async()=>{
  const f=fixture({hasDna:false});
  assert.equal((await f.starter.status(owner)).status,"WELCOME_REQUIRED");
  await assert.rejects(f.starter.confirm(owner,{confirmed:true,planSha256:"0".repeat(64)}),/DNA_REQUIRED/);
  assert.equal(f.db.state,null);assert.equal(f.db.oms,null);assert.equal(f.quoteReads,0);assert.equal(f.commits,0);
});
test("explicit unchanged preview atomically creates both validated records, retry only restores",async()=>{
  const f=fixture(),p=await preview(f);
  assert.equal(f.db.state,null);assert.equal(f.db.oms,null);
  const ready=await f.starter.confirm(owner,confirmation(p));
  assert.deepEqual(ready,{ownerId:owner,productScope:"PRACTICE",status:"READY",created:true,stateRevision:1,omsRevision:1});
  const saved=clone(f.db),state=saved.state;
  assert.equal(state.snapshot_sha256,practiceSnapshotDigest(owner,state.snapshot_payload));
  assert.equal(saved.oms.execution_sha256,practiceOmsDigest(owner,null));
  const portfolio=JSON.parse(state.snapshot_payload.practicePortfolio);
  assert.equal(portfolio.practiceRevision,0);assert.deepEqual(portfolio.holdings,p.holdings);
  assert.equal(portfolio.availableCash,p.availableCash);assert.equal(portfolio.starterPlanSha256,p.planSha256);
  assert.equal(state.snapshot_payload.practiceFundingEvents,"[]");assert.equal(state.snapshot_payload.practiceExecutionHistory,"[]");
  assert.equal((await f.starter.confirm(owner,confirmation(p))).created,false);
  assert.equal((await f.starter.status(owner)).status,"READY");
  assert.deepEqual(f.db,saved);assert.equal(f.commits,1);
});
test("multi-tab confirmations serialize and create exactly one opening balance",async()=>{
  const f=fixture(),p=await preview(f);
  const values=await Promise.all([f.starter.confirm(owner,confirmation(p)),f.starter.confirm(owner,confirmation(p))]);
  assert.deepEqual(values.map(v=>v.created).sort(),[false,true]);assert.equal(f.commits,1);
});
test("changed preview or forged fields cannot insert either record",async()=>{
  const f=fixture(),p=await preview(f);
  for(const bad of [{...confirmation(p),portfolio:{}},{...confirmation(p),ownerId:other},{confirmed:false,planSha256:p.planSha256}])
    await assert.rejects(f.starter.confirm(owner,bad),/CONFIRMATION_REQUIRED/);
  f.quotes.rows[0].price=33;
  await assert.rejects(f.starter.confirm(owner,confirmation(p)),/PREVIEW_CHANGED/);
  assert.equal(f.db.state,null);assert.equal(f.db.oms,null);assert.equal(f.commits,0);
});
test("failure on OMS insert rolls back account state and remains retryable",async()=>{
  const f=fixture(),p=await preview(f);f.failOms=true;
  await assert.rejects(f.starter.confirm(owner,confirmation(p)),/OMS failure/);
  assert.equal(f.db.state,null);assert.equal(f.db.oms,null);assert.equal(f.commits,0);
  f.failOms=false;assert.equal((await f.starter.confirm(owner,confirmation(p))).created,true);
});
test("lost commit response is uncertain; subsequent status restores without another credit",async()=>{
  const f=fixture(),p=await preview(f);f.loseCommit=true;
  await assert.rejects(f.starter.confirm(owner,confirmation(p)),/COMMIT_UNCONFIRMED/);
  assert.equal((await f.starter.status(owner)).status,"READY");
  assert.equal((await f.starter.confirm(owner,confirmation(p))).created,false);
  assert.equal(f.commits,1);
});
test("partial or corrupt authoritative records fail closed without quote access or replacement",async()=>{
  const f=fixture(),p=await preview(f);await f.starter.confirm(owner,confirmation(p));
  const prior=clone(f.db),reads=f.quoteReads;
  f.db.oms=null;await assert.rejects(f.starter.status(owner),/PARTIAL_STATE/);
  f.db.oms=prior.oms;f.db.state.snapshot_sha256="bad";
  await assert.rejects(f.starter.status(owner),/DIGEST_MISMATCH/);
  assert.equal(f.quoteReads,reads);assert.equal(f.commits,1);
});
test("activation, dedicated owner and local pool checks precede database queries",async()=>{
  const f=fixture();
  await assert.rejects(f.starter.status(other),/OWNER_REQUIRED/);
  for(const patch of [{NODE_ENV:"production"},{CI:"true"},{REAL_DEPLOYED_UAT_ENABLED:"true"},{PRACTICE_LOCAL_STARTER_ENABLED:"false"},{RAILWAY_PROJECT_ID:"x"}]){
    Object.assign(f.env,patch);await assert.rejects(f.starter.status(owner),/LOCAL_ONLY/);
    for(const k of Object.keys(patch)){delete f.env[k];if(k in env)f.env[k]=env[k];}
  }
  f.addresses=[{address:"192.0.2.1"}];await assert.rejects(f.starter.status(owner),/LOCAL_ONLY/);
  assert.equal(f.connects,0);
  f.addresses=[{address:"::1"}];f.pool.options.host="remote.invalid";
  await assert.rejects(f.starter.status(owner),/LOCAL_ONLY/);assert.equal(f.connects,0);
});
test("connected identity and persisted test account verification precede DNA and financial queries",async()=>{
  const f=fixture();f.identity.database_name="other";await assert.rejects(f.starter.status(owner),/LOCAL_ONLY/);
  f.identity.database_name="gatecep_trader";f.auth.phone_verified=false;
  await assert.rejects(f.starter.status(owner),/OWNER_REQUIRED/);
  assert.equal(f.quoteReads,0);assert.equal(f.calls.some(x=>x.includes("FROM public.investor_dna_profiles")),false);
});
test("HTTP handler rejects absent/foreign/wrong role and never exposes raw database errors",async()=>{
  const f=fixture(),handlers=createPracticeStarterHandlers({starter:f.starter});
  const request={method:"GET",params:{userId:owner},query:{},user:{id:owner,role:"USER"}};
  async function call(req,handler=handlers.get){
    const res={headers:{},set(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}};
    await handler(req,res);assert.equal(res.headers["Cache-Control"],"private, no-store");return res;
  }
  assert.equal((await call({...request,user:null})).statusCode,401);
  assert.equal((await call({...request,params:{userId:other}})).statusCode,403);
  assert.equal((await call({...request,user:{id:owner,role:"ADMIN"}})).statusCode,403);
  assert.equal((await call({...request,query:{owner:other}})).statusCode,400);
  assert.equal(f.connects,0);
  assert.equal((await call(request)).body.status,"STARTER_REQUIRED");
  const r=await call({...request,method:"POST",body:{}},handlers.post);assert.equal(r.statusCode,400);
  f.quotes=null;assert.deepEqual((await call(request)).body,{ok:false,code:"PRACTICE_STARTER_UNAVAILABLE"});
});
