import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {createPracticeFundingCommand} from "../../src/modules/practice-state/practiceFundingCommand.js";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {restoreVerifiedPracticeState,commitMissingPracticeState} from "../../../mobile/src/features/investor/practiceStateStartupRestoration.js";

const owner="11111111-1111-4111-8111-111111111111", prefix="gatecep:"+owner+":";
const A="practiceStateAuthority", J="practiceStateRecoveryStarted", Q="practiceFundingCacheSyncPending";
const P="practicePortfolio", F="practiceFundingEvents";
const initial={
  [P]:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",ownerId:owner,
    productScope:"PRACTICE",availableCash:100,holdings:[{symbol:"ABC",quantity:7}],
    practiceRevision:13,practiceOperations:{},practiceSettlements:{},unknown:{keep:true}}),
  practiceSimulatedTrades:'[{"id":"old-trade"}]',
  [F]:'[{"id":"old-fund"}]',
  practiceExecutionHistory:'{"legacy":{"id":"exec"}}',
  practicePendingFundingIntent:null,practiceCorporateActionProjections:null
};
const stateOf=(snapshot,revision)=>({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,
  source:"LOCAL_UAT_LEGACY_BASELINE",stateRevision:revision,snapshot,sha256:practiceSnapshotDigest(owner,snapshot)});
