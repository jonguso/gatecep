import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import {createHash} from "node:crypto";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {practiceOmsDigest,validatePracticeOmsRaw,decodePracticeOmsRow} from "../../src/modules/practice-state/practiceOmsState.repository.candidate.js";
import {calculatePracticeOmsSettlement,validateOmsSettlementCommand} from "../../src/modules/practice-state/practiceOmsSettlementCommand.candidate.js";
import {createLocalPracticeOmsSettlementTransaction} from "../../src/modules/practice-state/localPracticeOmsSettlementTransaction.candidate.js";

const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const clock=()=>new Date("2026-12-21T00:00:00.000Z");
const basePortfolio={type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",ownerId:owner,productScope:"PRACTICE",
  availableCash:1000,holdings:[{symbol:"EQT",quantity:5,averagePrice:100,marketPrice:100}],practiceRevision:15,
  practiceOperations:{fund1:{amount:100}},practiceSettlements:{}};
const initial={practicePortfolio:JSON.stringify(basePortfolio),practiceSimulatedTrades:'[{"id":"old-trade"}]',
  practiceFundingEvents:'[{"id":"prior-funding"}]',practiceExecutionHistory:'[{"executionId":"EX-old"}]',
  practicePendingFundingIntent:null,practiceCorporateActionProjections:'[]'};
function order(id,overrides={}){return {id,symbol:"EQT",name:"Equity",side:"BUY",quantity:2,price:100,status:"BROKER_RECEIVED",
  brokerId:"GDB",brokerName:"GateCEP Demo Broker",brokerOrderId:"PRACTICE-"+id,executionMode:"PRACTICE",...overrides};}
function makeExecution(orders=[order("EO-1")]){return {id:"EX-1",basketId:"B-1",source:"PRACTICE_TRADE",executionMode:"PRACTICE",
  brokerId:"GDB",brokerName:"GateCEP Demo Broker",status:"ROUTED",orders};}
function bundle({snapshot=initial,raw=JSON.stringify(makeExecution()),stateRevision=3,omsRevision=1}={}){
  return {state:{ownerId:owner,productScope:"PRACTICE",stateRevision,snapshotVersion:1,source:"LOCAL_UAT_LEGACY_BASELINE",
    snapshot,sha256:practiceSnapshotDigest(owner,snapshot)},
    oms:{ownerId:owner,productScope:"PRACTICE",omsRevision,snapshotVersion:1,executionRaw:raw,sha256:practiceOmsDigest(owner,raw)}};
}
const fill=(...orderIds)=>({type:"FILL",executionId:"EX-1",orderIds});
const release={type:"RELEASE",executionId:"EX-1"};
const archive={type:"ARCHIVE",executionId:"EX-1"};
const calc=(input,command)=>calculatePracticeOmsSettlement(owner,input,command,{clock});

test("canonical accounting is derived exactly from the verified mobile source",()=>{
  const patched=fs.readFileSync("mobile/src/services/trade/practiceExecutionAccountingService.js","utf8");
  const importLine='import { holdLegacyPracticeOmsWriter } from "./practiceOmsFrontendAdapter";\r\n';
  const guardLine='  holdLegacyPracticeOmsWriter();\r\n';
  assert.equal(patched.split(importLine).length,2,"ACCOUNTING_GUARD_IMPORT_REQUIRED");
  assert.equal(patched.split(guardLine).length,2,"ACCOUNTING_GUARD_REQUIRED");
  assert.ok(patched.includes('export async function settlePracticeExecutionOrder({\r\n  order,\r\n  trade = {}\r\n} = {}) {\r\n'+guardLine));
  // Reconstruct the exact pre-integration source; the existing digest and
  // kernel-derivation assertions remain unchanged.
  const source=Buffer.from(patched.replace(importLine,"").replace(guardLine,""),"utf8");
  assert.equal(createHash("sha256").update(source).digest("hex"),"4cef0be5a62210ac641073129ad25a3dc7269e5483ffd74080c87bb447c61e28");
  const s=source.toString("utf8").replace(/\r\n/g,"\n");
  const exact=(s.slice(s.indexOf("export const PRACTICE_EXECUTION_FEE_POLICY"),s.indexOf("async function loadPracticeTradeHistory"))+
    s.slice(s.indexOf("function buildPracticeSettlementMarker"),s.indexOf("/*\n * PC-031B4M7C5D6B"))+
    s.slice(s.indexOf("function samePracticeSettlementEvidence")))
    .replaceAll("export const ","const ").replaceAll("export function ","function ").replaceAll("export async function ","async function ")
    .replaceAll("new Date().toISOString()","clock().toISOString()").replaceAll("Date.now()","clock().getTime()");
  const actual=fs.readFileSync("backend/src/modules/practice-state/practiceOmsAccountingKernel.candidate.js","utf8").replace(/\r\n/g,"\n");
  assert.ok(actual.includes(exact),"CANONICAL_ACCOUNTING_DERIVATION_CHANGED");
  const lifecycle=fs.readFileSync("mobile/src/services/trade/orderLifecycle.js","utf8").replace(/\r\n/g,"\n");
  const store=fs.readFileSync("mobile/src/services/trade/basketExecutionStore.js","utf8").replace(/\r\n/g,"\n");
  const normalization=store.slice(store.indexOf("export function normalizeExecution"),store.indexOf("export async function deleteExecutionOrder"));
  const actualLifecycle=fs.readFileSync("backend/src/modules/practice-state/practiceOmsLifecycle.candidate.js","utf8").replace(/\r\n/g,"\n");
  assert.ok(actualLifecycle.includes(lifecycle));
  assert.ok(actualLifecycle.includes(normalization));

});

