import assert from "node:assert/strict";
import {test} from "node:test";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {practiceOmsDigest} from "../../src/modules/practice-state/practiceOmsState.repository.candidate.js";
import {calculatePracticeOmsCommand,validateOmsCommand} from "../../src/modules/practice-state/practiceOmsCommand.candidate.js";
import {createLocalPracticeOmsSettlementTransaction} from "../../src/modules/practice-state/localPracticeOmsSettlementTransaction.candidate.js";
const owner="11111111-1111-4111-8111-111111111111";
const clock=()=>new Date("2026-12-21T00:00:00Z");
const options={clock,isCurrentSecurity:s=>["EQT","KCB"].includes(s)};
const snapshot={practicePortfolio:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",ownerId:owner,productScope:"PRACTICE",
  availableCash:1000,holdings:[{symbol:"EQT",quantity:5,averagePrice:100,marketPrice:100},{symbol:"OLD",quantity:2,averagePrice:20}],practiceRevision:15,
  practiceOperations:{fund1:{amount:100}},practiceSettlements:{}}),
  practiceSimulatedTrades:"[]",practiceFundingEvents:'[{"id":"fund1"}]',practiceExecutionHistory:"[]",
  practicePendingFundingIntent:null,practiceCorporateActionProjections:"[]"};
function bundle(raw="",state=snapshot){
  return {state:{ownerId:owner,productScope:"PRACTICE",stateRevision:3,snapshot:state,sha256:practiceSnapshotDigest(owner,state)},
    oms:{ownerId:owner,productScope:"PRACTICE",omsRevision:1,executionRaw:raw,sha256:practiceOmsDigest(owner,raw)}};
}
const create=(overrides={})=>({type:"CREATE",requestId:"req1",forceNew:false,basket:{id:"B-1",executionMode:"PRACTICE",brokerId:"GDB",
  items:[{id:"B1",symbol:"EQT",side:"BUY",quantity:2,price:100},{id:"B2",symbol:"OLD",side:"SELL",quantity:1,price:20}]},...overrides});
