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

import {createPersistentPracticeOmsStore,persistentPracticeOmsEnabled,holdLegacyPracticeOmsWriter} from "../../../mobile/src/services/trade/practiceOmsFrontendAdapter.js";
function setup(){
 const f=fixture();const calls=[];let failType=null;
 let session={owner,token};
 const basket=structuredClone(create.basket);
 const store=createPersistentPracticeOmsStore({identity:async()=>session,read:f.c.read,
   command:async(o,claim,cmd)=>{
     calls.push(cmd);
     if(failType===cmd.type){failType=null;f.setMode("lostAfter");try{return await f.c.command(o,claim,cmd);}finally{f.setMode("");}}
     return f.c.command(o,claim,cmd);
   },loadBasket:async()=>basket,normalize:x=>structuredClone(x)});
 return {f,store,calls,basket,types:()=>calls.map(c=>c.type),switchSession:()=>{session={owner,token:"changed"};},
   failNext:type=>{failType=type;}};
}
test("server-backed frontend CREATE and reads expose REVIEW without automatically queueing or filling",async()=>{
 const x=setup();const e=await x.store.create();
 assert.ok(e.orders.every(o=>o.status==="REVIEW"));
 assert.equal((await x.store.run(e.id)).state,"NO_RESUMABLE_ACTION");
 assert.equal((await x.store.load()).practiceOmsApproval.sha256,e.practiceOmsApproval.sha256);
 assert.deepEqual(x.types(),["CREATE"]);
});
test("explicit reviewed handoff routes and settles through a single atomic fill batch then archives",async()=>{
 const x=setup();const e=await x.store.create();
 const queued=await x.store.queue(e);assert.ok(queued.orders.every(o=>o.status==="QUEUED"));
 const result=await x.store.run(queued.id);
 assert.equal(result.state,"COMPLETE");assert.equal(result.routedOrders,2);assert.equal(result.filledOrders,2);
 assert.deepEqual(x.types(),["CREATE","QUEUE","ROUTE","FILL","ARCHIVE"]);
 assert.equal(x.calls[3].orderIds.length,2);
 const snapshot=x.f.read().state.snapshot;
 assert.equal(JSON.parse(snapshot.practicePortfolio).holdings[0].quantity,6);
 assert.equal(JSON.parse(snapshot.practiceSimulatedTrades).length,2);
 assert.equal(JSON.parse(snapshot.practiceExecutionHistory).length,1);
 const before=x.f.read();await x.store.run(queued.id);assert.deepEqual(x.f.read(),before);
 assert.equal(x.types().filter(t=>t==="FILL").length,1);
});
test("unapproved, modified and stale review confirmations cannot submit QUEUE",async()=>{
 const x=setup(),e=await x.store.create();
 await assert.rejects(x.store.queue(),/REVIEW_CONFIRMATION_REQUIRED/);
 const forged=structuredClone(e);forged.orders[0].quantity++;
 await assert.rejects(x.store.queue(forged),/REVIEW_CONFIRMATION_REQUIRED/);
 const changed=await x.store.edit(e.orders[0].id,{quantity:3});
 await assert.rejects(x.store.queue(e),/REVIEW_CONFIRMATION_REQUIRED/);
 assert.equal(changed.orders[0].quantity,3);
 assert.deepEqual(x.types(),["CREATE","EDIT"]);
});
test("lost fill reply is recovered from server evidence, never replayed as another fill",async()=>{
 const x=setup(),e=await x.store.create();await x.store.queue(e);
 x.failNext("FILL");await assert.rejects(x.store.run(e.id));
 assert.ok(JSON.parse(x.f.read().oms.executionRaw).orders.every(o=>o.status==="FILLED"));
 const before=JSON.parse(x.f.read().state.snapshot.practiceSimulatedTrades);
 const resumed=await x.store.run(e.id);assert.equal(resumed.state,"COMPLETE");
 assert.deepEqual(JSON.parse(x.f.read().state.snapshot.practiceSimulatedTrades),before);
 assert.equal(x.types().filter(t=>t==="FILL").length,1);
});
test("wrong execution, invalid edit, active replacement and REAL basket cannot issue unsafe commands",async()=>{
 const x=setup(),e=await x.store.create();
 await assert.rejects(x.store.run("different"),/EXECUTION_CHANGED/);
 await assert.rejects(x.store.edit(e.orders[0].id,{status:"FILLED"}),/REVIEW_EDIT_UNSUPPORTED/);
 await assert.rejects(x.store.create({forceNew:true}),/ACTIVE_EXECUTION_REPLACEMENT_FORBIDDEN/);
 assert.deepEqual(x.types(),["CREATE"]);
 const y=setup();y.basket.executionMode="REAL";
 await assert.rejects(y.store.create(),/PRACTICE_BASKET_REQUIRED/);assert.deepEqual(y.types(),[]);
});
test("release and replacement maintain closed evidence and never replace active execution",async()=>{
 const x=setup(),e=await x.store.create();
 await x.store.queue(e);await x.store.run(e.id);const closed=await x.store.release();
 assert.equal(closed.id,e.id);assert.equal(await x.store.load(),null);
 assert.equal(JSON.parse(x.f.read().state.snapshot.practiceExecutionHistory).length,1);
 x.basket.id="B-2";const next=await x.store.create();assert.notEqual(next.id,e.id);
 assert.ok(next.orders.every(o=>o.status==="REVIEW"));
});
test("local opt-in holds legacy writers only on allowed local frontend; missing flag remains off",()=>{
 const original=process.env.EXPO_PUBLIC_PRACTICE_LOCAL_OMS_ENABLED;
 const location=Object.getOwnPropertyDescriptor(globalThis,"location");
 try {
   Object.defineProperty(globalThis,"location",{configurable:true,value:{origin:"http://localhost:8081"}});
   delete process.env.EXPO_PUBLIC_PRACTICE_LOCAL_OMS_ENABLED;
   assert.equal(persistentPracticeOmsEnabled(),false);holdLegacyPracticeOmsWriter();
   process.env.EXPO_PUBLIC_PRACTICE_LOCAL_OMS_ENABLED="true";
   assert.equal(persistentPracticeOmsEnabled(),true);
   assert.throws(holdLegacyPracticeOmsWriter,/LEGACY_WRITER_HELD/);
   Object.defineProperty(globalThis,"location",{configurable:true,value:{origin:"https://gatecep-mobile.vercel.app"}});
   assert.equal(persistentPracticeOmsEnabled(),false);holdLegacyPracticeOmsWriter();
 } finally{
   if(original===undefined)delete process.env.EXPO_PUBLIC_PRACTICE_LOCAL_OMS_ENABLED;
   else process.env.EXPO_PUBLIC_PRACTICE_LOCAL_OMS_ENABLED=original;
   if(location)Object.defineProperty(globalThis,"location",location);else delete globalThis.location;
 }
});