test("BUY and SELL retain canonical fees, weighted cost and history, with unchanged unrelated records",async()=>{
  const input=bundle({raw:JSON.stringify(makeExecution([order("EO-1"),order("EO-2",{side:"SELL",quantity:1,price:120})]))});
  const next=await calc(input,fill("EO-2","EO-1"));
  const p=JSON.parse(next.snapshot.practicePortfolio),trades=JSON.parse(next.snapshot.practiceSimulatedTrades);
  assert.equal(p.availableCash,915.52); // 1000 - 202.8 + 118.32
  assert.equal(p.holdings[0].quantity,6);
  assert.equal(p.holdings[0].averagePrice,702.8/7);
  assert.equal(p.practiceRevision,17);
  assert.deepEqual(p.practiceOperations,basePortfolio.practiceOperations);
  assert.deepEqual(trades.map(t=>t.id),["old-trade","TRD-EO-1","TRD-EO-2"]);
  assert.equal(trades[1].brokerFee,2.4);assert.equal(trades[1].regulatoryFee,.4);
  assert.equal(trades[2].totalFees,1.68);
  assert.deepEqual(Object.values(p.practiceSettlements).map(m=>m.executionOrderId),["EO-1","EO-2"]);
  assert.ok(JSON.parse(next.executionRaw).orders.every(o=>o.status==="FILLED"&&o.practiceAccounting.applied));
  for(const key of Object.keys(initial).filter(k=>!["practicePortfolio","practiceSimulatedTrades"].includes(k)))
    assert.equal(next.snapshot[key],initial[key]);
  assert.deepEqual(input.state.snapshot,initial);
});

test("entire selected batch is preflighted; insufficient cash or shares cannot partially settle",async()=>{
  for(const bad of [order("EO-2",{quantity:100}),order("EO-2",{side:"SELL",quantity:99})]){
    const b=bundle({raw:JSON.stringify(makeExecution([order("EO-1"),bad]))});
    await assert.rejects(calc(b,fill("EO-1","EO-2")),/INSUFFICIENT_PRACTICE_CASH|You only hold/);
    assert.deepEqual(b.state.snapshot,initial);
  }
});

test("verified FILLED replay has no cash, history or OMS change",async()=>{
  const b=bundle(),first=await calc(b,fill("EO-1"));
  const second=await calc(bundle({snapshot:first.snapshot,raw:first.executionRaw}),fill("EO-1"));
  assert.deepEqual(second,first);
});