const batch=(type,...orderIds)=>({type,executionId:"EXEC-req1",orderIds:orderIds.length?orderIds:["EO-req1-0","EO-req1-1"]});
const one=(type,field,value)=>({type,executionId:"EXEC-req1",orderId:"EO-req1-0",[field]:value});
const run=(b,c,o=options)=>calculatePracticeOmsCommand(owner,b,c,o);
const again=(result,c,o)=>run(bundle(result.executionRaw,result.snapshot),c,o);
const parsed=r=>JSON.parse(r.executionRaw);
const start=()=>run(bundle(),create());
test("create, exact retry and normal active reuse leave all six Practice records untouched",async()=>{
  const a=await start();
  assert.deepEqual(a.snapshot,snapshot);assert.equal(parsed(a).orders.length,2);
  assert.ok(parsed(a).orders.every(o=>o.status==="REVIEW"&&o.brokerId==="GDB"));
  assert.deepEqual(await again(a,create()),a);
  assert.deepEqual(await again(a,create({requestId:"req2"})),a);
  await assert.rejects(again(a,create({requestId:"req2",forceNew:true})),/ACTIVE_EXECUTION_REPLACEMENT_FORBIDDEN/);
  await assert.rejects(again(a,create({forceNew:true})),/CREATE_ID_CONFLICT/);
});
test("command allowlists reject ownership, REAL, arbitrary status and client economic evidence",()=>{
  for(const c of [{...create(),ownerId:owner},{...create(),basket:{...create().basket,brokerId:"ABC"}},
    {...create(),basket:{...create().basket,executionMode:"REAL"}},
    {...create(),basket:{...create().basket,items:[{...create().basket.items[0],trade:{}}]}},
    one("EDIT","patch",{status:"FILLED"}),one("EDIT","patch",{quantity:-1}),
    {...batch("ROUTE"),brokerOrderId:"external"},batch("QUEUE","A","A"),
    {type:"PARTIAL_FILL",executionId:"EXEC-req1",orderIds:["A"]}])
    assert.throws(()=>validateOmsCommand(c),/COMMAND_INVALID/);
});
test("server security eligibility is mandatory for BUY, while existing historical SELL remains possible",async()=>{
  await assert.rejects(run(bundle(),create(),{clock}),/SECURITY_NOT_CURRENTLY_AVAILABLE/);
  const c=create();c.basket.items[0].symbol="OLD";
  await assert.rejects(run(bundle(),c),/SECURITY_NOT_CURRENTLY_AVAILABLE/);
  const s=create();s.basket.items[1].symbol="MISSING";
  await assert.rejects(run(bundle(),s),/SELL_HOLDING_REQUIRED/);
  assert.equal(parsed(await start()).orders[1].symbol,"OLD");
});
test("review edit and replacement recompute intent without modifying the ledger",async()=>{
  const a=await start(),b=await again(a,one("EDIT","patch",{quantity:3,price:110}));
  assert.equal(parsed(b).orders[0].gross,330);
  const c=await again(b,one("REPLACE_SECURITY","security",{symbol:"KCB",price:40,name:"KCB"}));
  assert.equal(parsed(c).orders[0].quantity,3);assert.equal(parsed(c).orders[0].amount,120);assert.deepEqual(c.snapshot,snapshot);
  await assert.rejects(again(c,one("REPLACE_SECURITY","security",{symbol:"OLD",price:10})),/SECURITY_NOT_CURRENTLY_AVAILABLE/);
});
test("queue and route selected orders without settlement; repeat is byte-identical",async()=>{
  const a=await start(),b=await again(a,batch("QUEUE","EO-req1-0"));
  assert.deepEqual(parsed(b).orders.map(o=>o.status),["QUEUED","REVIEW"]);
  assert.deepEqual(await again(b,batch("QUEUE","EO-req1-0")),b);
  const c=await again(b,batch("ROUTE","EO-req1-0"));
  assert.deepEqual(parsed(c).orders.map(o=>o.status),["BROKER_RECEIVED","REVIEW"]);
  assert.equal(parsed(c).orders[0].brokerOrderId,"PRACTICE-EO-req1-0");
  assert.deepEqual(await again(c,batch("ROUTE","EO-req1-0")),c);assert.deepEqual(c.snapshot,snapshot);
});
test("invalid mixed batch, unqueued route and queued review edits do not modify inputs",async()=>{
  const a=await start(),b=await again(a,batch("QUEUE","EO-req1-0")),before=structuredClone(b);
  await assert.rejects(again(a,batch("ROUTE")),/NOT_READY_FOR_ROUTING/);
  await assert.rejects(again(b,batch("ROUTE")),/NOT_READY_FOR_ROUTING/);
  await assert.rejects(again(b,one("EDIT","patch",{quantity:1})),/STATUS_FORBIDDEN/);
  await assert.rejects(again(b,batch("DELETE")),/STATUS_FORBIDDEN/);
  assert.deepEqual(b,before);
});
test("cancel only before routing and delete only reviews; preserve closed and routed records",async()=>{
  const a=await start(),b=await again(a,batch("QUEUE","EO-req1-0")),c=await again(b,batch("CANCEL","EO-req1-0"));
  assert.equal(parsed(c).orders[0].status,"CANCELLED");
  const d=await again(c,batch("DELETE","EO-req1-1"));
  assert.deepEqual(parsed(d).orders.map(o=>o.status),["CANCELLED"]);assert.deepEqual(d.snapshot,snapshot);
  const routed=await again(b,batch("ROUTE","EO-req1-0"));
  await assert.rejects(again(routed,batch("CANCEL","EO-req1-0")),/STATUS_FORBIDDEN/);
});
test("delete last review archives non-economic closed identity and prevents resurrection",async()=>{
  const a=await start(),b=await again(a,batch("DELETE"));
  assert.equal(b.executionRaw,"");assert.equal(b.snapshot.practicePortfolio,snapshot.practicePortfolio);
  const h=JSON.parse(b.snapshot.practiceExecutionHistory);
  assert.equal(h[0].executionId,"EXEC-req1");assert.ok(h[0].execution.orders.every(o=>o.deletedDuringReview===true&&o.status==="CANCELLED"));
  await assert.rejects(again(b,create()),/CREATE_ALREADY_ARCHIVED/);
});
test("existing financial settlement marker prevents lifecycle mutation",async()=>{
  const a=await start(),p=JSON.parse(snapshot.practicePortfolio);p.practiceSettlements["EO-req1-0"]={applied:true};
  const b=bundle(a.executionRaw,{...snapshot,practicePortfolio:JSON.stringify(p)});
  await assert.rejects(run(b,batch("QUEUE")),/ORDER_EVIDENCE_CONFLICT/);
  await assert.rejects(run(b,one("EDIT","patch",{quantity:4})),/ORDER_EVIDENCE_CONFLICT/);
});
test("existing settlement and archive contract is reused; replacement retains filled history",async()=>{
  const a=await start(),b=await again(a,batch("QUEUE")),c=await again(b,batch("ROUTE")),
    d=await again(c,batch("FILL"));
  assert.ok(parsed(d).orders.every(o=>o.status==="FILLED"));
  const e=await again(d,create({requestId:"req2",forceNew:true}));
  assert.equal(parsed(e).id,"EXEC-req2");assert.equal(e.snapshot.practicePortfolio,d.snapshot.practicePortfolio);
  assert.equal(e.snapshot.practiceSimulatedTrades,d.snapshot.practiceSimulatedTrades);
  assert.equal(JSON.parse(e.snapshot.practiceExecutionHistory)[0].executionId,"EXEC-req1");
});
test("owner and digest mismatch fail before proposing state; unavailable security does not fall back",async()=>{
  const b=bundle();b.oms.sha256="0".repeat(64);
  await assert.rejects(run(b,create()),/DIGEST_MISMATCH/);
  const c=bundle();c.state.ownerId="other";
  await assert.rejects(run(c,create()),/OWNER_MISMATCH/);
  await assert.rejects(run(bundle(),create(),{clock,isCurrentSecurity:()=>Promise.reject(Error("UNAVAILABLE"))}),/UNAVAILABLE/);
});
test("transaction invokes lifecycle dispatcher, exact OMS CAS and no ledger update for CREATE",async()=>{
  const b=bundle(),log=[];
  let oms={owner_id:owner,product_scope:"PRACTICE",snapshot_version:1,oms_revision:"1",execution_raw:b.oms.executionRaw,execution_sha256:b.oms.sha256};
  const pool={options:{host:"::1",port:5432,database:"gatecep_trader"},connect:async()=>({release:()=>{},query:async(sql,p)=>{
    log.push(sql);
    if(sql.startsWith("BEGIN")||sql.startsWith("SET LOCAL")||sql==="COMMIT"||sql==="ROLLBACK")return {rows:[]};
    if(sql.includes("current_database()"))return {rows:[{database_name:"gatecep_trader",server_address:"::1",server_port:5432,read_only:"off"}]};
    if(sql.includes("FROM public.auth_users"))return {rows:[{owner_id:owner,role:"USER",status:"ACTIVE"}]};
    if(sql.includes("FROM public.investor_dna_profiles"))return {rows:[{owner_id:owner,product_scope:"PRACTICE",payload_type:"object"}]};
    if(sql.includes("FROM public.practice_account_states"))return {rows:[{owner_id:owner,product_scope:"PRACTICE",state_revision:"3",
      state_origin:"LOCAL_UAT_LEGACY_BASELINE",snapshot_version:1,snapshot_payload:snapshot,snapshot_sha256:b.state.sha256}]};
    if(sql.includes("FROM public.practice_oms_states"))return {rows:[oms]};
    if(sql.startsWith("UPDATE public.practice_oms_states")){
      assert.deepEqual(p.slice(0,3),[owner,1,b.oms.sha256]);
      oms={...oms,oms_revision:"2",execution_raw:p[3],execution_sha256:p[4]};return {rows:[oms]};
    }
    throw Error("UNEXPECTED "+sql);
  }})};
  const env={NODE_ENV:"development",UAT_RELEASE:"HOLD",PRACTICE_LOCAL_OMS_MUTATION_ENABLED:"true",PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"true"};
  const transact=createLocalPracticeOmsSettlementTransaction({pool,env,lookup:async()=>[{address:"::1"}],...options});
  const request={ownerId:owner,expectedRevision:3,expectedSha256:b.state.sha256,expectedOmsRevision:1,expectedOmsSha256:b.oms.sha256,command:create()};
  const response=await transact(request);
  assert.equal(response.oms.omsRevision,2);assert.equal(response.state.stateRevision,3);
  assert.ok(!log.some(q=>q.startsWith("UPDATE public.practice_account_states")));
  assert.equal(log.filter(q=>q==="COMMIT").length,1);
  await assert.rejects(transact(request),/OMS_STALE_REVISION/);
});
