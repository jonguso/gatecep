import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { commitMissingPracticeState } from "../../../mobile/src/features/investor/practiceStateStartupRestoration.js";
import { practiceSnapshotDigest } from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import { createPracticeStartupRestorer } from "../../../mobile/src/features/investor/practiceStartupRestoration.js";
const owner="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
const prefix="gatecep:"+owner+":";
const token="mock-token";
const session={ownerId:owner,token};
const identity={firstName:"First",lastName:"Last"};
const input={goal:"WEALTH_GROWTH",timeHorizon:"3_5_YEARS",marketDrop:"WAIT",contribution:"MONTHLY",experience:"BEGINNER",amount:10000};
const dna={...input,version:"1.0.0",riskProfile:"BALANCED",riskScore:50,confidenceScore:100,
  investorType:"Balanced Builder",recommendedStrategy:"BALANCED Balanced Builder",
  id:"DNA-"+owner,userId:owner,productScope:"PRACTICE"};
const blueprint={goal:dna.goal,investorType:dna.investorType,riskProfile:dna.riskProfile,
  strategy:dna.recommendedStrategy,allocation:{equity:60,cash:20,income:20}};
const missing={status:404,data:{ok:false,code:"PRACTICE_DNA_NOT_FOUND"}};
const found={status:200,data:{ok:true,dna,wealthBlueprint:blueprint}};
const portfolio={status:"ACTIVE",ownerId:owner,availableCash:123,holdings:[{symbol:"ABC",quantity:1}],practiceRevision:12};
function fixture({reply=found,local={},apiUrl="http://localhost:4000",onRequest,stateReply={status:404,data:{ok:false,code:"PRACTICE_STATE_NOT_FOUND"}},onStateRequest,failStorageKey}={}) {
  const state=new Map(Object.entries(local).map(([key,value])=>[prefix+key,JSON.stringify(value)]));
  const writes=[],calls=[];
  let current={...session,aliases:["legacy-user"]};
  const restorer=createPracticeStartupRestorer({
    apiUrl,readSession:async()=>current,
    readExact:async key=>state.get(key)??null,
    writeExact:async(key,value)=>{writes.push([key,value]);state.set(key,value);},
    digestUtf8:async value=>createHash("sha256").update(value,"utf8").digest("hex"),
    commitMissing:plan=>commitMissingPracticeState({
      getItem:key=>state.get(key)??null,
      setItem:(key,value)=>{
        if (key===prefix+failStorageKey) throw Error("mock storage quota");
        writes.push([key,value]);state.set(key,value);
      }
    },plan),
    fetchImpl:async(url,options)=>{
      calls.push({url,...options});
      const result=url.endsWith("/practice-state") ? (onStateRequest ? await onStateRequest({state,setSession:value=>{current=value;}}) : stateReply) : onRequest ? await onRequest(options,{state,setSession:value=>{current=value;}}) :
        options.method==="GET" ? reply : {...found,status:201};
      return {status:result.status,ok:result.status>=200&&result.status<300,json:async()=>result.data};
    }
  });
  return {state,writes,calls,run:options=>restorer.resolve(session,{...identity,...options}),restorer};
}
const legacy={...dna}; delete legacy.productScope;
const oldProfile={...identity,goals:[{name:"Preserve",targetAmount:2500}],
  investorDNA:legacy,profile:{customerPath:"DEMO_INVESTOR",questionnaireCompleted:true,dna:legacy}};
const original={investorProfile:oldProfile,investorDNA:legacy,wealthBlueprint:blueprint,practicePortfolio:portfolio,
  practiceSimulatedTrades:[{id:"trade"}],practiceFundingEvents:[{id:"fund"}],onboardingCompleted:true};

