import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {createPracticeFundingCommand} from "../../src/modules/practice-state/practiceFundingCommand.js";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {createServerPracticeFundingCoordinator,SERVER_FUNDING_INTENT as Q} from "../../../mobile/src/features/investor/practiceServerFundingCoordinator.js";
const owner="11111111-1111-4111-8111-111111111111", prefix="gatecep:"+owner+":";
const P="practicePortfolio", F="practiceFundingEvents", A="practiceStateAuthority";
const token="test-only-token";
const base={
  [P]:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",ownerId:owner,
    productScope:"PRACTICE",availableCash:100,holdings:[{symbol:"ABC",quantity:7}],practiceRevision:15,
    practiceOperations:{},practiceSettlements:{}}),
  [F]:"[]",practiceSimulatedTrades:'[{"id":"old"}]',practiceExecutionHistory:'{"old":{"id":"old"}}',
  practicePendingFundingIntent:null,practiceCorporateActionProjections:null
};
const stateOf=(snapshot,revision)=>({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,
  source:"LOCAL_UAT_LEGACY_BASELINE",stateRevision:revision,snapshot,sha256:practiceSnapshotDigest(owner,snapshot)});
const initial=stateOf(base,3);
function fixture({apiUrl="http://127.0.0.1:4000",localWeb=true,hasAuthority=true}={}){
  let state=initial,session={ownerId:owner,token},mode="",failStorage=false;
  const storage=new Map(Object.entries(base).filter(([,v])=>v!==null).map(([k,v])=>[prefix+k,v]));
  if(hasAuthority)storage.set(prefix+A,JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,
    stateRevision:3,sha256:state.sha256,restoredOnDevice:true}));
  if(hasAuthority)storage.set(prefix+"practiceStateRecoveryStarted",JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:3,sha256:state.sha256}));
  storage.set(prefix+"investorProfile",'{"goal":"keep"}');
  const calls=[],writes=[];
  let commits=0,tail=Promise.resolve();
  const f=createPracticeFundingCommand({
    mutate:async(claim,calculate)=>{
      if(claim.expectedRevision!==state.stateRevision||claim.expectedSha256!==state.sha256){
        const e=Error("PRACTICE_STATE_STALE_REVISION");e.code=e.message;throw e;
      }
      const snapshot=await calculate(state);
      if(JSON.stringify(snapshot)===JSON.stringify(state.snapshot))return {changed:false,state};
      state=stateOf(snapshot,state.stateRevision+1);commits++;return {changed:true,state};
    },read:async()=>state,assertEnabled:()=>{},clock:()=>new Date("2026-12-21T12:00:00Z")
  });
  const reply=(status,data)=>({status,ok:status===200,json:async()=>data});
  const c=createServerPracticeFundingCoordinator({
    apiUrl,assertLocalWeb:()=>{if(!localWeb)throw Error("LOCAL_ONLY");},
    readSession:async()=>session,
    getStorage:()=>({getItem:k=>storage.get(k)??null,
      setItem:(k,v)=>{if(failStorage&&k===prefix+Q)throw Error("QUOTA");writes.push(k);storage.set(k,v);},
      removeItem:k=>{writes.push(k);storage.delete(k);}}),
    withLock:(name,work)=>{assert.equal(name,"gatecep-practice-server-funding:"+owner);
      const result=tail.then(work);tail=result.catch(()=>{});return result;},
    digestUtf8:async value=>createHash("sha256").update(value).digest("hex"),
    fetchImpl:async(url,options)=>{
      assert.equal(options.headers.Authorization,"Bearer "+token);
      assert.equal(options.redirect,"error");assert.equal(options.cache,"no-store");
      assert.equal(url,"http://127.0.0.1:4000/investor-dna/"+owner+"/practice-state"+(options.method==="POST"?"/funding":""));
      calls.push({method:options.method,body:options.body?JSON.parse(options.body):null});
      if(options.method==="GET"){
        if(mode==="unavailable")return reply(503,{ok:false});
        if(mode==="badDigest")return reply(200,{ok:true,state:{...state,sha256:"0".repeat(64)}});
        return reply(200,{ok:true,state});
      }
      assert.ok(storage.has(prefix+Q),"intent must exist before POST");
      if(mode==="lostBefore")throw Error("NETWORK");
      if(mode==="held")return reply(503,{ok:false,code:"PRACTICE_STATE_MUTATION_LOCAL_ONLY"});
      try{
        const result=await f(owner,JSON.parse(options.body));
        if(mode==="lostAfter")throw Error("NETWORK");
        if(mode==="switchAfter"){session={ownerId:owner,token:"new-token"};}
        if(mode==="badResult")return reply(200,{ok:true,...result,result:{...result.result,verified:false}});
        return reply(200,{ok:true,...result});
      }catch(e){if(e.code==="PRACTICE_STATE_STALE_REVISION"||e.code==="INSUFFICIENT_PRACTICE_CASH")
        return reply(409,{ok:false,code:e.code});throw e;}
    }
  });
  const cmd=(id="fund-new",type="PRACTICE_DEPOSIT",amount=10)=>({owner,operationId:id,type,amount});
  return {c,cmd,storage,calls,writes,getState:()=>state,getCommits:()=>commits,setMode:v=>mode=v,
    failStorage:()=>failStorage=true,
    restoreSession:()=>session={ownerId:owner,token},
    external:async()=>f(owner,{operationId:"other-fund",type:"PRACTICE_DEPOSIT",amount:1,
      expectedRevision:state.stateRevision,expectedSha256:state.sha256})};
}
const posts=f=>f.calls.filter(c=>c.method==="POST");
function verify(f,revision,cash){
  const state=f.getState();
  assert.equal(state.stateRevision,revision);
  assert.equal(JSON.parse(state.snapshot[P]).availableCash,cash);
  for(const [k,v] of Object.entries(state.snapshot))assert.equal(f.storage.get(prefix+k)??null,v);
  assert.equal(JSON.parse(f.storage.get(prefix+A)).sha256,state.sha256);
  assert.equal(f.storage.has(prefix+Q),false);
  assert.equal(f.storage.get(prefix+"investorProfile"),'{"goal":"keep"}');
}
test("existing Funds contracts use server deposit then withdrawal, verified GET and latest cash",async()=>{
  const f=fixture();
  assert.deepEqual(await f.c.recover(owner),{pending:false,availableCash:100,recoveredCount:0});
  const d=await f.c.submit(f.cmd());assert.equal(d.verified,true);assert.equal(d.availableCash,110);
  const w=await f.c.submit(f.cmd("fund-withdraw","PRACTICE_WITHDRAWAL"));assert.equal(w.verified,true);
  verify(f,5,100);assert.equal(f.getCommits(),2);
  assert.deepEqual(posts(f).map(x=>Object.keys(x.body)),Array(2).fill(["operationId","type","amount","expectedRevision","expectedSha256"]));
  assert.equal(posts(f)[0].body.expectedRevision,3);assert.equal(posts(f)[1].body.expectedRevision,4);
});
test("lost post response after commit: GET recovers same event without retry or duplication",async()=>{
  const f=fixture();f.setMode("lostAfter");await assert.rejects(f.c.submit(f.cmd()),/NETWORK/);
  assert.equal(f.getCommits(),1);assert.ok(f.storage.has(prefix+Q));
  f.setMode("");const r=await f.c.recover(owner);assert.equal(r.recovered,true);assert.equal(r.availableCash,110);
  verify(f,4,110);assert.equal(posts(f).length,1);
});
test("lost precommit response: recover never posts; explicit retry uses identical command and digest",async()=>{
  const f=fixture();f.setMode("lostBefore");await assert.rejects(f.c.submit(f.cmd()),/NETWORK/);
  const first=posts(f)[0].body;assert.equal(f.getCommits(),0);
  f.setMode("");const r=await f.c.recover(owner);assert.equal(r.pending,true);assert.equal(posts(f).length,1);
  await assert.rejects(f.c.submit(f.cmd("different")),/REQUIRES_RECOVERY/);
  const done=await f.c.retry(owner);assert.equal(done.verified,true);
  assert.deepEqual(posts(f)[1].body,first);verify(f,4,110);
});
test("different committed funding while intent is pending never rebases stale command",async()=>{
  const f=fixture();f.setMode("lostBefore");await assert.rejects(f.c.submit(f.cmd()),/NETWORK/);
  f.setMode("");await f.external();const r=await f.c.recover(owner);assert.equal(r.pending,true);
  await assert.rejects(f.c.retry(owner),/PRACTICE_STATE_STALE_REVISION/);
  assert.equal(posts(f).length,1);verify(f,4,101);
});
test("existing operation ID and insufficient withdrawal rejected before intent or POST",async()=>{
  const f=fixture();await f.c.submit(f.cmd());const count=posts(f).length;
  await assert.rejects(f.c.submit(f.cmd()),/PRACTICE_OPERATION_CONFLICT/);
  await assert.rejects(f.c.submit(f.cmd("big","PRACTICE_WITHDRAWAL",999)),/INSUFFICIENT/);
  assert.equal(posts(f).length,count);verify(f,4,110);
});
test("held backend preserves uncertain intent, never invokes local funding rules",async()=>{
  const f=fixture();f.setMode("held");await assert.rejects(f.c.submit(f.cmd()),/WRITE_UNCONFIRMED/);
  assert.equal(f.getCommits(),0);assert.ok(f.storage.has(prefix+Q));
  assert.equal(f.storage.get(prefix+P),base[P]);assert.equal(f.storage.get(prefix+F),base[F]);
});
test("malformed successful response cannot advance cache; subsequent GET verifies actual committed result",async()=>{
  const f=fixture();f.setMode("badResult");await assert.rejects(f.c.submit(f.cmd()),/WRITE_UNCONFIRMED/);
  assert.equal(f.storage.get(prefix+P),base[P]);assert.ok(f.storage.has(prefix+Q));
  f.setMode("");assert.equal((await f.c.recover(owner)).recovered,true);verify(f,4,110);
});
test("auth switch after commit retains intent and previous cache until same owner authenticates",async()=>{
  const f=fixture();f.setMode("switchAfter");await assert.rejects(f.c.submit(f.cmd()),/SESSION_CHANGED/);
  assert.equal(f.getCommits(),1);assert.ok(f.storage.has(prefix+Q));assert.equal(f.storage.get(prefix+P),base[P]);
  f.restoreSession();f.setMode("");await f.c.recover(owner);verify(f,4,110);
});
test("missing authority, legacy pending intent, server outage, invalid digest and local conflict deny new funding",async()=>{
  for(const mode of ["missing","legacy","unavailable","badDigest","edit"]){
    const f=fixture({hasAuthority:mode!=="missing"});
    if(mode==="legacy")f.storage.set(prefix+"practicePendingFundingIntent",'{"pending":true}');
    if(mode==="edit")f.storage.set(prefix+P,JSON.stringify({...JSON.parse(base[P]),availableCash:999}));
    f.setMode(mode);const before=new Map(f.storage);
    await assert.rejects(f.c.submit(f.cmd()),/PRACTICE_(SERVER|STATE)_/);
    assert.equal(posts(f).length,0);assert.deepEqual(f.storage,before);
  }
});
test("nonlocal URL or nonlocal web origin denied before any request",async()=>{
  for(const f of [fixture({apiUrl:"https://example.com"}),fixture({localWeb:false})]){
    await assert.rejects(f.c.submit(f.cmd()),/LOCAL_ONLY/);assert.equal(f.calls.length,0);
    assert.equal(f.writes.length,0);
  }
});
test("journal reservation failure never sends POST",async()=>{
  const f=fixture();f.failStorage();await assert.rejects(f.c.submit(f.cmd()),/QUOTA/);
  assert.equal(posts(f).length,0);verify(f,3,100);
});
test("concurrent submit requests serialize and never duplicate the same id",async()=>{
  const f=fixture();const results=await Promise.allSettled([f.c.submit(f.cmd()),f.c.submit(f.cmd())]);
  assert.deepEqual(results.map(x=>x.status),["fulfilled","rejected"]);
  assert.equal(posts(f).length,1);verify(f,4,110);
});
test("invalid stored intent and unknown owner fail closed without POST",async()=>{
  const f=fixture();f.storage.set(prefix+Q,'{"bad":true}');
  await assert.rejects(f.c.recover(owner),/INTENT_INVALID/);
  await assert.rejects(f.c.submit({...f.cmd(),owner:"other"}),/OWNER_REQUIRED/);
  assert.equal(f.calls.length,0);
});
