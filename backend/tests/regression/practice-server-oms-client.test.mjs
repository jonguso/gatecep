import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {calculatePracticeOmsCommand} from "../../src/modules/practice-state/practiceOmsCommand.candidate.js";
import {enforcePracticeOmsExecutionPolicy,isCurrentPracticeSecurity} from "../../src/modules/practice-state/practiceOmsExecutionPolicy.js";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {practiceOmsDigest} from "../../src/modules/practice-state/practiceOmsState.repository.candidate.js";
import {createPracticeFundingCommand} from "../../src/modules/practice-state/practiceFundingCommand.js";
import {createServerPracticeOmsCoordinator,omsExpected,OMS_KEY,OMS_AUTHORITY,OMS_SYNC_PENDING} from "../../../mobile/src/features/investor/practiceServerOmsCoordinator.js";
const owner="11111111-1111-4111-8111-111111111111",prefix="gatecep:"+owner+":";
const token="mock-token",A="practiceStateAuthority",R="practiceStateRecoveryStarted",P="practicePortfolio",T="practiceSimulatedTrades",H="practiceExecutionHistory";
const base={practicePortfolio:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",ownerId:owner,productScope:"PRACTICE",availableCash:1000,holdings:[{symbol:"EQT",quantity:5,averagePrice:100}],practiceRevision:15,practiceOperations:{},practiceSettlements:{}}),
  practiceSimulatedTrades:"[]",practiceFundingEvents:"[]",practiceExecutionHistory:"[]",practicePendingFundingIntent:null,practiceCorporateActionProjections:null};
