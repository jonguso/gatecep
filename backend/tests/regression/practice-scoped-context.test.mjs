import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import fs from "node:fs";
import {createScopedPracticeContextReader} from "../../../mobile/src/features/investor/practiceScopedContext.js";
import {createPracticeStartupRestorer} from "../../../mobile/src/features/investor/practiceStartupRestoration.js";
const owner="11111111-1111-4111-8111-111111111111",prefix="gatecep:"+owner+":",token="mock-token";
const hash=async x=>createHash("sha256").update(x).digest("hex");
const dna={id:"DNA-"+owner,userId:owner,productScope:"PRACTICE",version:"1.0.0",goal:"WEALTH_GROWTH",
 timeHorizon:"3_5_YEARS",marketDrop:"WAIT",contribution:"MONTHLY",experience:"BEGINNER",amount:10000,
 riskProfile:"BALANCED",riskScore:50,confidenceScore:100,investorType:"Balanced Builder",recommendedStrategy:"Balanced"};
const wealthBlueprint={goal:dna.goal,investorType:dna.investorType,riskProfile:dna.riskProfile,strategy:dna.recommendedStrategy,allocation:{equity:60,cash:20,income:20}};
const record={dna,wealthBlueprint}, session={ownerId:owner,token,role:"USER",productMode:"PRACTICE",firstName:"First",lastName:"Last"};
const stateBase={practicePortfolio:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",availableCash:1000,holdings:[]}),
 practiceSimulatedTrades:"[]",practiceFundingEvents:"[]",practiceExecutionHistory:"[]",practicePendingFundingIntent:null,practiceCorporateActionProjections:null};