test("frontend prepared subset persists without automatic routing and leaves remaining review orders intact",async()=>{
 const x=setup();const e=await x.store.create(),first=e.orders[0].id,second=e.orders[1].id;
 const baseline=x.f.read().state;
 let p=await x.store.prepare(first,e);
 assert.equal(p.orders[0].practiceHandoffConfirmed,false);
 assert.deepEqual(x.f.read().state,baseline);
 const before=x.types().slice();assert.equal((await x.store.run(p.id)).state,"NO_RESUMABLE_ACTION");
 assert.deepEqual(x.types(),before);
 await assert.rejects(x.store.confirmPrepared(e),/REVIEW_CONFIRMATION_REQUIRED/);
 let q=await x.store.confirmPrepared(p);
 assert.equal(q.orders[0].practiceHandoffConfirmed,true);
 assert.equal(q.orders[1].status,"REVIEW");
 let result=await x.store.run(q.id);
 assert.equal(result.state,"RESUMABLE");assert.equal(result.filledOrders,1);
 assert.deepEqual(result.execution.orders.map(o=>o.status),["FILLED","REVIEW"]);
 assert.deepEqual(x.types(),["CREATE","PREPARE","CONFIRM_PREPARED","ROUTE","FILL"]);
 assert.equal(x.calls.find(c=>c.type==="FILL").orderIds[0],first);
 assert.equal((await x.store.run(q.id)).state,"NO_RESUMABLE_ACTION");
 p=await x.store.prepare(second,await x.store.load());q=await x.store.confirmPrepared(p);
 result=await x.store.run(q.id);
 assert.equal(result.state,"COMPLETE");assert.equal(result.filledOrders,1);
 assert.equal(JSON.parse(x.f.read().state.snapshot.practiceSimulatedTrades).length,2);
 assert.equal(JSON.parse(x.f.read().state.snapshot.practiceExecutionHistory).length,1);
});
test("client rejects forged or stale preparation/confirmation and restores an unconfirmed selection with no POST",async()=>{
 const x=setup(),e=await x.store.create(),forged=structuredClone(e);forged.orders[0].quantity++;
 await assert.rejects(x.store.prepare(e.orders[0].id,forged),/REVIEW_CONFIRMATION_REQUIRED/);
 const p=await x.store.prepare(e.orders[0].id,e);
 await assert.rejects(x.store.queue(p),/PREPARED_SELECTION_REQUIRED/);
 const n=x.types().length;
 const loaded=await x.store.load();assert.equal(loaded.orders[0].practiceHandoffConfirmed,false);
 assert.equal((await x.store.run(loaded.id)).state,"NO_RESUMABLE_ACTION");
 assert.equal(x.types().length,n);
});

test("funding advancement preserves the prepared selection and never authorizes its automatic execution",async()=>{
 const x=setup(),e=await x.store.create(),p=await x.store.prepare(e.orders[0].id,e);
 const before=x.f.read();await x.f.fund();
 const loaded=await x.store.load();
 assert.equal(loaded.orders[0].practiceHandoffConfirmed,false);
 assert.deepEqual(x.f.read().oms,before.oms);
 const n=x.types().length;assert.equal((await x.store.run(p.id)).state,"NO_RESUMABLE_ACTION");
 assert.equal(x.types().length,n);
 assert.equal(JSON.parse(x.f.read().state.snapshot.practiceSimulatedTrades).length,0);
});