const baseline=stateOf(initial,1);
let server=baseline;
const fund=createPracticeFundingCommand({
  mutate:async(_claim,calculate)=>{const snapshot=await calculate(server);
    server=stateOf(snapshot,server.stateRevision+1);return {changed:true,state:server};},
  read:async()=>server,assertEnabled:()=>{},clock:()=>new Date("2026-12-21T12:00:00.000Z")
});
for(const [operationId,type] of [["test-deposit","PRACTICE_DEPOSIT"],["test-withdrawal","PRACTICE_WITHDRAWAL"]]){
  await fund(owner,{operationId,type,amount:10,expectedRevision:server.stateRevision,expectedSha256:server.sha256});
}
const advanced=server;
function fixture({restored=true,reply=advanced,failKey,failRemove=false,withoutAuthority=false}={}){
  const marker=JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:1,
    sha256:baseline.sha256,restoredOnDevice:restored});
  const journal=JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:1,sha256:baseline.sha256});
  const local={...initial,[A]:withoutAuthority?null:marker,[J]:!withoutAuthority&&restored?journal:null,[Q]:null,
    investorProfile:'{"goals":["retain"]}',investorDNA:'{"keep":true}',wealthBlueprint:'{"keep":true}'};
  const storage=new Map(Object.entries(local).filter(([,v])=>v!==null).map(([k,v])=>[prefix+k,v]));
  const writes=[],calls=[];
  let target=reply, failAt=failKey, removeFails=failRemove, mutateOnRead, serverSession=true;
  const read=async()=>Object.fromEntries(Object.keys(local).map(k=>[k,storage.get(prefix+k)??null]));
  async function resolve(){
    const raw=await read();
    return restoreVerifiedPracticeState({ownerId:owner,token:"test-only",apiBase:"http://127.0.0.1:4000",raw,
      fetchImpl:async(url,options)=>{calls.push({url,method:options.method});mutateOnRead?.();return {
        status:200,ok:true,json:async()=>({ok:true,state:target})};},
      assertSession:async()=>{if(!serverSession) throw Error("SESSION_CHANGED");},
      readSnapshot:read,digestUtf8:async v=>createHash("sha256").update(v).digest("hex"),
      commitMissing:plan=>commitMissingPracticeState({
        getItem:k=>storage.get(k)??null,
        setItem:(k,v)=>{if(k===prefix+failAt) throw Error("MOCK_QUOTA");writes.push(k);storage.set(k,v);},
        removeItem:k=>{if(removeFails||k===prefix+failAt) throw Error("MOCK_QUOTA");writes.push(k);storage.delete(k);}
      },plan)});
  }
  return {storage,writes,calls,resolve,read,setReply:v=>target=v,allowWrites:()=>{failAt=null;removeFails=false;},
    onRead:fn=>mutateOnRead=fn,logout:()=>serverSession=false};
}
async function verified(f){
  const result=await f.read();
  for (const [k,v] of Object.entries(advanced.snapshot)) assert.equal(result[k],v);
  assert.equal(JSON.parse(result[A]).sha256,advanced.sha256);
  assert.equal(JSON.parse(result[A]).stateRevision,3);
  assert.equal(JSON.parse(result[A]).restoredOnDevice,true);
  assert.equal(JSON.parse(result[J]).stateRevision,3);
  assert.equal(result[Q],null);
  assert.equal(result.investorProfile,'{"goals":["retain"]}');
  assert.equal(result.investorDNA,'{"keep":true}');
  assert.equal(result.wealthBlueprint,'{"keep":true}');
}
test("verified server funding-only successor replaces exactly two financial cache records and holds dashboard",async()=>{
  const f=fixture();
  assert.deepEqual(await f.resolve(),{restoredOnDevice:true});
  await verified(f);
  assert.deepEqual(f.writes,[Q,P,F,J,A,Q].map(k=>prefix+k));
  assert.equal(f.calls.every(c=>c.method==="GET"),true);
});
test("original authoritative browser advances without shared investor context writes and becomes held",async()=>{
  const f=fixture({restored:false});
  assert.deepEqual(await f.resolve(),{restoredOnDevice:true});
  await verified(f);
});
test("same verified target after success is idempotent, with no financial cache writes",async()=>{
  const f=fixture();await f.resolve();const before=new Map(f.storage);f.writes.length=0;
  assert.deepEqual(await f.resolve(),{restoredOnDevice:true});
  assert.deepEqual(f.storage,before);assert.deepEqual(f.writes,[]);
});
test("local edits and unproven predecessor cannot be overwritten",async()=>{
  for(const [key,change] of [[P,JSON.stringify({...JSON.parse(initial[P]),availableCash:200})],
    ["practiceExecutionHistory",'{"new":true}'],[F,'[]']]){
    const f=fixture();f.storage.set(prefix+key,change);const before=new Map(f.storage);
    await assert.rejects(f.resolve(),/PRACTICE_STATE_FUNDING_SYNC_LOCAL_DIGEST_MISMATCH/);
    assert.deepEqual(f.storage,before);assert.deepEqual(f.writes,[]);
  }
});
test("no prior authority means stale browser remains untouched",async()=>{
  const f=fixture({withoutAuthority:true});const before=new Map(f.storage);
  await assert.rejects(f.resolve(),/PRACTICE_STATE_LOCAL_CONFLICT/);
  assert.deepEqual(f.storage,before);assert.deepEqual(f.writes,[]);
});
test("valid digest alone does not authorize altered holdings, history, forged evidence or inconsistent revision",async()=>{
  const sn=advanced.snapshot;
  const forged=JSON.parse(sn[F]);forged[0].affectsRealCash=true;
  for(const state of [
    stateOf({...sn,[P]:JSON.stringify({...JSON.parse(sn[P]),holdings:[]})},3),
    stateOf({...sn,practiceSimulatedTrades:'[]'},3),
    stateOf({...sn,[F]:JSON.stringify(forged)},3),
    stateOf(sn,4)
  ]){
    const f=fixture({reply:state});const before=new Map(f.storage);
    await assert.rejects(f.resolve(),/PRACTICE_STATE_FUNDING_SYNC_CONFLICT/);
    assert.deepEqual(f.storage,before);assert.equal(f.writes.length,0);
  }
});
test("wrong digest, foreign owner, REAL scope, and revision rollback fail before writes",async()=>{
  for(const reply of [{...advanced,sha256:"0".repeat(64)},{...advanced,ownerId:"different"},
    {...advanced,productScope:"REAL"},{...advanced,stateRevision:1}]){
    const f=fixture({reply});const before=new Map(f.storage);
    await assert.rejects(f.resolve(),/PRACTICE_STATE_/);
    assert.deepEqual(f.storage,before);assert.equal(f.writes.length,0);
  }
});
test("journal-first recovery resumes only the same validated target at every interrupted write",async()=>{
  for(const failKey of [P,F,J,A,Q]){
    const f=fixture({failKey});
    await assert.rejects(f.resolve(),/MOCK_QUOTA/);
    if(failKey!==Q) assert.ok(f.storage.has(prefix+Q));
    f.allowWrites();await f.resolve();await verified(f);
  }
});
test("interrupted update rejects changed target or independent local edit, preserving recovery journal",async()=>{
  for(const changedTarget of [true,false]){
    const f=fixture({failKey:F});await assert.rejects(f.resolve(),/MOCK_QUOTA/);
    f.allowWrites();
    if(changedTarget) f.setReply(stateOf(advanced.snapshot,4));
    else f.storage.set(prefix+P,JSON.stringify({...JSON.parse(initial[P]),availableCash:999}));
    const before=new Map(f.storage);
    await assert.rejects(f.resolve(),/PRACTICE_STATE_FUNDING_SYNC_/);
    assert.deepEqual(f.storage,before);assert.ok(f.storage.has(prefix+Q));
  }
});
test("concurrent local edit or auth session switch during GET prevents synchronization",async()=>{
  const f=fixture();f.onRead(()=>f.storage.set(prefix+"investorProfile",'{"changed":true}'));
  await assert.rejects(f.resolve(),/PRACTICE_LOCAL_STATE_CHANGED/);assert.equal(f.writes.length,0);
  const g=fixture();g.onRead(()=>g.logout());
  await assert.rejects(g.resolve(),/SESSION_CHANGED/);assert.equal(g.writes.length,0);
});

test("completion-marker commit with interrupted journal removal is safely resumed",async()=>{
  const f=fixture({failRemove:true});
  await assert.rejects(f.resolve(),/MOCK_QUOTA/);
  assert.equal(JSON.parse(f.storage.get(prefix+A)).stateRevision,3);
  assert.ok(f.storage.has(prefix+Q));
  f.allowWrites();await f.resolve();await verified(f);
});
