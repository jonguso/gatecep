import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash,webcrypto} from "node:crypto";
import {assertDeployedInvestorWeb,assertPracticeWebRuntime} from "../../../mobile/src/config/deployedInvestorWebPolicy.js";
import {persistentPracticeOmsEnabled} from "../../../mobile/src/services/trade/practiceOmsFrontendAdapter.js";
import {legacyPracticeKeyHeld} from "../../../mobile/src/features/investor/practiceLegacyWriterBoundary.js";
import {createPracticeStartupRestorer} from "../../../mobile/src/features/investor/practiceStartupRestoration.js";
import {createPracticeStarterClient,validateStarterStatus} from "../../../mobile/src/features/investor/practiceStarterClient.js";
import {createServerPracticeOmsCoordinator} from "../../../mobile/src/features/investor/practiceServerOmsCoordinator.js";
import {createPracticeFundingCommand} from "../../src/modules/practice-state/practiceFundingCommand.js";
import {createServerPracticeFundingCoordinator} from "../../../mobile/src/features/investor/practiceServerFundingCoordinator.js";
import {createPracticeGoalDetailsClient} from "../../../mobile/src/features/wealth-journey/practiceGoalDetailsClient.js";
import {createRealGoalDetailsClient} from "../../../mobile/src/features/wealth-journey/realGoalDetailsClient.js";
import {createRealDNAClient} from "../../../mobile/src/features/investor-dna/api/realDNAClient.js";
const app="https://gatecep-test.example.com",api="https://gatecep-api.example.com";
const owner="11111111-1111-4111-8111-111111111111",prefix="gatecep:"+owner+":";
const session={ownerId:owner,token:"mock-token",role:"USER",productMode:"PRACTICE"};
const config={practice:true,real:true,appOrigin:app,apiOrigin:api,runtimeApi:api};
const storage=()=>{const map=new Map();return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};};
const web=(store=storage())=>({location:{origin:app},isSecureContext:true,localStorage:store,
  navigator:{locks:{request:(_name,_opts,work)=>work()}},crypto:webcrypto,TextEncoder});
