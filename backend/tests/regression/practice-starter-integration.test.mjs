import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import {projectVerifiedPracticeStarterQuotes} from "../../src/modules/practice-state/practiceStarterQuoteAdapter.js";
import {buildPracticeStarterPreview} from "../../src/modules/practice-state/practiceStarterAllocation.candidate.js";
import {createPracticeStartupRestorer} from "../../../mobile/src/features/investor/practiceStartupRestoration.js";
import {createPracticeStarterClient,validateStarterStatus} from "../../../mobile/src/features/investor/practiceStarterClient.js";
import {classifyRealRequestPath} from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";
const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const session={ownerId:owner,token:"mock"};
const identity={firstName:"Test",lastName:"Investor"};
const dna={id:"DNA-"+owner,userId:owner,productScope:"PRACTICE",version:"1.0.0",
  goal:"WEALTH_GROWTH",timeHorizon:"10_PLUS_YEARS",marketDrop:"BUY_MORE",contribution:"MONTHLY",
  experience:"ADVANCED",amount:25000,riskProfile:"AGGRESSIVE",riskScore:95,confidenceScore:100,
  investorType:"Growth Seeker",recommendedStrategy:"AGGRESSIVE Growth Seeker",updatedAt:"2026-12-23T00:00:00.000Z"};
const wealthBlueprint={goal:dna.goal,investorType:dna.investorType,riskProfile:dna.riskProfile,
  strategy:dna.recommendedStrategy,allocation:{equity:85,cash:10,income:5}};
const cache={provider:"LOCAL_VERIFIED_EOD",valuationEligible:true,marketDate:"2026-12-22",count:5,
  data:[["SCOM",32.5],["KEGN",10],["EQTY",93.5],["EABL",273.5],["COOP",36.3]].map(([symbol,price])=>({symbol,price}))};
