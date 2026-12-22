import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {practiceOmsDigest} from "../../src/modules/practice-state/practiceOmsState.repository.candidate.js";
import {createLocalPracticeOmsReader,createLocalPracticeOmsCommander,createPracticeOmsHandlers} from "../../src/modules/practice-state/localPracticeOms.http.js";
import {isCurrentPracticeSecurity} from "../../src/modules/practice-state/practiceOmsExecutionPolicy.js";
import {NSE_SECURITIES} from "../../src/data/nseSecurityMaster.js";
import {classifyRealRequestPath} from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";

const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const enabled={NODE_ENV:"development",UAT_RELEASE:"HOLD",PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"true",PRACTICE_LOCAL_OMS_MUTATION_ENABLED:"true"};
const clock=()=>new Date("2026-12-21T23:00:00Z"),lookup=async()=>[{address:"::1"}];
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
  const pool={options:{host,port:5432,database:"gatecep_trader"},connect:async()=>{
    log.push("CONNECT");
    let readOnly,proposedState=state,proposedOms=oms;
    const rows=(...values)=>({rows:values});
    return {release(discard){log.push(discard?"DESTROY":"RELEASE");},query:async(sql,args)=>{
      const q=sql.trim().replace(/\s+/g," ");log.push(q);
      if(q.startsWith("BEGIN")){readOnly=q.includes("READ ONLY");return rows();}
      if(q.startsWith("SET LOCAL"))return rows();
      if(q==="ROLLBACK"){if(rollbackFailure)throw Error("PRIVATE_DATABASE_DETAIL");return rows();}
      if(q==="COMMIT"){assert.equal(readOnly,false);state=proposedState;oms=proposedOms;return rows();}
      if(q.includes("current_database()"))return rows({database_name:badIdentity?"other":"gatecep_trader",server_address:"::1",server_port:5432,read_only:readOnly?"on":"off"});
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
  return {log,read,mutate,handlers,initial,get state(){return state;},get oms(){return oms;}};
}
async function http(handler,{method="GET",user={id:owner,role:"USER"},userId=owner,query={},body}={}){
  const response={headers:{},set(k,v){this.headers[k]=v;return this;},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};
  await handler({method,user,params:{userId},query,body},response);return response;
}
async function get(f){const r=await http(f.handlers.getPracticeOms);assert.equal(r.code,200);return r.body;}
async function post(f,b,c){return http(f.handlers.postPracticeOmsCommand,{method:"POST",body:request(b,c)});}
async function successful(f,b,c){const r=await post(f,b,c);assert.equal(r.code,200,JSON.stringify(r.body));return r.body;}

test("server canonical NSE eligibility matches existing mobile symbols and aliases",async()=>{
  const raw=fs.readFileSync("mobile/src/utils/nseSecurityMaster.js","utf8");
  const mobile=await import("data:text/javascript;base64,"+Buffer.from(raw).toString("base64"));
  const norm=x=>String(x||"").toUpperCase().replace(/\s+/g,"").replace(/[^A-Z0-9]/g,"").trim();
  const keys=a=>[...new Set(a.flatMap(x=>[x.symbol,...(x.aliases||[])].map(norm)))].sort();
  assert.deepEqual(keys(NSE_SECURITIES),keys(mobile.NSE_SECURITIES),"SERVER_MOBILE_SECURITY_ELIGIBILITY_DIVERGED");
  for(const item of mobile.NSE_SECURITIES)for(const symbol of [item.symbol,...(item.aliases||[])])assert.equal(isCurrentPracticeSecurity(symbol),true);
  for(const s of ["","NONEXISTENT-UAT","$"])assert.equal(isCurrentPracticeSecurity(s),false);
});
test("authenticated GET returns one coherent authoritative pair and rolls back read-only",async()=>{
  const f=fixture(),r=await http(f.handlers.getPracticeOms);
  assert.equal(r.code,200);assert.equal(r.headers["Cache-Control"],"private, no-store");
  assert.equal(r.body.state.sha256,f.state.snapshot_sha256);assert.equal(r.body.oms.sha256,f.oms.execution_sha256);
  assert.equal(r.body.oms.executionRaw,"");assert.ok(f.log.includes("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"));
  assert.equal(f.log.filter(q=>q==="CONNECT").length,1);
  assert.ok(f.log.includes("ROLLBACK"));assert.ok(!f.log.some(q=>/^(UPDATE|INSERT|DELETE|COMMIT)/.test(q)));
});
test("owner, method, query, body and role boundaries stop before DB",async()=>{
  const f=fixture();
  for(const [options,code] of [[{method:"POST"},405],[{user:{}},401],[{user:{id:owner,role:"ADMIN"}},403],
    [{userId:other},403],[{query:{ownerId:other}},400],[{body:{ownerId:other}},400]]){
    assert.equal((await http(f.handlers.getPracticeOms,options)).code,code);
  }
  assert.equal((await http(f.handlers.postPracticeOmsCommand,{method:"POST",userId:other})).code,403);
  assert.equal(f.log.length,0);
});
test("invalid or client-forged economic fields and REAL commands are denied before DB",async()=>{
  const f=fixture(),b={state:{stateRevision:3,sha256:f.state.snapshot_sha256},oms:{omsRevision:1,sha256:f.oms.execution_sha256}};
  for(const body of [{...request(b,create),ownerId:other},{...request(b,create),snapshot:{}},
    request(b,{...create,basket:{...create.basket,executionMode:"REAL"}}),request(b,{...batch("FILL"),price:10}),
    {...request(b,create),expectedRevision:"3"}]){
    assert.equal((await http(f.handlers.postPracticeOmsCommand,{method:"POST",body})).code,400);
  }
  assert.equal(f.log.length,0);
});
test("all deployed/held/remote guards refuse read and write without connecting",async()=>{
  for(const extra of [{PRACTICE_LOCAL_OMS_MUTATION_ENABLED:"false"},{PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"false"},
    {NODE_ENV:"production"},{UAT_RELEASE:"AUTHORIZED"},{RAILWAY_PROJECT_ID:"x"},{CI:"true"},{REAL_DEPLOYED_UAT_ENABLED:"true"}]){
    const f=fixture({env:{...enabled,...extra}});
    assert.equal((await http(f.handlers.getPracticeOms)).code,503);
    assert.equal((await http(f.handlers.postPracticeOmsCommand,{method:"POST",body:{}})).code,503);assert.equal(f.log.length,0);
  }
  for(const opts of [{host:"remote"},{resolve:async()=>[{address:"192.0.2.1"}]}]){
    const f=fixture(opts);assert.equal((await http(f.handlers.getPracticeOms)).code,503);assert.equal(f.log.length,0);
  }
});
test("missing OMS is recovery, not empty, DB identity and rollback failure fail closed",async()=>{
  for(const [opts,status] of [[{missing:true},409],[{badIdentity:true},503],[{inactive:true},403],[{rollbackFailure:true},503]]){
    const f=fixture(opts),r=await http(f.handlers.getPracticeOms);
    assert.equal(r.code,status);assert.equal(r.body.ok,false);assert.ok(!r.body.state);
    assert.ok(!JSON.stringify(r.body).includes("PRIVATE_DATABASE_DETAIL"));
    if(opts.rollbackFailure)assert.ok(f.log.includes("DESTROY"));
  }
});
test("complete automatic execution through authenticated commands: review, queue, route, batch fill, archive",async()=>{
  const f=fixture();let b=await get(f);
  b=await successful(f,b,create);assert.equal(b.state.stateRevision,3);assert.equal(JSON.parse(b.oms.executionRaw).orders.length,2);
  assert.deepEqual(b.state.snapshot,f.initial);
  b=await successful(f,b,batch("QUEUE"));assert.ok(JSON.parse(b.oms.executionRaw).orders.every(o=>o.status==="QUEUED"));
  b=await successful(f,b,batch("ROUTE"));assert.ok(JSON.parse(b.oms.executionRaw).orders.every(o=>o.status==="BROKER_RECEIVED"));
  const prior=b;b=await successful(f,b,batch("FILL"));assert.ok(JSON.parse(b.oms.executionRaw).orders.every(o=>o.status==="FILLED"));
  assert.equal(b.state.stateRevision,4);assert.equal(JSON.parse(b.state.snapshot.practiceSimulatedTrades).length,2);
  assert.equal(JSON.parse(b.state.snapshot.practicePortfolio).practiceRevision,17);
  assert.equal((await post(f,prior,batch("FILL"))).code,409);
  const replay=await successful(f,b,batch("FILL"));assert.equal(replay.changed,false);assert.deepEqual(replay.state,b.state);assert.deepEqual(replay.oms,b.oms);
  b=await successful(f,b,{type:"ARCHIVE",executionId:id});assert.equal(JSON.parse(b.state.snapshot.practiceExecutionHistory).length,1);
  const latest=await get(f);assert.deepEqual(latest.state,b.state);assert.deepEqual(latest.oms,b.oms);
  assert.ok(f.log.some(q=>q.includes("practice_account_states")&&q.endsWith("FOR UPDATE")));
  assert.ok(f.log.some(q=>q.includes("practice_oms_states")&&q.endsWith("FOR UPDATE")));
  assert.ok(!f.log.some(q=>/^(INSERT|DELETE)/.test(q)));
});
test("underfunded complete review fails under locks before QUEUE and without ledger update",async()=>{
  const f=fixture({cash:1});let b=await get(f);b=await successful(f,b,create);
  const before=f.log.length,r=await post(f,b,batch("QUEUE"));
  assert.equal(r.code,409);assert.equal(r.body.code,"INSUFFICIENT_PRACTICE_CASH");
  assert.ok(f.log.slice(before).some(q=>q.includes("practice_oms_states")&&q.endsWith("FOR UPDATE")));
  assert.ok(!f.log.slice(before).some(q=>/^(UPDATE|COMMIT)/.test(q)));
  assert.equal(f.oms.execution_raw,b.oms.executionRaw);
});
test("partial queue, early fill and partial fill cannot bypass aggregate orchestration",async()=>{
  const f=fixture();let b=await get(f);b=await successful(f,b,create);
  let r=await post(f,b,batch("QUEUE",[orderIds[0]]));assert.equal(r.body.code,"PRACTICE_OMS_COMPLETE_REVIEW_REQUIRED");
  b=await successful(f,b,batch("QUEUE"));b=await successful(f,b,batch("ROUTE",[orderIds[0]]));
  r=await post(f,b,batch("FILL",[orderIds[0]]));assert.equal(r.body.code,"PRACTICE_OMS_ROUTING_REQUIRED");
  b=await successful(f,b,batch("ROUTE",[orderIds[1]]));
  r=await post(f,b,batch("FILL",[orderIds[0]]));assert.equal(r.body.code,"PRACTICE_OMS_COMPLETE_FILL_BATCH_REQUIRED");
  assert.equal(f.state.state_revision,"3");assert.equal(JSON.parse(f.state.snapshot_payload.practiceSimulatedTrades).length,0);
});
test("security master permits historical disposal only, rejects arbitrary BUY before OMS update",async()=>{
  const f=fixture(),b=await get(f);
  const forged={...create,basket:{...create.basket,items:[{symbol:"OLD-UAT",side:"BUY",quantity:1,price:20}]}};
  const r=await post(f,b,forged);assert.equal(r.code,409);assert.equal(r.body.code,"PRACTICE_SECURITY_NOT_CURRENTLY_AVAILABLE");assert.equal(f.oms.oms_revision,"1");
});
test("corrupt response, service failure and uncertain commit never report success",async()=>{
  const f=fixture(),b=await get(f),r=createPracticeOmsHandlers({env:enabled,read:async()=>({...b,oms:{...b.oms,sha256:"bad"}}),mutate:async()=>{
    const e=new Error("PRIVATE_DATABASE_DETAIL");e.code="PRACTICE_STATE_COMMIT_UNCONFIRMED";throw e;}});
  assert.equal((await http(r.getPracticeOms)).code,503);
  const response=await http(r.postPracticeOmsCommand,{method:"POST",body:request(b,create)});
  assert.equal(response.code,503);assert.equal(response.body.code,"PRACTICE_STATE_COMMIT_UNCONFIRMED");
});
test("actual authenticated route composition is additive and outside REAL classification",()=>{
  const route=fs.readFileSync("backend/src/modules/investor-dna/investorDNA.routes.js","utf8"),
    controller=fs.readFileSync("backend/src/modules/practice-state/practiceOms.controller.js","utf8");
  for(const entry of ['router.get("/:userId/practice-state/oms", getPracticeOms);','router.post("/:userId/practice-state/oms/command", postPracticeOmsCommand);']){
    assert.ok(route.includes(entry));assert.ok(route.indexOf('router.use(authRequired, requireRole("USER"));')<route.indexOf(entry));
  }
  for(const suffix of ["oms","oms/command"])assert.equal(classifyRealRequestPath("/investor-dna/"+owner+"/practice-state/"+suffix),"OTHER");
  assert.match(controller,/createLocalPracticeOmsCommander\(\{pool\}\)/);
  assert.match(controller,/createLocalPracticeOmsReader\(\{pool\}\)/);
});

test("selective preparation reserves funding but does not touch the ledger; explicit confirmation alone authorizes routing",async()=>{
  const f=fixture();let b=await get(f);b=await successful(f,b,create);
  const original=b.state,first=orderIds[0],second=orderIds[1];
  b=await successful(f,b,batch("PREPARE",[first]));
  assert.deepEqual(b.state,original);
  let orders=JSON.parse(b.oms.executionRaw).orders;
  assert.deepEqual(orders.map(o=>[o.status,o.practiceHandoffConfirmed]),[["QUEUED",false],["REVIEW",undefined]]);
  const prepared=b;
  for(const cmd of [batch("ROUTE",[first]),batch("CONFIRM_PREPARED",[first,second]),batch("QUEUE"),batch("FILL",[first])]){
    const r=await post(f,b,cmd);assert.equal(r.code,409);assert.equal(r.body.ok,false);
    const latest=await get(f);assert.deepEqual(latest.state,b.state);assert.deepEqual(latest.oms,b.oms);
  }
  b=await successful(f,b,batch("CONFIRM_PREPARED",[first]));
  assert.deepEqual(b.state,original);
  assert.ok(JSON.parse(b.oms.executionRaw).orders[0].practiceHandoffConfirmed);
  assert.equal((await post(f,prepared,batch("CONFIRM_PREPARED",[first]))).code,409);
  b=await successful(f,b,batch("ROUTE",[first]));
  assert.equal((await post(f,b,batch("PREPARE",[second]))).code,409);
  b=await successful(f,b,batch("FILL",[first]));
  orders=JSON.parse(b.oms.executionRaw).orders;
  assert.deepEqual(orders.map(o=>o.status),["FILLED","REVIEW"]);
  assert.equal(JSON.parse(b.state.snapshot.practiceSimulatedTrades).length,1);
  assert.equal(JSON.parse(b.state.snapshot.practiceExecutionHistory).length,0);
  assert.equal((await post(f,b,{type:"ARCHIVE",executionId:id})).code,409);
  const replay=await successful(f,b,batch("FILL",[first]));assert.equal(replay.changed,false);
  b=await successful(f,b,batch("PREPARE",[second]));
  b=await successful(f,b,batch("CONFIRM_PREPARED",[second]));
  b=await successful(f,b,batch("ROUTE",[second]));
  b=await successful(f,b,batch("FILL",[second]));
  b=await successful(f,b,{type:"ARCHIVE",executionId:id});
  assert.equal(JSON.parse(b.state.snapshot.practiceSimulatedTrades).length,2);
  assert.equal(JSON.parse(b.state.snapshot.practiceExecutionHistory).length,1);
  assert.equal(b.state.snapshot.practiceFundingEvents,original.snapshot.practiceFundingEvents);
});
test("prepare rejects insufficient cash without changing either authority or revision",async()=>{
  const f=fixture({cash:1});let b=await get(f);b=await successful(f,b,create);
  const before=f.log.length,r=await post(f,b,batch("PREPARE",[orderIds[0]]));
  assert.equal(r.code,409);assert.equal(r.body.code,"INSUFFICIENT_PRACTICE_CASH");
  assert.ok(!f.log.slice(before).some(q=>/^(UPDATE|COMMIT)/.test(q)));
  const latest=await get(f);assert.deepEqual(latest.state,b.state);assert.deepEqual(latest.oms,b.oms);
});
test("all individually prepared orders confirm and settle together; incomplete confirmation is rejected",async()=>{
  const f=fixture();let b=await get(f);b=await successful(f,b,create);
  for(const orderId of orderIds)b=await successful(f,b,batch("PREPARE",[orderId]));
  assert.equal((await post(f,b,batch("CONFIRM_PREPARED",[orderIds[0]]))).code,409);
  b=await successful(f,b,batch("CONFIRM_PREPARED"));
  b=await successful(f,b,batch("ROUTE"));
  b=await successful(f,b,batch("FILL"));
  assert.ok(JSON.parse(b.oms.executionRaw).orders.every(o=>o.status==="FILLED"));
  assert.equal(JSON.parse(b.state.snapshot.practiceSimulatedTrades).length,2);
});

test("prepared subset checks combined cash; failed second prepare and changed funding before confirmation preserve OMS",async()=>{
  const f=fixture({cash:150});let b=await get(f);
  const four={...create,basket:{...create.basket,items:[
    {id:"a",symbol:"EQT",side:"BUY",quantity:1,price:100},
    {id:"b",symbol:"EQT",side:"BUY",quantity:1,price:100},
    {id:"c",symbol:"EQT",side:"BUY",quantity:1,price:10},
    {id:"d",symbol:"EQT",side:"BUY",quantity:1,price:10}]}};
  b=await successful(f,b,four);
  const all=JSON.parse(b.oms.executionRaw).orders.map(o=>o.id);
  b=await successful(f,b,batch("PREPARE",[all[0]]));
  const prior=b,r=await post(f,b,batch("PREPARE",[all[1]]));
  assert.equal(r.body.code,"INSUFFICIENT_PRACTICE_CASH");
  assert.deepEqual((await get(f)).oms,prior.oms);
  b=await successful(f,b,batch("PREPARE",[all[2]]));
  // Simulate a separate authorized funding transaction, not an OMS write.
  const row=f.state,snapshot={...row.snapshot_payload},portfolio=JSON.parse(snapshot.practicePortfolio);
  portfolio.availableCash=50;snapshot.practicePortfolio=JSON.stringify(portfolio);
  row.snapshot_payload=snapshot;row.snapshot_sha256=practiceSnapshotDigest(owner,snapshot);
  row.state_revision=String(Number(row.state_revision)+1);
  const refreshed=await get(f),rejected=await post(f,refreshed,batch("CONFIRM_PREPARED",[all[0],all[2]]));
  assert.equal(rejected.body.code,"INSUFFICIENT_PRACTICE_CASH");
  assert.deepEqual((await get(f)).oms,b.oms);
});

test("several of four prepared orders fill as one confirmed subset; all unprepared orders remain exact",async()=>{
  const f=fixture();let b=await get(f);
  const four={...create,basket:{...create.basket,items:["a","b","c","d"].map(id=>({id,symbol:"EQT",side:"BUY",quantity:1,price:100}))}};
  b=await successful(f,b,four);
  const originals=JSON.parse(b.oms.executionRaw).orders,ids=originals.map(o=>o.id),subset=[ids[0],ids[2]];
  for(const orderId of subset)b=await successful(f,b,batch("PREPARE",[orderId]));
  b=await successful(f,b,batch("CONFIRM_PREPARED",subset));
  b=await successful(f,b,batch("ROUTE",subset));
  b=await successful(f,b,batch("FILL",subset));
  const after=JSON.parse(b.oms.executionRaw).orders;
  assert.deepEqual(after.map(o=>o.status),["FILLED","REVIEW","FILLED","REVIEW"]);
  assert.deepEqual(after[1],originals[1]);assert.deepEqual(after[3],originals[3]);
  assert.equal(JSON.parse(b.state.snapshot.practiceSimulatedTrades).length,2);
  assert.equal(JSON.parse(b.state.snapshot.practiceExecutionHistory).length,0);
});