async function fixture(){
 const state={ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:3,snapshot:stateBase,
 sha256:await hash(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,snapshot:stateBase}))};
 const oms={ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,omsRevision:2,executionRaw:"",
 sha256:await hash(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,executionRaw:""}))};
 const bundle={state,oms},storage=new Map(),reads=[],writes=[],calls=[];
 const put=(k,v)=>v===null?storage.delete(prefix+k):storage.set(prefix+k,v);
 const read=async k=>{reads.push(k);return storage.get(k)??null;};
 function restore(){
  for(const [k,v] of Object.entries(stateBase))put(k,v);
  put("practiceStateAuthority",JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:3,sha256:state.sha256,restoredOnDevice:false}));
  put("practiceOmsAuthority",JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,omsRevision:2,sha256:oms.sha256}));
  put("practiceActiveBasketExecution.uat14b2c1",oms.executionRaw);
  put("practiceDnaAuthority",JSON.stringify(record));
  return bundle;
 }
 restore();let current={...session},digest=hash;
 const reader=createScopedPracticeContextReader({readExact:read,readSession:async()=>current,digestUtf8:async s=>digest(s)});
 function startup(verify=reader){
  const r=createPracticeStartupRestorer({apiUrl:"http://127.0.0.1:4000",omsEnabled:()=>true,
    readExact:read,readSession:async()=>current,writeExact:async(k,v)=>{writes.push(k);storage.set(k,v);},
    fetchImpl:async(url,o)=>{calls.push([url,o.method]);return {status:200,ok:true,json:async()=>({ok:true,...record})};},
    restoreOmsAtStartup:async()=>restore(),verifyRestoredContext:verify});
  return r.resolve(session,{firstName:session.firstName,lastName:session.lastName});
 }
 return {bundle,storage,reads,writes,calls,put,restore,reader,startup,setSession:x=>current={...current,...x},setDigest:x=>digest=x};
}
test("verified scoped context restores a cash-only Practice portfolio without reading shared profile, DNA, goals or REAL data",async()=>{
 const f=await fixture();f.put("investorProfile",JSON.stringify({goals:[{name:"keep"}],practicePortfolio:{availableCash:999999}}));
 f.put("investorDNA",JSON.stringify({productScope:"REAL",userId:owner}));f.put("wealthBlueprint","shared");
 f.put("realPortfolio","protected");
 const before=[...f.storage];const c=await f.reader(session,record,f.bundle);
 assert.equal(c.productScope,"PRACTICE");assert.equal(c.investorDNA.goal,dna.goal);assert.equal(c.practicePortfolio.availableCash,1000);
 assert.equal(c.journey.hasPracticePortfolio,true);assert.equal(c.storedProfile.goals,undefined);
 for(const k of ["investorProfile","investorDNA","wealthBlueprint","realPortfolio"])assert.ok(!f.reads.includes(prefix+k));
 assert.deepEqual([...f.storage],before);
});
test("corrupt, missing, foreign, or mixed-revision authority fails closed and never falls back",async()=>{
 for(const [k,v] of [["practiceDnaAuthority",null],["practiceDnaAuthority",JSON.stringify({...record,dna:{...dna,productScope:"REAL"}})],
 ["practiceOmsAuthority",null],["practicePortfolio",JSON.stringify({...JSON.parse(stateBase.practicePortfolio),availableCash:50})],
 ["practiceOmsCacheSyncPending","{}"],["practiceFundingCacheSyncPending","{}"],["practiceServerFundingIntent","{}"]]){
  const f=await fixture();f.put(k,v);const before=[...f.storage];await assert.rejects(f.reader(session));assert.deepEqual([...f.storage],before);
 }
 const f=await fixture();await assert.rejects(f.reader(session,record,{...f.bundle,state:{...f.bundle.state,stateRevision:10}}),/CONTEXT_CHANGED/);
});
test("session change or cache change during digest prevents displaying a mixed scope or generation",async()=>{
 for(const action of [f=>f.setSession({token:"new-token"}),f=>f.setSession({productMode:"REAL"}),
 f=>f.put("practiceOmsAuthority","{}")]){
  const f=await fixture();f.setDigest(async x=>{action(f);return hash(x);});await assert.rejects(f.reader(session));
 }
});
test("integrated existing-account startup admits Practice only after the scoped context proof; no enrollment, order or shared writes",async()=>{
 const f=await fixture();f.put("investorProfile",JSON.stringify({goals:[{name:"keep"}]}));
 const old=f.storage.get(prefix+"investorProfile");
 assert.deepEqual(await f.startup(),{status:"DASHBOARD_READY",source:"PRACTICE_OMS"});
 assert.equal(f.storage.get(prefix+"investorProfile"),old);assert.deepEqual(f.calls,[["http://127.0.0.1:4000/investor-dna/"+owner,"GET"]]);
 assert.deepEqual(f.writes,[prefix+"practiceDnaAuthority"]);
 const blocked=await fixture();await assert.rejects(blocked.startup(async()=>null),/CONTEXT_REQUIRED/);
});
test("combined mode never creates DNA or starts a legacy onboarding journey for a missing server record",async()=>{
 const calls=[],writes=[];
 const r=createPracticeStartupRestorer({apiUrl:"http://127.0.0.1:4000",omsEnabled:()=>true,
   readSession:async()=>session,readExact:async()=>null,writeExact:async(...x)=>writes.push(x),
   fetchImpl:async(_,o)=>{calls.push(o.method);return {status:404,ok:false,json:async()=>({ok:false,code:"PRACTICE_DNA_NOT_FOUND"})};}});
 await assert.rejects(r.resolve(session,{firstName:"First",lastName:"Last",confirmFirstTime:true}),/FIRST_TIME_HELD/);
 assert.deepEqual(calls,["GET"]);assert.deepEqual(writes,[]);
});
test("scoped loader, startup router, preserved legacy/REAL branch and guarded shared goal writer are connected",()=>{
 const read=p=>fs.readFileSync(new URL("../../../"+p,import.meta.url),"utf8");
 const entry=read("mobile/app/index.js"),rt=read("mobile/src/features/investor/practiceScopedContextRuntime.js"),
 old=read("mobile/src/features/investor/investorContextStore.js"),goal=read("mobile/src/features/wealth-journey/goalDetailsService.js");
 assert.match(entry,/if \(result.source === "PRACTICE_OMS"\)[\s\S]*?verifyPracticeOmsStartupSession\(session\)[\s\S]*?else \{[\s\S]*?hydrateInvestorHistoryBeforeDashboard\(\)/);
 assert.match(rt,/if\(session.productMode==="REAL"\)return null;/);
 assert.match(old,/const scoped = await loadScopedPracticeContextIfEnabled\(\);[\s\S]*?if \(scoped !== null\) return scoped;/);
 assert.match(goal,/PRACTICE_GOAL_PERSISTENCE_HELD/);
});