test("original browser enrolls only its proven Practice questionnaire and preserves all legacy financial and goal records",async()=>{
  const f=fixture({reply:missing,local:original});
  const before=new Map(f.state);
  assert.deepEqual(await f.run(),{status:"DASHBOARD_READY"});
  assert.deepEqual(f.calls.map(c=>c.method),["GET","POST","GET"]);
  assert.deepEqual(JSON.parse(f.calls[1].body),input);
  assert.equal(f.calls[1].headers.Authorization,"Bearer "+token);
  assert.equal(f.writes.length,1);
  assert.equal(f.writes[0][0],prefix+"practiceDnaAuthority");
  for (const [key,value] of before) assert.equal(f.state.get(key),value);
});
test("server DNA on a fresh device is restored in a Practice-only cache, never routed to starter",async()=>{
  const f=fixture();
  assert.deepEqual(await f.run(),{status:"PRACTICE_PORTFOLIO_RESTORATION_REQUIRED"});
  assert.deepEqual(JSON.parse(f.state.get(prefix+"practiceDnaAuthority")),{dna,wealthBlueprint:blueprint});
  assert.equal(f.writes.length,1);
  assert.equal(f.state.has(prefix+"investorDNA"),false);
  assert.equal(f.state.has(prefix+"practicePortfolio"),false);
  assert.deepEqual(f.calls.map(c=>c.method),["GET","GET"]);
});
test("existing local portfolio and matching server DNA retain dashboard path, including cash-only portfolio",async()=>{
  const f=fixture({local:{...original,practicePortfolio:{status:"ACTIVE",availableCash:100}}});
  assert.equal((await f.run()).status,"DASHBOARD_READY");
  assert.deepEqual(f.calls.map(c=>c.method),["GET","GET"]);
  assert.equal(f.writes[0][0],prefix+"practiceDnaAuthority");
});
test("empty confirmed server state requires explicit first-time confirmation; no automatic onboarding",async()=>{
  const f=fixture({reply:missing,local:{investorProfile:identity,practiceSimulatedTrades:[],practiceFundingEvents:[],
    questionnaireCompleted:false,onboardingCompleted:false}});
  assert.equal((await f.run()).status,"FIRST_TIME_CONFIRMATION_REQUIRED");
  assert.equal(f.writes.length,0);
  assert.equal((await f.run({confirmFirstTime:true})).status,"FIRST_TIME_CONFIRMED");
  assert.equal(f.writes.length,1);
  assert.equal(f.writes[0][0],prefix+"investorProfile");
  assert.equal(f.calls.every(c=>c.method==="GET"),true);
});
test("known previous state without server or local DNA is recovery, even with first-time confirmation",async()=>{
  for (const local of [{practicePortfolio:portfolio},{onboardingCompleted:true},{practiceFundingEvents:[{id:1}]},
      {practiceDnaAuthority:{dna,wealthBlueprint:blueprint}},{investorProfile:{goals:[{targetAmount:1}]}}]) {
    const f=fixture({reply:missing,local});
    await assert.rejects(f.run({confirmFirstTime:true}),/PRACTICE_DNA_RECOVERY_REQUIRED/);
    assert.equal(f.writes.length,0);
    assert.equal(f.calls.length,1);
  }
});
test("network, invalid route and old unclassified 404 never initiate onboarding",async()=>{
  for (const reply of [{status:503,data:{ok:false}},{status:401,data:{ok:false}},
      {status:404,data:{ok:false,error:"Route not found"}},{status:404,data:{ok:true,code:"PRACTICE_DNA_NOT_FOUND"}}]) {
    const f=fixture({reply,local:original});
    await assert.rejects(f.run(),/PRACTICE_DNA_UNAVAILABLE/);
    assert.equal(f.writes.length,0);
    assert.equal(f.calls.length,1);
  }
  const f=fixture({onRequest:()=>{throw Error("network");}});
  await assert.rejects(f.run(),/network/);
  assert.equal(f.writes.length,0);
});
test("wrong-owner, REAL and unproven legacy DNA cannot be adopted without server confirmation",async()=>{
  for (const invalid of [{...legacy,userId:other},{...legacy,productScope:"REAL"}]) {
    const f=fixture({reply:missing,local:{...original,investorDNA:invalid}});
    await assert.rejects(f.run(),/PRACTICE_DNA_OWNER_SCOPE_UNVERIFIED/);
    assert.equal(f.calls.length,0);
    assert.equal(f.writes.length,0);
  }
  const f=fixture({reply:missing,local:{investorDNA:legacy}});
  await assert.rejects(f.run(),/PRACTICE_DNA_OWNER_SCOPE_UNVERIFIED/);
  assert.deepEqual(f.calls.map(c=>c.method),["GET"]);
  assert.equal(f.writes.length,0);
});
test("server scope mismatch and conflicting first-create race preserve the old cache",async()=>{
  const bad=fixture({reply:{...found,data:{...found.data,dna:{...dna,productScope:"REAL"}}}});
  await assert.rejects(bad.run(),/PRACTICE_DNA_OWNER_SCOPE_UNVERIFIED/);
  assert.equal(bad.writes.length,0);
  const diff={...dna,goal:"RETIREMENT"};
  const race=fixture({local:original,onRequest:opts=>opts.method==="GET"?missing:
    {...found,data:{...found.data,dna:diff,wealthBlueprint:{...blueprint,goal:diff.goal}}}});
  await assert.rejects(race.run(),/PRACTICE_DNA_CONFLICT/);
  assert.equal(race.writes.length,0);
});
test("disappeared server authority does not recreate DNA from a stale browser",async()=>{
  const f=fixture({reply:missing,local:{...original,practiceDnaAuthority:{dna,wealthBlueprint:blueprint}}});
  await assert.rejects(f.run(),/PRACTICE_DNA_AUTHORITY_MISSING/);
  assert.equal(f.calls.length,1);
  assert.equal(f.writes.length,0);
});
test("session switch during request prevents local writes and subsequent request",async()=>{
  const f=fixture({local:original,onRequest:(opts,{setSession})=>{
    setSession({ownerId:other,token:"other-token"});return missing;
  }});
  await assert.rejects(f.run(),/PRACTICE_STARTUP_SESSION_CHANGED/);
  assert.equal(f.writes.length,0);
  assert.equal(f.calls.length,1);
});
test("nonlocal API is rejected before sending a bearer token; local state changes are not overwritten",async()=>{
  const f=fixture({apiUrl:"https://production.example"});
  await assert.rejects(f.run(),/PRACTICE_DNA_LOCAL_API_REQUIRED/);
  assert.equal(f.calls.length,0);
  const race=fixture({local:original,onRequest:(opts,{state})=>{
    state.set(prefix+"practicePortfolio",JSON.stringify({...portfolio,practiceRevision:13}));return found;
  }});
  await assert.rejects(race.run(),/PRACTICE_LOCAL_STATE_CHANGED/);
  assert.equal(race.writes.length,0);
});
test("older username namespace is evidence for recovery, never copied or submitted",async()=>{
  const f=fixture({reply:missing});
  f.state.set("gatecep:legacy-user:practicePortfolio",JSON.stringify(portfolio));
  await assert.rejects(f.run({confirmFirstTime:true}),/PRACTICE_DNA_RECOVERY_REQUIRED/);
  assert.equal(f.calls.length,1);
  assert.equal(f.writes.length,0);
});
test("startup uses existing protected admin check and only verified starter or questionnaire status; returning POST is guarded",()=>{
  const index=fs.readFileSync(new URL("../../../mobile/app/index.js",import.meta.url),"utf8");
  const welcome=fs.readFileSync(new URL("../../../mobile/src/features/welcome/hooks/useWelcomeJourney.js",import.meta.url),"utf8");
  assert.match(index,/await loadAdminOverview\(accessToken\)/);
  assert.ok(index.indexOf('router.replace("/admin")')<index.indexOf("await restorePracticeStartup("));
  assert.equal((index.match(/router\.replace\("\/starter-plan"\)/g)||[]).length,1);
  assert.match(index,/if \(result\.status === "FIRST_TIME_STARTER_REQUIRED"\) \{\s*router\.replace\("\/starter-plan"\);\s*return;\s*\}/);
  assert.ok(index.indexOf("await verifyPracticeStartupSession(session)")<index.indexOf('router.replace("/starter-plan")'));
  assert.match(index,/if \(result\.status === "FIRST_TIME_CONFIRMED"\)/);
  assert.match(index,/await verifyPracticeStartupSession\(session\)/);
  assert.ok(welcome.indexOf("if (data?.created === false)")<welcome.indexOf('await userSetItem('));
});