test("interrupted legacy settlement repairs only missing history and OMS, never cash twice",async()=>{
  const first=await calc(bundle(),fill("EO-1"));
  const recovered=await calc(bundle({snapshot:{...first.snapshot,practiceSimulatedTrades:initial.practiceSimulatedTrades}}),fill("EO-1"));
  assert.equal(recovered.snapshot.practicePortfolio,first.snapshot.practicePortfolio);
  assert.equal(recovered.snapshot.practiceSimulatedTrades,first.snapshot.practiceSimulatedTrades);
  assert.equal(JSON.parse(recovered.executionRaw).orders[0].status,"FILLED");
  const altered=makeExecution([order("EO-1",{quantity:3})]);
  await assert.rejects(calc(bundle({snapshot:first.snapshot,raw:JSON.stringify(altered)}),fill("EO-1")),/EVIDENCE_CONFLICT/);
});

test("client cannot set cash, fill price, quantity or arbitrary status; only server-persisted eligible order can fill",async()=>{
  for(const input of [{...fill("EO-1"),price:1},{...fill("EO-1"),snapshot:initial},
    {...fill("EO-1"),orderIds:["EO-1","EO-1"]},{...fill("EO-1"),type:"SET_STATUS"}])
    assert.throws(()=>validateOmsSettlementCommand(input),/PRACTICE_OMS_/);
  for(const status of ["REVIEW","QUEUED","CANCELLED"])
    await assert.rejects(calc(bundle({raw:JSON.stringify(makeExecution([order("EO-1",{status})]))}),fill("EO-1")),/NOT_READY_FOR_FILL/);
  await assert.rejects(calc(bundle(),fill("EO-X")),/NOT_READY_FOR_FILL/);
  await assert.rejects(calc(bundle({raw:JSON.stringify(makeExecution([order("EO-1",{practiceAccounting:{applied:true}})]))}),fill("EO-1")),/CANONICAL_SETTLEMENT_EVIDENCE_REQUIRED/);
});

test("archive and clear are coupled; no active replacement, no duplicate archive, no portfolio revaluation",async()=>{
  await assert.rejects(calc(bundle(),release),/ACTIVE_EXECUTION_RELEASE_FORBIDDEN/);
  const filled=await calc(bundle(),fill("EO-1"));
  const archived=await calc(bundle({snapshot:filled.snapshot,raw:filled.executionRaw}),archive);
  const second=await calc(bundle({snapshot:archived.snapshot,raw:archived.executionRaw}),archive);
  assert.deepEqual(second,archived);
  const released=await calc(bundle({snapshot:archived.snapshot,raw:archived.executionRaw}),release);
  assert.equal(released.executionRaw,"");
  assert.equal(released.snapshot.practicePortfolio,filled.snapshot.practicePortfolio);
  assert.equal(released.snapshot.practiceExecutionHistory,archived.snapshot.practiceExecutionHistory);
  assert.deepEqual(JSON.parse(released.snapshot.practiceExecutionHistory).map(r=>r.executionId),["EX-1","EX-old"]);
  await assert.rejects(calc(bundle({raw:""}),fill("EO-1")),/EXECUTION_REQUIRED/);
});

test("separate OMS raw state binds exact owner, digest, clear sentinel, and GDB scope",()=>{
  assert.notEqual(practiceOmsDigest(owner,null),practiceOmsDigest(owner,""));
  assert.notEqual(practiceOmsDigest(owner,""),practiceOmsDigest(other,""));
  for(const x of [makeExecution([order("EO-1",{executionMode:"REAL"})]),
    makeExecution([order("EO-1",{brokerId:"ABC"})]),makeExecution([order("EO-1",{ownerId:other})]),
    makeExecution([order("EO-1"),order("EO-1")]),makeExecution([order("EO-1",{advisoryOnly:true})])])
    assert.throws(()=>validatePracticeOmsRaw(owner,JSON.stringify(x)),/PRACTICE_OMS_/);
  assert.throws(()=>decodePracticeOmsRow(owner,{owner_id:owner,product_scope:"PRACTICE",snapshot_version:1,
    oms_revision:"1",execution_raw:"",execution_sha256:"0".repeat(64)}),/DIGEST_MISMATCH/);
});

const environment={NODE_ENV:"development",UAT_RELEASE:"HOLD",REAL_DEPLOYED_UAT_ENABLED:"false",
  PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"true",PRACTICE_LOCAL_OMS_MUTATION_ENABLED:"true"};
