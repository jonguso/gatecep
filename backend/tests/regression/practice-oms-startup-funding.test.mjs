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

import {createPracticeOmsStartupFundingBridge} from "../../../mobile/src/features/investor/practiceOmsStartupFundingBridge.js";
import {createPracticeStartupRestorer} from "../../../mobile/src/features/investor/practiceStartupRestoration.js";
import {createServerPracticeFundingCoordinator} from "../../../mobile/src/features/investor/practiceServerFundingCoordinator.js";
const posts=f=>f.calls.filter(x=>x==="POST").length;
function removeFinancialCache(f){
 for(const k of Object.keys(base))f.storage.delete(prefix+k);
 f.storage.delete(prefix+A);f.storage.delete(prefix+R);
 f.storage.delete(prefix+OMS_KEY);f.storage.delete(prefix+OMS_AUTHORITY);
}
function verifyPair(f){
 const {state,oms}=f.read();
 for(const [k,v] of Object.entries(state.snapshot))assert.equal(f.storage.get(prefix+k)??null,v,k);
 assert.equal(f.storage.get(prefix+OMS_KEY)??null,oms.executionRaw);
 assert.equal(JSON.parse(f.storage.get(prefix+A)).sha256,state.sha256);
 assert.equal(JSON.parse(f.storage.get(prefix+OMS_AUTHORITY)).sha256,oms.sha256);
 assert.equal(f.storage.has(prefix+OMS_SYNC_PENDING),false);
}
test("fresh startup retrieves financial state and REVIEW OMS together by GET only, with shared context untouched",async()=>{
 const f=fixture();await f.execute(create);removeFinancialCache(f);
 await assert.rejects(f.c.read(owner));assert.equal(f.storage.has(prefix+A),false);
 const b=await f.c.startup(owner,token);assert.equal(b.restoredOnDevice,true);
 assert.ok(b.execution.orders.every(o=>o.status==="REVIEW"));
 verifyPair(f);assert.equal(posts(f),0);
 assert.equal(f.storage.get(prefix+"investorProfile"),'{"goal":"keep"}');
 assert.equal(f.storage.get(prefix+"realPortfolio"),'{"real":"untouched"}');
});
test("matching original cache bootstrap never replaces financial records or changes the legacy restoration meaning",async()=>{
 const f=fixture();await f.execute(create);f.storage.delete(prefix+A);
 f.storage.set(prefix+OMS_KEY,f.read().oms.executionRaw);
 const old=new Map(f.storage);
 const b=await f.c.startup(owner,token);assert.equal(b.restoredOnDevice,false);
 for(const [k,v] of old)assert.equal(f.storage.get(k),v);
 verifyPair(f);assert.equal(posts(f),0);
});
test("bootstrap journal interrupted at financial write resumes exact authoritative target and never submits order",async()=>{
 const f=fixture();await f.execute(create);removeFinancialCache(f);
 f.setFault(P);await assert.rejects(f.c.startup(owner,token));
 assert.ok(f.storage.has(prefix+OMS_SYNC_PENDING));f.setFault(null);
 await assert.rejects(f.c.read(owner)); // only startup can resume missing financial authority
 const b=await f.c.startup(owner,token);verifyPair(f);
 assert.equal(b.restoredOnDevice,true);assert.equal(posts(f),0);
});
test("unmarked divergent financial cache, mismatching legacy OMS, or stale startup token refuse any writes",async()=>{
 for(const mutation of [f=>f.storage.set(prefix+P,JSON.stringify({...JSON.parse(base[P]),availableCash:999})),
   f=>f.storage.set(prefix+"activeBasketExecution",'{"stale":true}'),
   f=>f.storage.set(prefix+OMS_AUTHORITY,'{"orphan":true}')]){
   const f=fixture();removeFinancialCache(f);mutation(f);const before=[...f.storage];
   await assert.rejects(f.c.startup(owner,token));assert.deepEqual([...f.storage],before);assert.equal(posts(f),0);
 }
 const f=fixture();removeFinancialCache(f);
 await assert.rejects(f.c.startup(owner,"obsolete-token"),/SESSION_CHANGED/);assert.deepEqual(f.calls,[]);
});
test("startup bridge recovers funding journal first, then reads OMS; never retries a pending funding command",async()=>{
 const storage=new Map([["practiceServerFundingIntent","reserved"]]);const steps=[];
 let pending=true;
 const bridge=createPracticeOmsStartupFundingBridge({readExact:async k=>storage.get(k.slice(prefix.length))??null,
   assertOwner:async o=>assert.equal(o,owner),
   recoverFunding:async()=>{steps.push("recover");if(pending)return {pending:true};storage.clear();return {pending:false};},
   restoreOms:async()=>{steps.push("restore");return "restored";},readOms:async()=>steps.push("read")});
 await assert.rejects(bridge.startup(owner),/PENDING_FUNDING_REQUIRES_RECOVERY/);
 assert.deepEqual(steps,["recover"]);pending=false;
 assert.equal(await bridge.startup(owner),"restored");assert.deepEqual(steps,["recover","recover","restore"]);
 await bridge.beforeFunding(owner);assert.equal(steps.at(-1),"read");
 storage.set("practiceServerFundingIntent","reserved");await bridge.beforeFunding(owner);
 assert.equal(steps.filter(x=>x==="read").length,1);
});
test("simultaneous funding and OMS journals and legacy funding intent fail before either recovery authority",async()=>{
 for(const entries of [[["practiceServerFundingIntent","reserved"],["practiceOmsCacheSyncPending","reserved"]],
   [["practicePendingFundingIntent","legacy"]]]){
  const storage=new Map(entries);let calls=0;
  const bridge=createPracticeOmsStartupFundingBridge({readExact:async k=>storage.get(k.slice(prefix.length))??null,
   assertOwner:async()=>{},recoverFunding:async()=>{calls++;},restoreOms:async()=>{calls++;},readOms:async()=>{calls++;}});
  await assert.rejects(bridge.startup(owner));await assert.rejects(bridge.beforeFunding(owner));assert.equal(calls,0);
 }
});
test("funding coordinator checks OMS recovery journal under the common lock before network or cache writes",async()=>{
 const f=fixture(),calls=[],writes=[];
 const storage={getItem:k=>f.storage.get(k)??null,setItem:(k,v)=>{writes.push(k);f.storage.set(k,v);},
   removeItem:k=>{writes.push(k);f.storage.delete(k);}};
 const fund=createServerPracticeFundingCoordinator({apiUrl:"http://127.0.0.1:4000",
   readSession:async()=>({ownerId:owner,token}),getStorage:()=>storage,assertLocalWeb:()=>{},
   withLock:async(name,work)=>{assert.equal(name,"gatecep-practice-server-funding:"+owner);return work();},
   fetchImpl:async()=>{calls.push("network");throw Error("UNEXPECTED");},digestUtf8:async()=>""});
 f.storage.set(prefix+OMS_SYNC_PENDING,"pending");const before=[...f.storage];
 await assert.rejects(fund.recover(owner),/OMS_CACHE_RECOVERY_REQUIRED/);
 await assert.rejects(fund.submit({owner,operationId:"fund-new",type:"PRACTICE_DEPOSIT",amount:10}),/OMS_CACHE_RECOVERY_REQUIRED/);
 assert.deepEqual([...f.storage],before);assert.deepEqual(calls,[]);assert.deepEqual(writes,[]);
 f.storage.delete(prefix+OMS_SYNC_PENDING);f.storage.set(prefix+OMS_AUTHORITY,"present");
 await assert.rejects(fund.recover(owner),/OMS_ACTIVATION_REQUIRED/);assert.deepEqual(calls,[]);
});
test("funding preparatory OMS read cannot cross a changed token or REAL mode before acquiring the funding lock",async()=>{
 let s={ownerId:owner,token,role:"USER",productMode:"PRACTICE"},locks=0;
 const c=createServerPracticeFundingCoordinator({apiUrl:"http://127.0.0.1:4000",
   readSession:async()=>s,assertLocalWeb:()=>{},requirePracticeMode:()=>true,
   beforeFunding:async()=>{s={...s,token:"other"};},
   withLock:async()=>{locks++;throw Error("UNEXPECTED");}});
 await assert.rejects(c.recover(owner,token),/SESSION_CHANGED/);assert.equal(locks,0);
 s={ownerId:owner,token,role:"USER",productMode:"REAL"};
 await assert.rejects(c.recover(owner,token),/SESSION_CHANGED/);assert.equal(locks,0);
});
const dna={id:"DNA-"+owner,userId:owner,productScope:"PRACTICE",version:"1.0.0",goal:"WEALTH_GROWTH",
 timeHorizon:"3_5_YEARS",marketDrop:"WAIT",contribution:"MONTHLY",experience:"BEGINNER",amount:10000,
 riskProfile:"BALANCED",riskScore:50,confidenceScore:100,investorType:"Balanced Builder",recommendedStrategy:"Balanced"};