const stateOf=(snapshot,revision)=>({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,source:"LOCAL_UAT_LEGACY_BASELINE",stateRevision:revision,snapshot,sha256:practiceSnapshotDigest(owner,snapshot)});
const omsOf=(executionRaw,revision)=>({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,omsRevision:revision,executionRaw,sha256:practiceOmsDigest(owner,executionRaw)});
const create={type:"CREATE",requestId:"client-uat",forceNew:false,basket:{id:"B-1",executionMode:"PRACTICE",brokerId:"GDB",items:[{id:"I-1",symbol:"EQT",side:"BUY",quantity:2,price:100},{id:"I-2",symbol:"EQT",side:"SELL",quantity:1,price:100}]}};
const eligible=["EO-client-uat-0","EO-client-uat-1"],executionId="EXEC-client-uat";
const batch=(type,orderIds=eligible)=>({type,executionId,orderIds});
function fixture({apiUrl="http://127.0.0.1:4000",localWeb=true,legacyRaw=undefined}={}){
  let state=stateOf(base,3),oms=omsOf("",1),mode="",fault=null,commits=0,seq=0,tail=Promise.resolve();
  let session={ownerId:owner,token,role:"USER",productMode:"PRACTICE"};
  const clock=()=>new Date(Date.UTC(2026,11,21,12,0,seq++));
  const storage=new Map(Object.entries(base).filter(([,v])=>v!==null).map(([k,v])=>[prefix+k,v]));
  const setMarker=()=>storage.set(prefix+A,JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:state.stateRevision,sha256:state.sha256,restoredOnDevice:false}));
  setMarker();storage.set(prefix+"investorProfile",'{"goal":"keep"}');storage.set(prefix+"realPortfolio",'{"real":"untouched"}');
  if(legacyRaw!==undefined)storage.set(prefix+OMS_KEY,legacyRaw);
  const calls=[],writes=[];
  const apiReply=(status,data)=>({status,ok:status===200,json:async()=>structuredClone(data)});
  const read=()=>({state,oms});
  async function execute(command){
    await enforcePracticeOmsExecutionPolicy(owner,read(),command);
    const next=await calculatePracticeOmsCommand(owner,read(),command,{clock,isCurrentSecurity:isCurrentPracticeSecurity});
    const s=practiceSnapshotDigest(owner,next.snapshot)!==state.sha256,o=practiceOmsDigest(owner,next.executionRaw)!==oms.sha256;
    if(s)state=stateOf(next.snapshot,state.stateRevision+1);
    if(o)oms=omsOf(next.executionRaw,oms.omsRevision+1);
    if(s||o)commits++;
    return {ok:true,changed:s||o,state,oms};
  }
  const adapter={getItem:k=>storage.get(k)??null,
    setItem:(k,v)=>{if(fault===k)throw Error("QUOTA");writes.push(k);storage.set(k,v);},
    removeItem:k=>{if(fault===k)throw Error("QUOTA");writes.push(k);storage.delete(k);}};
  const c=createServerPracticeOmsCoordinator({
    apiUrl,assertLocalWeb:()=>{if(!localWeb)throw Error("LOCAL_ONLY");},readSession:async()=>session,getStorage:()=>adapter,
    withLock:(name,work)=>{assert.equal(name,"gatecep-practice-server-funding:"+owner);const p=tail.then(work);tail=p.catch(()=>{});return p;},
    digestUtf8:async v=>createHash("sha256").update(v).digest("hex"),
    fetchImpl:async(url,options)=>{
      assert.equal(url,"http://127.0.0.1:4000/investor-dna/"+owner+"/practice-state/oms"+(options.method==="POST"?"/command":""));
      assert.equal(options.headers.Authorization,"Bearer "+token);assert.equal(options.redirect,"error");assert.equal(options.cache,"no-store");
      calls.push(options.method);
      if(options.method==="GET"){
        if(mode==="missing")return apiReply(409,{ok:false,code:"PRACTICE_OMS_AUTHORITY_REQUIRED"});
        if(mode==="badDigest")return apiReply(200,{ok:true,state,oms:{...oms,sha256:"0".repeat(64)}});
        if(mode==="badOwner")return apiReply(200,{ok:true,state,oms:{...oms,ownerId:"other"}});
        if(mode==="switchRead")session={...session,token:"new-token"};
        return apiReply(200,{ok:true,state,oms});
      }
      const {command,...claim}=JSON.parse(options.body);
      assert.deepEqual(claim,omsExpected(read()));
      if(mode==="lostBefore")throw Error("NETWORK");
      let r;try{r=await execute(command);}catch(e){return apiReply(409,{ok:false,code:e.code||e.message});}
      if(mode==="lostAfter")throw Error("NETWORK");
      if(mode==="switchAfter")session={...session,token:"new-token"};
      if(mode==="badResult")return apiReply(200,{...r,changed:!r.changed});
      return apiReply(200,r);
    }
  });
  const fund=createPracticeFundingCommand({
    mutate:async(claim,calc)=>{assert.equal(claim.expectedRevision,state.stateRevision);const next=await calc(state);state=stateOf(next,state.stateRevision+1);return {changed:true,state};},
    read:async()=>state,assertEnabled:()=>{},clock
  });
  return {c,storage,calls,writes,read,execute,get commits(){return commits;},setMode:x=>mode=x,
    setSession:x=>session={...session,...x},setFault:k=>fault=k===null?null:prefix+k,
    fund:()=>fund(owner,{operationId:"fund-test",type:"PRACTICE_DEPOSIT",amount:10,expectedRevision:state.stateRevision,expectedSha256:state.sha256})};
}
const posts=f=>f.calls.filter(x=>x==="POST").length;
async function run(f,b,c){return f.c.command(owner,omsExpected(b),c);}
function verify(f){
  const {state,oms}=f.read();
  for(const [k,v] of Object.entries(state.snapshot))assert.equal(f.storage.get(prefix+k)??null,v,k);
  assert.equal(f.storage.get(prefix+OMS_KEY)??null,oms.executionRaw);
  assert.equal(JSON.parse(f.storage.get(prefix+A)).sha256,state.sha256);
  assert.equal(JSON.parse(f.storage.get(prefix+OMS_AUTHORITY)).sha256,oms.sha256);
  assert.equal(f.storage.has(prefix+OMS_SYNC_PENDING),false);
  assert.equal(f.storage.get(prefix+"investorProfile"),'{"goal":"keep"}');
  assert.equal(f.storage.get(prefix+"realPortfolio"),'{"real":"untouched"}');
}
async function routed(f){
  let b=await f.c.read(owner);b=await run(f,b,create);b=await run(f,b,batch("QUEUE"));return run(f,b,batch("ROUTE"));
}
test("existing local Practice financial authority and empty OMS become a verified cache without posting",async()=>{
  const f=fixture({legacyRaw:""});const b=await f.c.read(owner);
  assert.equal(b.execution,null);verify(f);assert.equal(posts(f),0);
});
test("captured review execution is restored exactly; read alone never runs the handoff",async()=>{
  const f=fixture();await f.execute(create);
  f.storage.set(prefix+OMS_KEY,f.read().oms.executionRaw);
  const b=await f.c.read(owner);assert.equal(b.execution.orders.every(o=>o.status==="REVIEW"),true);
  verify(f);assert.equal(posts(f),0);
});
test("entire automatic review queue route fill archive release uses server commands and exact financial readback",async()=>{
  const f=fixture();let b=await routed(f);
  assert.ok(b.execution.orders.every(o=>o.status==="BROKER_RECEIVED"));
  b=await run(f,b,batch("FILL"));assert.ok(b.execution.orders.every(o=>o.status==="FILLED"));
  const portfolio=JSON.parse(b.state.snapshot[P]);assert.equal(portfolio.holdings[0].quantity,6);
  assert.equal(JSON.parse(b.state.snapshot[T]).length,2);verify(f);
  const oldOms=b.oms.omsRevision;b=await run(f,b,{type:"ARCHIVE",executionId});
  assert.equal(b.oms.omsRevision,oldOms);assert.equal(JSON.parse(b.state.snapshot[H]).length,1);verify(f);
  b=await run(f,b,{type:"RELEASE",executionId});assert.equal(b.execution,null);verify(f);
  assert.equal(posts(f),6);
});
test("uncertain response after committed atomic fill recovers by read only, never replaying a trade",async()=>{
  const f=fixture();const b=await routed(f);f.setMode("lostAfter");
  await assert.rejects(run(f,b,batch("FILL")),/NETWORK/);
  assert.equal(JSON.parse(f.storage.get(prefix+T)).length,0);assert.equal(JSON.parse(f.read().state.snapshot[T]).length,2);
  const count=posts(f);f.setMode("");const recovered=await f.c.read(owner);
  assert.equal(posts(f),count);verify(f);assert.ok(recovered.execution.orders.every(o=>o.status==="FILLED"));
  await assert.rejects(run(f,b,batch("FILL")),/STALE_CLIENT_PAIR/);assert.equal(posts(f),count);
});
test("network loss before commit leaves original state, no optimistic writes or automatic resend",async()=>{
  const f=fixture();const b=await routed(f);const raw=f.storage.get(prefix+OMS_KEY);
  f.setMode("lostBefore");await assert.rejects(run(f,b,batch("FILL")),/NETWORK/);
  f.setMode("");const count=posts(f);await f.c.read(owner);assert.equal(posts(f),count);assert.equal(f.storage.get(prefix+OMS_KEY),raw);verify(f);
});
test("interrupted cache sync after settlement resumes only exact verified journal target",async()=>{
  const f=fixture();const b=await routed(f);f.setFault(T);
  await assert.rejects(run(f,b,batch("FILL")),/QUOTA/);
  assert.ok(f.storage.has(prefix+OMS_SYNC_PENDING));
  const count=posts(f);f.setFault(null);await f.c.read(owner);verify(f);assert.equal(posts(f),count);
});
test("journal target advancement holds rather than erasing original partial cache",async()=>{
  const f=fixture();const b=await routed(f);f.setFault(T);
  await assert.rejects(run(f,b,batch("FILL")),/QUOTA/);
  f.setFault(null);await f.execute({type:"ARCHIVE",executionId});
  const prior=[...f.storage];await assert.rejects(f.c.read(owner),/SYNC_TARGET_CHANGED/);assert.deepEqual([...f.storage],prior);
});
test("stale reviewed pair cannot rebase even after another session changes review",async()=>{
  const f=fixture();let b=await f.c.read(owner);b=await run(f,b,create);
  await f.execute({type:"EDIT",executionId,orderId:eligible[0],patch:{quantity:3}});
  const count=posts(f);await assert.rejects(run(f,b,batch("QUEUE")),/STALE_CLIENT_PAIR/);assert.equal(posts(f),count);verify(f);
});
test("funding-only advancement reuses canonical evidence verification, never generic overwrite",async()=>{
  const f=fixture();await f.c.read(owner);await f.fund();await f.c.read(owner);verify(f);
  assert.equal(JSON.parse(f.storage.get(prefix+P)).availableCash,1010);assert.equal(posts(f),0);
});
test("foreign session, real mode, nonlocal web or backend and explicit REAL command refuse network",async()=>{
  for(const f of [fixture({apiUrl:"https://example.invalid"}),fixture({localWeb:false})]){
    await assert.rejects(f.c.read(owner));assert.equal(f.calls.length,0);
  }
  const real=fixture();real.setSession({productMode:"REAL"});await assert.rejects(real.c.read(owner));assert.equal(real.calls.length,0);
  const foreign=fixture();foreign.setSession({ownerId:"22222222-2222-4222-8222-222222222222"});await assert.rejects(foreign.c.read(owner));assert.equal(foreign.calls.length,0);
  const f=fixture();const b=await f.c.read(owner);const count=f.calls.length;
  await assert.rejects(async()=>run(f,b,{...create,basket:{...create.basket,executionMode:"REAL"}}),/PRODUCT_MISMATCH/);
  assert.equal(f.calls.length,count);
});
test("bad owner, bad digest, missing server OMS and token changes never mutate the cache",async()=>{
  for(const mode of ["badOwner","badDigest","missing","switchRead"]){
    const f=fixture();f.setMode(mode);const before=[...f.storage];
    await assert.rejects(f.c.read(owner));assert.deepEqual([...f.storage],before);
  }
});
test("legacy conflict, modified financial raw, missing authority and pending funding are held",async()=>{
  for(const mutation of [f=>f.storage.set(prefix+OMS_KEY,'{"unknown":true}'),
    f=>f.storage.set(prefix+P,JSON.stringify({...JSON.parse(base[P]),availableCash:999})),
    f=>f.storage.delete(prefix+A),f=>f.storage.set(prefix+"practiceServerFundingIntent","pending")]){
    const f=fixture();mutation(f);const before=[...f.storage];await assert.rejects(f.c.read(owner));assert.deepEqual([...f.storage],before);assert.equal(posts(f),0);
  }
});
test("bad POST result or switched session after commitment does not advance cache until verified GET",async()=>{
  for(const mode of ["badResult","switchAfter"]){
    const f=fixture();const b=await routed(f);const prior=[...f.storage];f.setMode(mode);
    await assert.rejects(run(f,b,batch("FILL")));assert.deepEqual([...f.storage],prior);
    f.setMode("");f.setSession({token});await f.c.read(owner);verify(f);
  }
});
test("archive and funding advancements on another device reconcile the same unchanged OMS revision",async()=>{
  const f=fixture();let b=await routed(f);b=await run(f,b,batch("FILL"));
  await f.execute({type:"ARCHIVE",executionId});await f.fund();
  const count=posts(f);b=await f.c.read(owner);assert.equal(posts(f),count);verify(f);
  assert.equal(JSON.parse(b.state.snapshot[H]).length,1);
  assert.equal(JSON.parse(b.state.snapshot.practiceFundingEvents).length,1);
});
test("interrupted cache with unrelated browser edit is preserved and held",async()=>{
  const f=fixture();const b=await routed(f);f.setFault(T);
  await assert.rejects(run(f,b,batch("FILL")),/QUOTA/);
  f.setFault(null);f.storage.set(prefix+T,'[{"unexpected":"local"}]');
  const prior=[...f.storage];await assert.rejects(f.c.read(owner),/CACHE_CONFLICT/);assert.deepEqual([...f.storage],prior);
});