const plan=buildPracticeStarterPreview(owner,{dna,wealthBlueprint},projectVerifiedPracticeStarterQuotes(cache));
const welcome={ok:true,ownerId:owner,productScope:"PRACTICE",status:"WELCOME_REQUIRED"};
const preview={ok:true,ownerId:owner,productScope:"PRACTICE",status:"STARTER_REQUIRED",plan};
const ready={ok:true,ownerId:owner,productScope:"PRACTICE",status:"READY",created:false,stateRevision:1,omsRevision:1};
const response=(data,status=200)=>({status,ok:status>=200&&status<300,json:async()=>structuredClone(data)});
const found={ok:true,dna,wealthBlueprint};
const noDna={ok:false,code:"PRACTICE_DNA_NOT_FOUND"};
const prefix="gatecep:"+owner+":";
function restoreFixture({record=found,status=preview,enabled=true,local={},aliases=[]}={}){
  const storage=new Map(Object.entries(local).map(([k,v])=>[prefix+k,v]));
  const writes=[],requests=[],statusCalls=[];
  let current={...session,aliases};
  const f={storage,writes,requests,statusCalls,record,status,enabled,restoreCalls:0};
  const restorer=createPracticeStartupRestorer({apiUrl:"http://127.0.0.1:4000",readSession:async()=>current,
    readExact:async key=>storage.get(key)??null,writeExact:async(k,v)=>{writes.push(k);storage.set(k,v);},
    fetchImpl:async(url,options)=>{requests.push({url,method:options.method});return response(f.record,f.record===noDna?404:200);},
    omsEnabled:()=>true,starterEnabled:id=>f.enabled&&id===owner,
    readStarterStatus:async()=>{statusCalls.push(1);if(f.switchSession)current={ownerId:other,token:"other"};return f.status;},
    restoreOmsAtStartup:async()=>{
      f.restoreCalls++;
      const snapshot={practicePortfolio:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",availableCash:0,holdings:[]})};
      storage.set(prefix+"practicePortfolio",snapshot.practicePortfolio);
      return {state:{ownerId:owner,productScope:"PRACTICE",snapshot},
        oms:{ownerId:owner,productScope:"PRACTICE",executionRaw:null}};
    },
    verifyRestoredContext:async()=>({authority:"SERVER_PRACTICE_OMS_CACHE",ownerId:owner,productScope:"PRACTICE",
      investorDNA:dna,journey:{hasPracticePortfolio:true}})});
  f.run=options=>restorer.resolve(session,{...identity,...options});return f;
}
test("verified cache uses canonical EQTY and does not mutate or refresh the cache",()=>{
  const before=structuredClone(cache);
  const result=projectVerifiedPracticeStarterQuotes(cache);
  assert.equal(result.asOf,"2026-12-22");
  assert(plan.holdings.some(h=>h.symbol==="EQTY"));
  assert(!plan.holdings.some(h=>h.symbol==="EQT"));
  assert.deepEqual(cache,before);
});
test("unverified or malformed cache cannot become an opening price",()=>{
  for(const patch of [{provider:"UNKNOWN"},{provider:"MYSTOCKS_MANUAL_EXPORT"},{valuationEligible:false},{marketDate:null},
    {marketDate:"2026-02-30"},{count:99},{data:[]}])
    assert.throws(()=>projectVerifiedPracticeStarterQuotes({...cache,...patch}),/QUOTES_UNAVAILABLE/);
});
test("first-time Welcome is permitted only for selected empty browser and server; no shared writes",async()=>{
  const f=restoreFixture({record:noDna,status:welcome});
  assert.equal((await f.run()).status,"FIRST_TIME_CONFIRMATION_REQUIRED");
  assert.equal((await f.run({confirmFirstTime:true})).status,"FIRST_TIME_CONFIRMED");
  assert.equal(f.writes.length,0);assert.equal(f.restoreCalls,0);
  assert(f.requests.every(r=>r.method==="GET"));
  const held=restoreFixture({record:noDna,status:welcome,enabled:false});
  await assert.rejects(held.run({confirmFirstTime:true}),/FIRST_TIME_HELD/);
  assert.equal(held.statusCalls.length,0);
});
test("saved scoped server DNA resumes the starter on a fresh browser without a questionnaire replay",async()=>{
  const f=restoreFixture();
  const resumed=await f.run();
  assert.equal(resumed.status,"FIRST_TIME_STARTER_REQUIRED");assert.deepEqual(resumed.plan,plan);
  assert.equal(f.restoreCalls,0);assert.equal(f.writes.length,0);
});
test("a previously used browser or alias cannot be treated as empty",async()=>{
  for(const local of [{practicePortfolio:"{}"},{practiceFundingEvents:"[]"},{practiceDnaAuthority:"{}"},
    {practiceOmsCacheSyncPending:"{}"},{ManualPortfolio:"[]"}]){
    const f=restoreFixture({local});
    await assert.rejects(f.run(),/PRACTICE_/);assert.equal(f.writes.length,0);
  }
  const f=restoreFixture({aliases:["legacy-user"]});
  f.storage.set("gatecep:legacy-user:practicePortfolio","{}");
  await assert.rejects(f.run(),/DNA_RECOVERY_REQUIRED/);
  assert.equal(f.writes.length,0);
});
test("server and local DNA disagreement and switched sessions cannot authorize a first starter",async()=>{
  const f=restoreFixture({status:{...preview,plan:{...plan,dnaUpdatedAt:"different"}}});
  await assert.rejects(f.run(),/PREVIEW_INVALID/);
  const g=restoreFixture();g.switchSession=true;
  await assert.rejects(g.run(),/SESSION_CHANGED/);
  assert.equal(g.writes.length,0);
});
test("server READY follows existing combined restore, including when starter is disabled",async()=>{
  for(const enabled of [true,false]){
    const f=restoreFixture({status:ready,enabled});
    assert.equal((await f.run()).status,"DASHBOARD_READY");
    assert.equal(f.restoreCalls,1);assert.deepEqual(f.writes,[prefix+"practiceDnaAuthority"]);
    assert.equal(f.statusCalls.length,enabled?1:0);
  }
});
test("client pins owner and bearer token, sends only digest and explicit confirmation",async()=>{
  const calls=[];
  const c=createPracticeStarterClient({apiUrl:"http://127.0.0.1:4000",assertSession:async s=>assert.deepEqual(s,session),
    fetchImpl:async(url,options)=>{calls.push({url,...options});return response(options.method==="GET"?preview:ready);}});
  assert.equal((await c.status(session)).plan.planSha256,plan.planSha256);
  assert.equal((await c.confirm(session,plan.planSha256)).status,"READY");
  assert.equal(calls[0].url,"http://127.0.0.1:4000/investor-dna/"+owner+"/practice-state/starter");
  assert.equal(calls[1].headers.Authorization,"Bearer mock");
  assert.equal(calls[1].redirect,"error");
  assert.deepEqual(JSON.parse(calls[1].body),{confirmed:true,planSha256:plan.planSha256});
});
test("client rejects remote URLs, changed sessions and foreign or inflated previews",async()=>{
  let calls=0;
  const c=createPracticeStarterClient({apiUrl:"https://bad.example",assertSession:async()=>{},fetchImpl:async()=>{calls++;}});
  await assert.rejects(c.status(session),/LOCAL_API_REQUIRED/);assert.equal(calls,0);
  let checks=0;
  const changed=createPracticeStarterClient({apiUrl:"http://localhost:4000",assertSession:async()=>{if(++checks===2)throw Error("SESSION_CHANGED");},
    fetchImpl:async()=>response(preview)});
  await assert.rejects(changed.status(session),/SESSION_CHANGED/);
  assert.throws(()=>validateStarterStatus({...preview,ownerId:other},owner),/RESPONSE_INVALID/);
  assert.throws(()=>validateStarterStatus({...preview,plan:{...plan,availableCash:10000}},owner),/PREVIEW_INVALID/);
});
test("actual route composition is authenticated and local-only; existing REAL policy does not classify Practice as REAL",()=>{
  const read=f=>fs.readFileSync(new URL(f,import.meta.url),"utf8");
  const route=read("../../src/modules/investor-dna/investorDNA.routes.js");
  const controller=read("../../src/modules/practice-state/practiceStarter.controller.js");
  assert(route.indexOf('router.use(authRequired, requireRole("USER"))')<route.indexOf('router.get("/:userId/practice-state/starter"'));
  assert.match(route,/PRACTICE_LOCAL_STARTER_ENABLED === "true"/);
  assert.match(route,/router\.post\("\/:userId\/practice-state\/starter", postPracticeStarter\)/);
  assert.match(controller,/projectVerifiedPracticeStarterQuotes\(getMarketCache\(\)\)/);
  assert.equal(classifyRealRequestPath("/investor-dna/"+owner+"/practice-state/starter"),"OTHER");
});
test("existing Welcome/portfolio screen cannot use legacy writer in persistent Practice route",()=>{
  const read=f=>fs.readFileSync(new URL(f,import.meta.url),"utf8");
  const screen=read("../../../mobile/src/features/practice/PracticePortfolio.jsx");
  const server=screen.slice(screen.indexOf("function ServerPracticePortfolio"),screen.indexOf("function LegacyPracticePortfolio"));
  assert.match(screen,/persistentPracticeOmsEnabled\(\)\s*\? <ServerPracticePortfolio \/>/);
  assert.match(server,/confirmPracticeStarter\(session,plan\.planSha256\)/);
  assert.match(server,/router\.replace\("\/"\)/);assert.doesNotMatch(server,/userSetItem|ManualPortfolio|useMarketData/);
  const welcomeSource=read("../../../mobile/src/features/welcome/hooks/useWelcomeJourney.js");
  assert.match(welcomeSource,/if \(authoritativeStarter\) \{[\s\S]*?setResult\(saved\);[\s\S]*?return;[\s\S]*?await userSetItem/);
  assert.match(welcomeSource,/completeServerPracticeWelcome\(toDNAApiPayload\(\)\)/);
  const index=read("../../../mobile/app/index.js");assert.match(index,/result\.status === "FIRST_TIME_STARTER_REQUIRED"/);
});