// Actual legacy browser shape observed during functional local UAT:
// two matching unclassified owner-bound records, no nested Welcome markers,
// and an existing practice portfolio. The API already has the scoped DNA.
const historical={...original,investorProfile:{...identity,goals:oldProfile.goals,investorDNA:legacy}};
test("server-confirmed historical DNA without Welcome markers restores the existing portfolio without enrollment",async()=>{
  const f=fixture({local:historical});
  const before=new Map(f.state);
  assert.deepEqual(await f.run(),{status:"DASHBOARD_READY"});
  assert.deepEqual(f.calls.map(c=>c.method),["GET","GET"]);
  assert.equal(f.writes.length,1);
  assert.equal(f.writes[0][0],prefix+"practiceDnaAuthority");
  assert.deepEqual(JSON.parse(f.writes[0][1]),{dna,wealthBlueprint:blueprint});
  for (const [key,value] of before) assert.equal(f.state.get(key),value);
});
test("unconfirmed historical DNA never creates or resets even with existing portfolio and first-time confirmation",async()=>{
  for (const local of [historical,{...historical,investorDNA:dna}]) {
    const f=fixture({reply:missing,local});
    await assert.rejects(f.run({confirmFirstTime:true}),/PRACTICE_DNA_OWNER_SCOPE_UNVERIFIED/);
    assert.deepEqual(f.calls.map(c=>c.method),["GET"]);
    assert.equal(f.writes.length,0);
  }
});
test("historical local DNA disagreement with the authoritative server stops without changing local records",async()=>{
  for (const change of [{goal:"RETIREMENT"},{confidenceScore:99},{amount:20000}]) {
    const conflicting={...legacy,...change};
    const local={...historical,investorDNA:conflicting,investorProfile:{...historical.investorProfile,investorDNA:conflicting}};
    const f=fixture({local});
    const before=new Map(f.state);
    await assert.rejects(f.run(),/PRACTICE_DNA_CONFLICT/);
    assert.deepEqual(f.calls.map(c=>c.method),["GET"]);
    assert.equal(f.writes.length,0);
    assert.deepEqual(f.state,before);
  }
});
test("existing server record never authorizes local REAL DNA, foreign owners or invalid identifiers",async()=>{
  for (const invalid of [{...legacy,productScope:"REAL"},{...legacy,product_scope:"REAL"},
    {...legacy,userId:other},{...legacy,id:"DNA-"+other},{...legacy,version:"2.0.0"}]) {
    const f=fixture({local:{...historical,investorDNA:invalid}});
    await assert.rejects(f.run(),/PRACTICE_DNA_OWNER_SCOPE_UNVERIFIED/);
    assert.equal(f.calls.length,0);
    assert.equal(f.writes.length,0);
  }
});
test("authentication failure and service unavailability never recover historical DNA without server proof",async()=>{
  for (const reply of [{status:401,data:{ok:false}},{status:403,data:{ok:false}},
    {status:503,data:{ok:false,code:"PRACTICE_DNA_UNAVAILABLE"}}]) {
    const f=fixture({reply,local:historical});
    await assert.rejects(f.run(),/PRACTICE_DNA_UNAVAILABLE/);
    assert.deepEqual(f.calls.map(c=>c.method),["GET"]);
    assert.equal(f.writes.length,0);
  }
});