const reply=(data,status=200)=>({status,ok:status>=200&&status<300,json:async()=>structuredClone(data)});
const digest=async value=>createHash("sha256").update(value).digest("hex");
async function deployed(work,{practice=true,real=true,runtime=web()}={}){
 const env={EXPO_PUBLIC_PRACTICE_DEPLOYED_PERSISTENCE_ENABLED:String(practice),
  EXPO_PUBLIC_REAL_DEPLOYED_PLANNING_ENABLED:String(real),EXPO_PUBLIC_GATECEP_DEPLOYED_WEB_ORIGIN:app,
  EXPO_PUBLIC_GATECEP_DEPLOYED_API_ORIGIN:api,EXPO_PUBLIC_API_URL:api};
 const original=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
 const keys=["location","isSecureContext","localStorage","navigator","crypto","TextEncoder"];
 const descriptors=Object.fromEntries(keys.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 try{
  Object.assign(process.env,env);
  for(const k of keys)Object.defineProperty(globalThis,k,{value:runtime[k],configurable:true,writable:true});
  return await work();
 }finally{
  for(const [k,v] of Object.entries(original))if(v===undefined)delete process.env[k];else process.env[k]=v;
  for(const k of keys)if(descriptors[k])Object.defineProperty(globalThis,k,descriptors[k]);else delete globalThis[k];
 }
}
test("deployed activation uses exact independently selected HTTPS build targets and scope",()=>{
 assert.equal(assertDeployedInvestorWeb(api,"PRACTICE",{config,runtime:web()}),api);
 assert.equal(assertDeployedInvestorWeb(api+"/","REAL",{config,runtime:web()}),api);
 for(const [scope,patch] of [["PRACTICE",{practice:false}],["REAL",{real:false}]]){
  assert.throws(()=>assertDeployedInvestorWeb(api,scope,{config:{...config,...patch},runtime:web()}),/ACTIVATION_REQUIRED/);
 }
 assert.equal(assertDeployedInvestorWeb(api,"PRACTICE",{config:{...config,real:false},runtime:web()}),api);
});
test("HTTP, IPs, credentials, paths, arbitrary ports, query and wrong configured endpoints fail before request",()=>{
 for(const url of ["http://gatecep-api.example.com","https://localhost","https://127.0.0.1",
   "https://[::1]","https://railway.internal","https://user:pass@gatecep-api.example.com",
   api+"/api",api+":444",api+"?x=1",api+"#x",api+".evil.com"]){
  assert.throws(()=>assertDeployedInvestorWeb(url,"PRACTICE",{config,runtime:web()}),/ORIGIN_REQUIRED|API_MISMATCH/);
 }
 assert.throws(()=>assertDeployedInvestorWeb(api,"REAL",{config:{...config,runtimeApi:"https://other.example.com"},runtime:web()}),/API_MISMATCH/);
});
test("wrong web origin, nonsecure browser, native and absent durable browser capabilities fail closed",()=>{
 for(const runtime of [{...web(),location:{origin:app+".evil.com"}},{...web(),isSecureContext:false},{}]){
  assert.throws(()=>assertDeployedInvestorWeb(api,"PRACTICE",{config,runtime}),/SECURE_WEB_REQUIRED/);
  assert.throws(()=>assertDeployedInvestorWeb(api,"REAL",{config,runtime}),/SECURE_WEB_REQUIRED/);
 }
 for(const patch of [{localStorage:undefined},{navigator:{}},{crypto:{}},{TextEncoder:undefined}]){
  assert.throws(()=>assertDeployedInvestorWeb(api,"PRACTICE",{config,runtime:{...web(),...patch}}),/WEB_STORAGE_REQUIRED/);
 }
 assert.equal(assertDeployedInvestorWeb(api,"REAL",{config,runtime:{...web(),navigator:{}}}),api);
});
test("requested production mode holds legacy Practice financial writers even if unsupported, without holding REAL or other context",async()=>{
 await deployed(async()=>{
  assert.equal(persistentPracticeOmsEnabled(),true);
  assert.equal(legacyPracticeKeyHeld(prefix+"practicePortfolio"),true);
  assert.equal(legacyPracticeKeyHeld(prefix+"realPortfolio"),false);
  assert.throws(()=>assertPracticeWebRuntime(api),/SECURE_WEB_REQUIRED/);
 },{runtime:{}});
 const prior=storage();prior.setItem(prefix+"practiceOmsAuthority","");
 await deployed(async()=>{
  assert.equal(persistentPracticeOmsEnabled(),false);
  assert.equal(legacyPracticeKeyHeld(prefix+"practicePortfolio"),true);
  assert.equal(legacyPracticeKeyHeld("gatecep:another:practicePortfolio"),false);
 },{practice:false,runtime:web(prior)});
});
const dna={id:"DNA-"+owner,userId:owner,productScope:"PRACTICE",version:"1.0.0",goal:"WEALTH_GROWTH",
  timeHorizon:"10_PLUS_YEARS",marketDrop:"BUY_MORE",contribution:"MONTHLY",experience:"ADVANCED",amount:25000,
  riskProfile:"AGGRESSIVE",riskScore:95,confidenceScore:100,investorType:"Growth Seeker",
  recommendedStrategy:"AGGRESSIVE Growth Seeker",updatedAt:"2026-12-23T00:00:00.000Z"};
const blueprint={goal:dna.goal,investorType:dna.investorType,riskProfile:dna.riskProfile,
  strategy:dna.recommendedStrategy,allocation:{equity:85,cash:10,income:5}};
const plan={ownerId:owner,productScope:"PRACTICE",brokerId:"GDB",planVersion:1,dnaId:dna.id,
  dnaUpdatedAt:dna.updatedAt,planSha256:"a".repeat(64),quoteSource:"DEPLOYED_VERIFIED_MARKET",
  quoteProvider:"AUTHORIZED_EOD",quoteAsOf:"2026-12-22",startingAmount:10000,investedAmount:100,
  availableCash:9900,holdings:[{symbol:"SCOM",isPractice:true,quantity:2,marketValue:100,marketPrice:50}],
  allocations:[{name:"Core",weight:70,amount:7000},{name:"Diversifier",weight:30,amount:3000}],
  missingSymbols:[],unaffordableSymbols:[]};
const welcome={ok:true,ownerId:owner,productScope:"PRACTICE",status:"WELCOME_REQUIRED"};
const preview={...welcome,status:"STARTER_REQUIRED",plan};
const ready={...welcome,status:"READY",created:false,stateRevision:1,omsRevision:1};
const noDna={ok:false,code:"PRACTICE_DNA_NOT_FOUND"};
function start({record=noDna,status=welcome,recordStatus=404,local={},enabled=true}={}){
 const cache=storage();for(const [k,v] of Object.entries(local))cache.setItem(prefix+k,v);
 const writes=[],calls=[],statusCalls=[];
 const restorer=createPracticeStartupRestorer({apiUrl:api,readSession:async()=>({...session,aliases:[]}),
  readExact:async k=>cache.getItem(k),writeExact:async(k,v)=>{writes.push(k);cache.setItem(k,v);},
  fetchImpl:async(url,options)=>{calls.push({url,...options});return reply(record,recordStatus);},
  omsEnabled:()=>true,starterEnabled:()=>enabled,readStarterStatus:async()=>{statusCalls.push(1);return status;},
  restoreOmsAtStartup:async()=>{
   const snap={practicePortfolio:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",availableCash:9900,holdings:[]})};
   cache.setItem(prefix+"practicePortfolio",snap.practicePortfolio);
   return {state:{ownerId:owner,productScope:"PRACTICE",snapshot:snap},oms:{ownerId:owner,productScope:"PRACTICE",executionRaw:null}};
  },
  verifyRestoredContext:async()=>({authority:"SERVER_PRACTICE_OMS_CACHE",ownerId:owner,productScope:"PRACTICE",
   investorDNA:dna,journey:{hasPracticePortfolio:true}})});
 return {run:opts=>restorer.resolve(session,{firstName:"Test",lastName:"Investor",...opts}),cache,calls,writes,statusCalls};
}
test("fresh registered PRACTICE account reaches explicit welcome without browser DNA or money writes",async()=>deployed(async()=>{
 const f=start();assert.equal((await f.run()).status,"FIRST_TIME_CONFIRMATION_REQUIRED");
 assert.equal((await f.run({confirmFirstTime:true})).status,"FIRST_TIME_CONFIRMED");
 assert(f.calls.every(c=>c.method==="GET"&&c.url===api+"/investor-dna/"+owner&&c.cache==="no-store"&&c.redirect==="error"));
 assert.equal(f.writes.length,0);assert.equal(f.statusCalls.length,2);
},{real:false}));
test("pre-cutover, incomplete authoritative data and previous browser evidence do not create replacement state",async()=>deployed(async()=>{
 for(const code of ["PRACTICE_LEGACY_RECOVERY_REQUIRED","PRACTICE_STARTER_PARTIAL_STATE"]){
  const f=start({record:{ok:false,code},recordStatus:409});
  await assert.rejects(f.run({confirmFirstTime:true}),{code});
  assert.equal(f.writes.length,0);assert.equal(f.statusCalls.length,0);assert.equal(f.calls.length,1);
 }
 const legacy=start({local:{investorDNA:JSON.stringify(dna)}});
 await assert.rejects(legacy.run({confirmFirstTime:true}),/RECOVERY_REQUIRED/);
 assert.equal(legacy.writes.length,0);assert(legacy.calls.every(c=>c.method==="GET"));
 const held=start({enabled:false});
 await assert.rejects(held.run({confirmFirstTime:true}),/ACTIVATION_REQUIRED/);
 assert.equal(held.calls.length,0);
}));
test("saved DNA resumes verified preview, and ready authority restores dashboard rather than recreating welcome",async()=>deployed(async()=>{
 const record={ok:true,dna,wealthBlueprint:blueprint};
 const f=start({record,recordStatus:200,status:preview});
 assert.equal((await f.run()).status,"FIRST_TIME_STARTER_REQUIRED");assert.equal(f.writes.length,0);
 const r=start({record,recordStatus:200,status:ready});
 assert.equal((await r.run()).status,"DASHBOARD_READY");
 assert.deepEqual(r.writes,[prefix+"practiceDnaAuthority"]);
}));
test("deployed starter accepts only deployed verified market evidence and exact KES 10000 conservation",()=>{
 assert.equal(validateStarterStatus(preview,owner,{deployed:true}),preview);
 for(const patch of [{quoteSource:"LOCAL_VERIFIED_EOD"},{quoteProvider:"TEST_CACHE"},{quoteProvider:null},
  {quoteAsOf:"2026-02-30"},{availableCash:10000},{startingAmount:25000}]){
  assert.throws(()=>validateStarterStatus({...preview,plan:{...plan,...patch}},owner,{deployed:true}),/PREVIEW_INVALID/);
 }
 assert.throws(()=>validateStarterStatus(preview,owner),/PREVIEW_INVALID/);
});
test("deployed starter transport pins bearer to approved endpoint and sends only explicit digest confirmation",async()=>deployed(async()=>{
 const calls=[];
 const c=createPracticeStarterClient({apiUrl:api,assertSession:async s=>assert.deepEqual(s,session),
  fetchImpl:async(url,options)=>{calls.push({url,...options});return reply(options.method==="GET"?preview:ready);}});
 assert.equal((await c.status(session)).plan.quoteProvider,"AUTHORIZED_EOD");
 assert.equal((await c.confirm(session,plan.planSha256)).status,"READY");
 assert(calls.every(c=>c.url===api+"/investor-dna/"+owner+"/practice-state/starter"&&c.headers.Authorization==="Bearer "+session.token&&c.redirect==="error"));
 assert.deepEqual(JSON.parse(calls[1].body),{confirmed:true,planSha256:plan.planSha256});
 const bad=createPracticeStarterClient({apiUrl:api+".evil.com",assertSession:async()=>{},fetchImpl:async()=>{throw Error("MUST_NOT_FETCH");}});
 await assert.rejects(bad.status(session),/API_MISMATCH/);
}));
const raw={practicePortfolio:JSON.stringify({ownerId:owner,productScope:"PRACTICE",type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",
 availableCash:9900,holdings:[{symbol:"SCOM",quantity:2,averagePrice:50}],practiceRevision:1,practiceOperations:{},practiceSettlements:{}}),
 practiceSimulatedTrades:"[]",practiceFundingEvents:"[]",practiceExecutionHistory:"[]",
 practicePendingFundingIntent:null,practiceCorporateActionProjections:null};
async function bundle(){
 const common={ownerId:owner,productScope:"PRACTICE",snapshotVersion:1};
 return {ok:true,state:{...common,stateRevision:1,source:"SERVER_INITIALIZED",snapshot:raw,
  sha256:await digest(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,snapshot:raw}))},
  oms:{...common,omsRevision:1,executionRaw:null,sha256:await digest(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,executionRaw:null}))}};
}
test("deployed OMS read restores signed snapshot and OMS, never posts during fresh-browser restoration",async()=>deployed(async()=>{
 const data=await bundle(),calls=[],store=storage();
 const c=createServerPracticeOmsCoordinator({apiUrl:api,assertLocalWeb:()=>assertPracticeWebRuntime(api),
  readSession:async()=>session,getStorage:()=>store,withLock:(_n,work)=>work(),digestUtf8:digest,
  fetchImpl:async(url,options)=>{calls.push({url,...options});return reply(data);}});
 const b=await c.startup(owner,session.token);
 assert.equal(b.state.sha256,data.state.sha256);assert.equal(b.oms.sha256,data.oms.sha256);
 assert.equal(store.getItem(prefix+"practicePortfolio"),raw.practicePortfolio);
 assert.deepEqual(calls.map(c=>c.method),["GET"]);
 assert.equal(calls[0].url,api+"/investor-dna/"+owner+"/practice-state/oms");
 assert.equal(calls[0].headers.Authorization,"Bearer "+session.token);
}));
test("deployed funding uses verified server snapshot and explicit owner-bound simulated deposit, then recovers without a second post",async()=>deployed(async()=>{
 const data=await bundle(),calls=[],store=storage();
 const oms=createServerPracticeOmsCoordinator({apiUrl:api,assertLocalWeb:()=>assertPracticeWebRuntime(api),
  readSession:async()=>session,getStorage:()=>store,withLock:(_n,work)=>work(),digestUtf8:digest,
  fetchImpl:async()=>reply(data)});
 await oms.startup(owner,session.token);
 let state=data.state,commits=0;
 const command=createPracticeFundingCommand({assertEnabled:()=>{},clock:()=>new Date("2026-12-23T12:00:00Z"),
  read:async()=>state,mutate:async(claim,calculate)=>{
    assert.equal(claim.expectedRevision,state.stateRevision);assert.equal(claim.expectedSha256,state.sha256);
    const snapshot=await calculate(state);
    if(JSON.stringify(snapshot)===JSON.stringify(state.snapshot))return {changed:false,state};
    state={...state,snapshot,stateRevision:state.stateRevision+1,
      sha256:await digest(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,snapshot}))};
    commits++;return {changed:true,state};
  }});
 const fund=createServerPracticeFundingCoordinator({apiUrl:api,assertLocalWeb:()=>assertPracticeWebRuntime(api),
  requirePracticeMode:()=>true,readSession:async()=>session,getStorage:()=>store,withLock:(_n,work)=>work(),digestUtf8:digest,
  fetchImpl:async(url,options)=>{
   calls.push({url,...options});
   if(options.method==="GET")return reply({ok:true,state});
   assert(store.getItem(prefix+"practiceServerFundingIntent"));
   return reply({ok:true,...await command(owner,JSON.parse(options.body))});
  }});
 const result=await fund.submit({owner,operationId:"deployed-funding",type:"PRACTICE_DEPOSIT",amount:50});
 assert.equal(result.availableCash,9950);assert.equal(commits,1);
 assert.equal((await fund.recover(owner,session.token)).pending,false);
 assert.equal(calls.filter(c=>c.method==="POST").length,1);
 assert(calls.every(c=>c.url===api+"/investor-dna/"+owner+"/practice-state"+(c.method==="POST"?"/funding":"")&&
   c.headers.Authorization==="Bearer "+session.token&&c.redirect==="error"&&c.cache==="no-store"));
 assert.equal(JSON.parse(store.getItem(prefix+"practicePortfolio")).availableCash,9950);
}));
test("deployed funding and OMS transport do not access an unapproved API or post without authority",async()=>deployed(async()=>{
 let calls=0;
 const deps={apiUrl:api+".evil.com",assertLocalWeb:()=>assertPracticeWebRuntime(api),
  readSession:async()=>session,getStorage:()=>storage(),withLock:(_n,work)=>work(),digestUtf8:digest,
  fetchImpl:async()=>{calls++;throw Error("MUST_NOT_FETCH");}};
 const oms=createServerPracticeOmsCoordinator(deps),fund=createServerPracticeFundingCoordinator(deps);
 await assert.rejects(oms.startup(owner,session.token),/API_MISMATCH/);
 await assert.rejects(fund.submit({owner,operationId:"test",type:"PRACTICE_DEPOSIT",amount:50}),/API_MISMATCH/);
 assert.equal(calls,0);
}));
test("Practice and REAL planning use separate scoped HTTPS routes; only REAL carries the existing grant",async()=>deployed(async()=>{
 const calls=[],real={...session,productMode:"REAL",grant:"b".repeat(64),expiry:Date.now()+60000};
 const f=async(url,options)=>{calls.push({url,...options});
  if(url.endsWith("/real-investor-dna"))return reply({ok:true,ownerId:owner,productScope:"REAL",status:"MISSING",dna:null});
  return reply({ok:true,ownerId:owner,productScope:url.endsWith("/real-goals")?"REAL":"PRACTICE",goals:[]});};
 const p=createPracticeGoalDetailsClient({apiUrl:api,enabled:()=>true,readSession:async()=>session,fetchImpl:f});
 const r=createRealGoalDetailsClient({apiUrl:api,enabled:()=>true,readSession:async()=>real,fetchImpl:f});
 const d=createRealDNAClient({apiUrl:api,enabled:()=>true,readSession:async()=>real,fetchImpl:f});
 assert.deepEqual(await p.list({authority:"SERVER_PRACTICE_OMS_CACHE",productScope:"PRACTICE",ownerId:owner}),[]);
 assert.deepEqual(await r.list(),[]);assert.equal((await d.open()).status,"MISSING");
 assert.deepEqual(calls.map(c=>c.url),[api+"/investor-dna/"+owner+"/practice-goals",api+"/real-goals",api+"/real-investor-dna"]);
 assert.equal(calls[0].headers["X-Real-Grant"],undefined);
 assert(calls.slice(1).every(c=>c.headers["X-Real-Grant"]===real.grant&&c.headers.Authorization==="Bearer "+session.token));
 assert(calls.every(c=>c.redirect==="error"&&c.cache==="no-store"));
 const expired=createRealDNAClient({apiUrl:api,enabled:()=>true,readSession:async()=>({...real,expiry:0}),fetchImpl:f});
 await assert.rejects(expired.open(),{code:"REAL_STEP_UP_REQUIRED"});assert.equal(calls.length,3);
}));