const blueprint={goal:dna.goal,investorType:dna.investorType,riskProfile:dna.riskProfile,strategy:dna.recommendedStrategy,allocation:{equity:60,cash:20,income:20}};
function restorerFor(f,enabled,missing=false,restoreOmsAtStartup=session=>f.c.startup(session.ownerId,session.token)){
 const calls=[];
 const restorer=createPracticeStartupRestorer({apiUrl:"http://127.0.0.1:4000",omsEnabled:()=>enabled,restoreOmsAtStartup,
   readSession:async()=>({ownerId:owner,token}),readExact:async k=>f.storage.get(k)??null,
   writeExact:async(k,v)=>f.storage.set(k,v),
   fetchImpl:async(url,opts)=>{
     calls.push([url,opts.method]);assert.ok(url.endsWith("/investor-dna/"+owner));
     return {status:missing?404:200,ok:!missing,json:async()=>missing?{ok:false,code:"PRACTICE_DNA_NOT_FOUND"}:{ok:true,dna,wealthBlueprint:blueprint}};
   }});
 return {run:()=>restorer.resolve({ownerId:owner,token},{firstName:"First",lastName:"Last",confirmFirstTime:true}),calls};
}
test("integrated startup reads DNA then exact OMS and financial cache, holds dashboard and does not enroll or execute",async()=>{
 const f=fixture();await f.execute(create);removeFinancialCache(f);
 const r=restorerFor(f,true);
 assert.deepEqual(await r.run(),{status:"PRACTICE_STATE_RESTORED_CONTEXT_HELD"});
 assert.equal(r.calls.length,1);assert.equal(r.calls[0][1],"GET");verifyPair(f);assert.equal(posts(f),0);
 assert.equal(JSON.parse(f.storage.get(prefix+"practiceDnaAuthority")).dna.id,dna.id);
 const off=restorerFor(f,false);await assert.rejects(off.run(),/OMS_ACTIVATION_REQUIRED/);assert.deepEqual(off.calls,[]);
 const missing=restorerFor(f,true,true);await assert.rejects(missing.run(),/DNA_AUTHORITY_MISSING/);
 assert.equal(missing.calls[0][1],"GET");
});
test("local investor context changes during combined restore prevent navigation and preserve the modified context",async()=>{
 const f=fixture();removeFinancialCache(f);
 const r=restorerFor(f,true,false,async()=>{const result=await f.c.startup(owner,token);
  f.storage.set(prefix+"investorProfile",'{"goal":"new"}');return result;});
 await assert.rejects(r.run(),/PRACTICE_LOCAL_STATE_CHANGED/);
 assert.equal(f.storage.get(prefix+"investorProfile"),'{"goal":"new"}');
 assert.equal(f.storage.has(prefix+"practiceDnaAuthority"),false);
});