const bundle={
  practicePortfolio:JSON.stringify({...portfolio,type:"GATECEP_PRACTICE_PORTFOLIO"}),
  practiceSimulatedTrades:'[{"id":"trade"}]',
  practiceFundingEvents:'[{"id":"fund"}]',
  practiceExecutionHistory:'{"execution":{"id":"execution"}}',
  practicePendingFundingIntent:null,
  practiceCorporateActionProjections:null
};
const stateRecord=(snapshot=bundle)=>({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,
  stateRevision:1,source:"LOCAL_UAT_LEGACY_BASELINE",snapshot,sha256:practiceSnapshotDigest(owner,snapshot)});
const stateFound={status:200,data:{ok:true,state:stateRecord()}};
const localBundle=Object.fromEntries(Object.entries(bundle).filter(([,value])=>value!==null).map(([k,v])=>[k,JSON.parse(v)]));

test("fresh authenticated browser recovers exact six-record snapshot and holds dashboard until scoped context and writers are ready",async()=>{
  const f=fixture({stateReply:stateFound});
  assert.deepEqual(await f.run(),{status:"PRACTICE_STATE_RESTORED_CONTEXT_HELD"});
  assert.deepEqual(f.calls.map(c=>c.method),["GET","GET"]);
  assert.match(f.calls[1].url,/\/investor-dna\/[^/]+\/practice-state$/);
  assert.equal(f.calls[1].headers.Authorization,"Bearer "+token);
  assert.equal(f.calls[1].cache,"no-store");
  assert.equal(f.calls[1].redirect,"error");
  for (const [key,value] of Object.entries(bundle)) assert.equal(f.state.get(prefix+key)??null,value);
  const marker=JSON.parse(f.state.get(prefix+"practiceStateAuthority"));
  assert.equal(marker.sha256,stateFound.data.state.sha256);
  assert.equal(marker.restoredOnDevice,true);
  assert.equal(f.writes.at(-2)[0],prefix+"practiceStateAuthority");
  for (const key of ["investorDNA","wealthBlueprint","investorProfile","practicePortfolioCreated","questionnaireCompleted","onboardingCompleted"])
    assert.equal(f.state.has(prefix+key),false);
  const before=new Map(f.state);
  const writesBefore=f.writes.length;
  assert.equal((await f.run()).status,"PRACTICE_STATE_RESTORED_CONTEXT_HELD");
  assert.deepEqual(f.state,before);
  assert.equal(f.writes.length,writesBefore+1); // existing scoped DNA refresh only
});