function fixture(b=bundle()){
  const f={account:{owner_id:owner,product_scope:"PRACTICE",state_revision:String(b.state.stateRevision),
    state_origin:b.state.source,snapshot_version:1,snapshot_payload:b.state.snapshot,snapshot_sha256:b.state.sha256},
    oms:{owner_id:owner,product_scope:"PRACTICE",oms_revision:String(b.oms.omsRevision),snapshot_version:1,execution_raw:b.oms.executionRaw,
      execution_sha256:b.oms.sha256},log:[],connects:0,commits:0,rollbacks:0,releases:[]};
  let lock=Promise.resolve();
  f.pool={options:{host:"::1",port:5432,database:"gatecep_trader"},connect:async()=>{
    f.connects++;
    let a,o,unlock;
    const end=()=>{if(unlock){unlock();unlock=undefined;}};
    return {query:async(sql,params)=>{
      f.log.push(sql);
      if(sql.startsWith("BEGIN")||sql.startsWith("SET LOCAL"))return {rows:[]};
      if(sql.includes("current_database()"))return {rows:[{database_name:"gatecep_trader",server_address:"::1",server_port:5432,read_only:"off"}]};
      if(sql.includes("FROM public.auth_users"))return {rows:[{owner_id:owner,role:"USER",status:f.inactive?"DISABLED":"ACTIVE"}]};
      if(sql.includes("FROM public.investor_dna_profiles"))return {rows:[{owner_id:owner,product_scope:"PRACTICE",payload_type:"object"}]};
      if(sql.includes("FROM public.practice_account_states")&&sql.endsWith("FOR UPDATE")){
        const prior=lock;lock=new Promise(r=>unlock=r);await prior;
        return {rows:[structuredClone(f.account)]};
      }
      if(sql.includes("FROM public.practice_oms_states")&&sql.endsWith("FOR UPDATE"))return {rows:f.oms?[structuredClone(f.oms)]:[]};
      if(sql.startsWith("UPDATE public.practice_account_states")){
        assert.deepEqual(params.slice(0,3),[owner,Number(f.account.state_revision),f.account.snapshot_sha256]);
        a={...f.account,state_revision:String(Number(f.account.state_revision)+1),snapshot_payload:JSON.parse(params[3]),snapshot_sha256:params[4]};
        return {rows:[structuredClone(a)]};
      }
      if(sql.startsWith("UPDATE public.practice_oms_states")){
        assert.deepEqual(params.slice(0,3),[owner,Number(f.oms.oms_revision),f.oms.execution_sha256]);
        if(f.failOms)throw Error("OMS_WRITE_FAILED");
        o={...f.oms,oms_revision:String(Number(f.oms.oms_revision)+1),execution_raw:params[3],execution_sha256:params[4]};
        return {rows:[structuredClone(o)]};
      }
      if(sql==="COMMIT"){f.commits++;if(a)f.account=a;if(o)f.oms=o;end();if(f.lostCommit)throw Error("LOST");return {rows:[]};}
      if(sql==="ROLLBACK"){f.rollbacks++;a=o=undefined;end();return {rows:[]};}
      throw Error("UNEXPECTED "+sql);
    },release:destroy=>{f.releases.push(destroy);end();}};
  }};
  f.request=()=>({ownerId:owner,expectedRevision:Number(f.account.state_revision),expectedSha256:f.account.snapshot_sha256,
    expectedOmsRevision:Number(f.oms?.oms_revision||1),expectedOmsSha256:f.oms?.execution_sha256||"0".repeat(64),command:fill("EO-1")});
  f.run=(overrides={})=>createLocalPracticeOmsSettlementTransaction({pool:f.pool,env:{...environment},lookup:async()=>[{address:"::1"}],clock,...overrides});
  return f;
}
test("atomic transaction locks same account as funding then OMS, commits economic settlement and FILLED together",async()=>{
  const f=fixture(),r=await f.run()(f.request());
  assert.equal(r.state.stateRevision,4);assert.equal(r.oms.omsRevision,2);assert.equal(f.commits,1);
  assert.equal(JSON.parse(f.account.snapshot_payload.practicePortfolio).availableCash,797.2);
  assert.equal(JSON.parse(f.oms.execution_raw).orders[0].status,"FILLED");
  const locks=f.log.filter(q=>q.endsWith("FOR UPDATE"));
  assert.ok(locks[0].includes("practice_account_states"));assert.ok(locks[1].includes("practice_oms_states"));
  const retry=await f.run()(f.request());assert.equal(retry.changed,false);assert.equal(f.commits,1);
});