test("original exact complete browser retains dashboard path without modifying existing records",async()=>{
  const f=fixture({stateReply:stateFound,local:{...historical,...localBundle}});
  const initial=new Map(f.state);
  assert.equal((await f.run()).status,"DASHBOARD_READY");
  for (const [key,value] of initial) assert.equal(f.state.get(key),value);
  assert.equal(JSON.parse(f.state.get(prefix+"practiceStateAuthority")).restoredOnDevice,false);
  assert.equal(f.state.has(prefix+"practiceStateRecoveryStarted"),false);
});

test("local portfolio or any history conflict denies before every cache write",async()=>{
  for(const local of [
    {practicePortfolio:{...localBundle.practicePortfolio,practiceRevision:99}},
    {practiceExecutionHistory:{unrelated:{id:"new"}}},
    {practicePendingFundingIntent:{pending:true}}
  ]) {
    const f=fixture({local,stateReply:stateFound});
    const before=new Map(f.state);
    await assert.rejects(f.run(),/PRACTICE_STATE_LOCAL_CONFLICT/);
    assert.deepEqual(f.state,before);
    assert.equal(f.writes.length,0);
  }
});

test("foreign owner, REAL scope, digest mismatch, absent key and invalid JSON deny without writing",async()=>{
  const record=stateFound.data.state;
  const omit={...bundle};delete omit.practiceExecutionHistory;
  for (const state of [
    {...record,ownerId:other},{...record,productScope:"REAL"},{...record,sha256:"0".repeat(64)},
    {...record,snapshot:omit},{...record,snapshot:{...bundle,practiceExecutionHistory:"not-json"}},
    {...record,snapshot:{...bundle,practiceExecutionHistory:'{"ownerId":"'+other+'"}'}}
  ]) {
    const f=fixture({stateReply:{status:200,data:{ok:true,state}}});
    await assert.rejects(f.run(),/PRACTICE_STATE_/);
    assert.equal(f.writes.length,0);
  }
});

test("state outages, unexpected 404 and disappeared prior snapshot never trigger starter or overwrite cache",async()=>{
  for (const stateReply of [
    {status:503,data:{ok:false,code:"PRACTICE_STATE_UNAVAILABLE"}},
    {status:403,data:{ok:false}},
    {status:404,data:{ok:false,error:"Route not found"}}
  ]) {
    const f=fixture({stateReply});
    await assert.rejects(f.run({confirmFirstTime:true}),/PRACTICE_STATE_UNAVAILABLE/);
    assert.equal(f.writes.length,0);
  }
  const f=fixture({local:{practiceStateAuthority:{ownerId:owner,productScope:"PRACTICE"}}});
  await assert.rejects(f.run(),/PRACTICE_STATE_AUTHORITY_MISSING/);
  assert.equal(f.writes.length,0);
});

test("state request session changes and concurrent local edits are rejected before cache writes",async()=>{
  const switched=fixture({onStateRequest:({setSession})=>{
    setSession({ownerId:other,token:"other-token"});return stateFound;
  }});
  await assert.rejects(switched.run(),/PRACTICE_STARTUP_SESSION_CHANGED/);
  assert.equal(switched.writes.length,0);
  const race=fixture({onStateRequest:({state})=>{
    state.set(prefix+"practiceExecutionHistory",'{"other":{}}');return stateFound;
  }});
  await assert.rejects(race.run(),/PRACTICE_LOCAL_STATE_CHANGED/);
  assert.equal(race.writes.length,0);
});

test("interrupted hydration retains retry guard and verified records, never granting dashboard",async()=>{
  const f=fixture({stateReply:stateFound,local:{investorDNA:dna},failStorageKey:"practiceStateAuthority"});
  await assert.rejects(f.run(),/mock storage quota/);
  assert.ok(f.state.has(prefix+"practiceStateRecoveryStarted"));
  assert.equal(f.state.has(prefix+"practiceStateAuthority"),false);
  const retry=fixture({stateReply:stateFound,local:Object.fromEntries(
    [...f.state].map(([key,value])=>[key.slice(prefix.length),JSON.parse(value)]))});
  assert.equal((await retry.run()).status,"PRACTICE_STATE_RESTORED_CONTEXT_HELD");
  assert.equal(JSON.parse(retry.state.get(prefix+"practiceStateAuthority")).restoredOnDevice,true);
});

test("startup runtime wires verified cache restoration and only the original-ready status navigates",()=>{
  const runtime=fs.readFileSync(new URL("../../../mobile/src/features/investor/practiceStartupRuntime.js",import.meta.url),"utf8");
  const index=fs.readFileSync(new URL("../../../mobile/app/index.js",import.meta.url),"utf8");
  assert.match(runtime,/globalThis\.crypto\.subtle\.digest\("SHA-256"/);
  assert.match(runtime,/commitMissingPracticeState\(globalThis\.localStorage,plan\)/);
  assert.match(index,/PRACTICE_STATE_RESTORED_CONTEXT_HELD:/);
  assert.ok(index.indexOf('if (result.status !== "DASHBOARD_READY")')<index.indexOf('router.replace("/(tabs)/dashboard")'));
});