test("second write failure rolls back first ledger write and leaves both revisions intact",async()=>{
  const f=fixture(),before=structuredClone([f.account,f.oms]);f.failOms=true;
  await assert.rejects(f.run()(f.request()),/OMS_WRITE_FAILED/);
  assert.deepEqual([f.account,f.oms],before);assert.equal(f.commits,0);assert.equal(f.rollbacks,1);
  assert.ok(f.log.some(s=>s.startsWith("UPDATE public.practice_account_states")));
});

test("simultaneous same-revision commands commit only once; stale digest/revision fails closed",async()=>{
  const f=fixture(),request=f.request(),run=f.run();
  const replies=await Promise.allSettled([run(request),run(request)]);
  assert.equal(replies.filter(x=>x.status==="fulfilled").length,1);assert.equal(f.commits,1);
  assert.match(replies.find(x=>x.status==="rejected").reason.message,/STALE_REVISION/);
  await assert.rejects(run({...f.request(),expectedOmsSha256:"0".repeat(64)}),/OMS_STALE_REVISION/);
  assert.equal(f.commits,1);
});

test("uncertain COMMIT destroys connection; confirmed read/retry cannot duplicate fill",async()=>{
  const f=fixture();f.lostCommit=true;
  await assert.rejects(f.run()(f.request()),/COMMIT_UNCONFIRMED/);
  assert.deepEqual(f.releases,[true]);assert.equal(f.rollbacks,0);
  f.lostCommit=false;const retry=await f.run()(f.request());
  assert.equal(retry.changed,false);assert.equal(f.commits,1);
  assert.equal(JSON.parse(f.account.snapshot_payload.practiceSimulatedTrades).length,2);
});

test("missing OMS row, inactive owner and held/nonlocal activations never create an empty replacement",async()=>{
  const f=fixture();
  for(const flags of [{PRACTICE_LOCAL_OMS_MUTATION_ENABLED:"false"},{PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"false"},
    {NODE_ENV:"production"},{UAT_RELEASE:"AUTHORIZED"},{CI:"true"},{RAILWAY_PROJECT_ID:"x"}])
    await assert.rejects(f.run({env:{...environment,...flags}})(f.request()),/LOCAL_ONLY/);
  assert.equal(f.connects,0);
  f.inactive=true;await assert.rejects(f.run()(f.request()),/ACTIVE_OWNER_REQUIRED/);
  f.inactive=false;f.oms=null;await assert.rejects(f.run()(f.request()),/OMS_AUTHORITY_REQUIRED/);
  assert.equal(f.commits,0);assert.ok(!f.log.some(s=>s.startsWith("UPDATE")||s.startsWith("INSERT")));
});

test("atomic archive before OMS release persists history without changing economic revision",async()=>{
  const b=bundle(),first=await calc(b,fill("EO-1"));
  const f=fixture(bundle({snapshot:first.snapshot,raw:first.executionRaw}));
  const prior=JSON.parse(f.account.snapshot_payload.practicePortfolio);
  const r=await f.run()({...f.request(),command:release});
  assert.equal(r.oms.executionRaw,"");
  assert.equal(r.state.stateRevision,4);assert.equal(r.oms.omsRevision,2);
  assert.deepEqual(JSON.parse(r.state.snapshot.practicePortfolio),prior);
  assert.equal(JSON.parse(r.state.snapshot.practiceExecutionHistory)[0].executionId,"EX-1");
  assert.equal(f.commits,1);
});

test("conflicting archive or altered historical settlement evidence never releases active slot",async()=>{
  const first=await calc(bundle(),fill("EO-1"));
  const conflicting={...first.snapshot,practiceExecutionHistory:JSON.stringify([{executionId:"EX-1",execution:{id:"EX-1",orders:[]}}])};
  await assert.rejects(calc(bundle({snapshot:conflicting,raw:first.executionRaw}),release),/ARCHIVE_CONFLICT/);
  const modified=JSON.parse(first.snapshot.practiceSimulatedTrades);
  modified.at(-1).quantity=99;
  await assert.rejects(calc(bundle({snapshot:{...first.snapshot,practiceSimulatedTrades:JSON.stringify(modified)},raw:first.executionRaw}),release),/EVIDENCE_CONFLICT/);
});
