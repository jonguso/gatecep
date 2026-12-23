import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createRealDNAClient,validateRealDNAConfirmation,validateServerRealDNA} from "../../../mobile/src/features/investor-dna/api/realDNAClient.js";
import {buildScopedRealInvestorContext} from "../../../mobile/src/features/investor-dna/realDNAContext.js";
const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222",grant="a".repeat(64);
const input={goal:"WEALTH_GROWTH",timeHorizon:"5_PLUS_YEARS",marketDrop:"WAIT",contribution:"MONTHLY",
 experience:"INTERMEDIATE",startingCapital:"25000.50",amount:"12000.25",confirmed:true};
const command=validateRealDNAConfirmation(input);
const {confirmed,...questionnaire}=command;
const dna={...questionnaire,version:"1.0.0",riskScore:69,riskProfile:"GROWTH",confidenceScore:100,
 investorType:"Growth Seeker",recommendedStrategy:"GROWTH Growth Seeker",confirmationSource:"INVESTOR_QUESTIONNAIRE",
 id:"REAL-DNA-"+owner,userId:owner,productScope:"REAL",source:"SERVER_REAL_DNA",
 createdAt:"2026-12-22T00:00:00.000Z",updatedAt:"2026-12-22T00:00:00.000Z"};
const user={id:owner,role:"USER",firstName:"Test",lastName:"Investor"};
const ready=(p=dna)=>({ok:true,ownerId:owner,productScope:"REAL",status:"READY",dna:p});
const missing=()=>({ok:true,ownerId:owner,productScope:"REAL",status:"MISSING",dna:null});
const response=(data,status=200)=>({ok:status===200,status,json:async()=>data});
function fixture({enabled=true,url="http://127.0.0.1:4000",initial=null}={}){
 let current={ownerId:owner,role:"USER",productMode:"REAL",token:"token",grant,expiry:5000};
 let now=1000,active=enabled,saved=initial,custom=null;
 const calls=[];
 const client=createRealDNAClient({readSession:async()=>({...current}),enabled:()=>active,apiUrl:url,now:()=>now,
  fetchImpl:async(url,opts)=>{
   calls.push({url,opts});
   if(custom)return custom(url,opts);
   if(opts.method==="GET")return response(saved?ready(saved):missing());
   assert.deepEqual(JSON.parse(opts.body),command);const created=!saved;saved=dna;
   return response({...ready(),created});
  }});
 return {client,calls,setSession:p=>Object.assign(current,p),setTime:t=>{now=t;},
  setResponse:r=>{custom=r;},setEnabled:v=>{active=v;}};
}
test("new REAL confirmation is explicit, server read first, exact scoped body and no token exposure",async()=>{
 const f=fixture(),opened=await f.client.open();
 assert.equal(opened.status,"MISSING");assert.equal(opened.dna,null);assert.deepEqual(opened.confirmationAuthority,{});
 assert.equal(Object.hasOwn(opened,"token"),false);assert.equal(opened.grantExpiresAt,5000);
 const created=await f.client.confirm(opened.confirmationAuthority,input);
 assert.equal(created.status,"READY");assert.equal(created.created,true);assert.deepEqual(created.dna,dna);
 for(const {url,opts} of f.calls){
  assert.equal(url,"http://127.0.0.1:4000/real-investor-dna");
  assert.equal(opts.headers.Authorization,"Bearer token");assert.equal(opts.headers["X-Real-Grant"],grant);
  assert.equal(opts.redirect,"error");assert.equal(opts.cache,"no-store");assert.equal(opts.credentials,"omit");
 }
 assert.deepEqual(JSON.parse(f.calls[1].opts.body),command);
 assert.deepEqual((await f.client.read()).dna,dna);
 await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code:"REAL_DNA_RELOAD_REQUIRED"});
});
test("fresh browser restores confirmed profile and offers no initial write again",async()=>{
 const f=fixture({initial:dna}),opened=await f.client.open();
 assert.equal(opened.status,"READY");assert.deepEqual(opened.dna,dna);
 await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code:"REAL_DNA_RELOAD_REQUIRED"});
 assert.equal(f.calls.length,1);
});
test("blank, unsafe or unconfirmed questionnaire fields never submit",async()=>{
 const f=fixture(),opened=await f.client.open();
 for(const invalid of [{...input,confirmed:false},{...input,goal:""},{...input,amount:""},{...input,amount:"0"},
  {...input,amount:"1.001"},{...input,amount:"1e8"},{...input,ownerId:other},{...input,productScope:"PRACTICE"},
  {...input,riskScore:80}]){
  await assert.rejects(f.client.confirm(opened.confirmationAuthority,invalid));
 }
 assert.equal(f.calls.length,1);
 assert.deepEqual(validateRealDNAConfirmation(input),command);
});
test("wrong mode, disabled, remote endpoint, ADMIN, absent and expired grant never request DNA",async()=>{
 for(const f of [fixture({enabled:false}),fixture({url:"https://example.test"}),fixture({url:"http://127.0.0.1:4000/other"})]){
  await assert.rejects(f.client.open(),{code:"REAL_DNA_LOCAL_ONLY"});assert.equal(f.calls.length,0);
 }
 for(const change of [{productMode:"PRACTICE"},{role:"ADMIN"},{ownerId:null},{grant:null},{expiry:999},{token:""}]){
  const f=fixture();f.setSession(change);await assert.rejects(f.client.open());assert.equal(f.calls.length,0);
 }
});
test("changed session, grant, account or product invalidates an open questionnaire",async()=>{
 for(const change of [{productMode:"PRACTICE"},{ownerId:other},{token:"other"},{grant:"b".repeat(64)},{expiry:8000}]){
  const f=fixture(),opened=await f.client.open();f.setSession(change);
  await assert.rejects(f.client.verify(opened.confirmationAuthority),{code:"REAL_DNA_SESSION_CHANGED"});
  await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code:"REAL_DNA_SESSION_CHANGED"});
  assert.equal(f.calls.length,1);
 }
 const f=fixture(),opened=await f.client.open();f.setTime(5000);
 await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code:"REAL_STEP_UP_REQUIRED"});
 assert.equal(f.calls.length,1);
});
test("response session changes and corrupted or unscoped server payloads never become MISSING or READY",async()=>{
 for(const data of [{...ready(),ownerId:other},{...ready(),productScope:"PRACTICE"},ready({...dna,userId:other}),
  ready({...dna,productScope:"PRACTICE"}),ready({...dna,confirmationSource:"PRACTICE"}),
  ready({...dna,amount:0}),{...missing(),dna},ready(null)]){
  const f=fixture();f.setResponse(()=>response(data));await assert.rejects(f.client.read(),{code:"REAL_DNA_UNAVAILABLE"});
 }
 const f=fixture();f.setResponse(()=>response({ok:false},503));await assert.rejects(f.client.open(),{code:"REAL_DNA_UNAVAILABLE"});
 for(const phase of [0,1]){
  const x=fixture();x.setResponse(()=>{if(phase===0)x.setSession({ownerId:other});
   return {ok:true,status:200,json:async()=>{if(phase===1)x.setTime(5000);return ready();}};});
  await assert.rejects(x.client.read(),{code:phase===0?"REAL_DNA_SESSION_CHANGED":"REAL_STEP_UP_REQUIRED"});
 }
});
test("conflicts, uncertain writes, wrong returned inputs and unauthorized requests consume the ticket",async()=>{
 for(const [reply,code] of [[()=>{throw Error("offline");},"REAL_DNA_COMMIT_UNCONFIRMED"],
  [()=>response({ok:false,code:"REAL_DNA_ALREADY_EXISTS_CONFLICT"},409),"REAL_DNA_ALREADY_EXISTS_CONFLICT"],
  [()=>response({ok:false},503),"REAL_DNA_COMMIT_UNCONFIRMED"],
  [()=>response({...ready({...dna,amount:1}),created:true}),"REAL_DNA_COMMIT_UNCONFIRMED"],
  [()=>response({ok:false},403),"REAL_STEP_UP_REQUIRED"]]){
  const f=fixture(),opened=await f.client.open();f.setResponse(reply);
  await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code});
  await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code:"REAL_DNA_RELOAD_REQUIRED"});
  assert.equal(f.calls.length,2);
 }
});
test("double confirmation is blocked and only an explicit reload permits another attempt",async()=>{
 const f=fixture(),opened=await f.client.open();let finish;
 f.setResponse(()=>new Promise(resolve=>{finish=resolve;}));
 const pending=f.client.confirm(opened.confirmationAuthority,input);
 await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code:"REAL_DNA_RELOAD_REQUIRED"});
 while(!finish)await new Promise(resolve=>setImmediate(resolve));
 finish(response({...ready(),created:true}));
 assert.equal((await pending).status,"READY");assert.equal(f.calls.length,2);
});
test("server scoped REAL investor context contains no Practice/legacy evidence and no inferred goal target",()=>{
 const legacy={...user,investorDNA:{productScope:"PRACTICE"},practicePortfolio:{availableCash:99999},goal:"RETIREMENT"};
 const c=buildScopedRealInvestorContext(ready(),legacy,owner);
 assert.equal(c.authority,"SERVER_REAL_DNA");assert.equal(c.productScope,"REAL");
 assert.equal(c.profile.goal,input.goal);assert.equal(c.profile.amount,command.amount);assert.equal(c.profile.startingCapital,command.startingCapital);
 assert.equal(c.profile.targetAmount,undefined);assert.equal(c.profile.goals,undefined);
 assert.equal(c.wealthBlueprint,null);assert.equal(c.practicePortfolio,null);assert.equal(c.journey.hasPracticePortfolio,false);
 assert.deepEqual(c.investorDNA,validateServerRealDNA(dna,owner));assert.ok(Object.isFrozen(c));
 const m=buildScopedRealInvestorContext(missing(),legacy,owner);
 assert.equal(m.investorDNA,null);assert.equal(m.profile.goal,null);assert.equal(m.journey.hasInvestorDNA,false);
 assert.throws(()=>buildScopedRealInvestorContext(ready(),{...user,id:other},owner));
 assert.throws(()=>buildScopedRealInvestorContext({...ready(),productScope:"PRACTICE"},user,owner));
});
const read=p=>fs.readFileSync(new URL("../../../"+p,import.meta.url),"utf8").replace(/\r\n/g,"\n");
test("actual shared context loader preserves scoped Practice, branches to REAL before legacy, and propagates failures",async()=>{
 const source=read("mobile/src/features/investor/investorContextStore.js");
 const a=source.indexOf("function parseStoredValue"),b=source.indexOf("/*\n * ============================================================",a);
 assert.ok(a>=0&&b>a);
 const fn=new Function("loadScopedPracticeContextIfEnabled","loadScopedRealInvestorContextIfReal","userGetItem",
  source.slice(a,b).replace("export async function loadInvestorContext","async function loadInvestorContext")+"\nreturn loadInvestorContext;");
 const practice={productScope:"PRACTICE"},real=buildScopedRealInvestorContext(ready(),user,owner);
 let legacyReads=0,realReads=0;
 const legacy=async()=>{legacyReads++;throw Error("legacy forbidden");};
 assert.equal(await fn(async()=>practice,async()=>{realReads++;return real;},legacy)(),practice);
 assert.equal(realReads,0);
 assert.equal(await fn(async()=>null,async()=>{realReads++;return real;},legacy)(),real);
 await assert.rejects(fn(async()=>null,async()=>{throw Error("REAL_DNA_UNAVAILABLE");},legacy)(),/REAL_DNA_UNAVAILABLE/);
 assert.equal(legacyReads,0);
 const legacyResult=await fn(async()=>null,async()=>null,async()=>{legacyReads++;return null;})();
 assert.equal(legacyResult.investorDNA,null);assert.equal(legacyReads,4);
});
test("REAL canonical goal read, provider identity/DNA and questionnaire route use authenticated server context only",()=>{
 const root="mobile/src/features/wealth-journey/";
 const canonical=read(root+"canonicalRealWealthContextService.js"),provider=read(root+"realGatecepWealthJourneyProviders.js");
 const runtime=read("mobile/src/features/investor-dna/realDNARuntime.js"),screen=read("mobile/app/real-investor-dna.js");
 const journey=read("mobile/app/wealth-journey.js");
 assert.match(canonical,/realSession \? loadServerRealInvestorContext\(realSession\) : loadInvestorContext\(\)/);
 assert.match(canonical,/bindCanonicalRealGoals\(investor, realSession, trackableGoals\)/);
 assert.match(canonical,/bindCanonicalRealDNA\(investor, realSession, investorContext\)/);
 assert.ok(provider.indexOf('if (await readRealGoalMode() === "REAL") {')<provider.indexOf('if (!contextCache) {'));
 assert.match(provider,/loadRealInvestorContextForProvider\(seedContext\)/);
 assert.match(runtime,/await captureRealDNASession\(bound.session\)/);
 assert.doesNotMatch(runtime,/userGetItem|userSetItem|AsyncStorage|localStorage/);
 assert.match(runtime,/EXPO_PUBLIC_REAL_LOCAL_DNA_ENABLED==="true"/);
 assert.match(screen,/const blank=\(\)=>\(\{goal:"",timeHorizon:"",marketDrop:"",contribution:"",experience:"",startingCapital:"",amount:"",confirmed:false\}\)/);
 assert.match(screen,/confirmServerRealDNA\(authority,command\)/);
 assert.match(screen,/setTimeout\(\(\)=>\{if\(current\(n\)\)invalidate\(\);\}/);
 assert.doesNotMatch(screen,/createInvestorDNA\(|practicePortfolio|userSetItem|userGetItem/);
 assert.match(journey,/router.push\("\/real-investor-dna"\)/);
 assert.ok(journey.indexOf("if (practiceMode)")<journey.indexOf("function ReadinessBanner"));
});

test("explicit zero and fractional starting capital are valid; invalid or absent capital never sends",async()=>{
 const f=fixture(),opened=await f.client.open();
 const {startingCapital,...without}=input;
 for(const value of [without,...[""," ","-1","1.001","1e5",null,Infinity,1e12+1].map(startingCapital=>({...input,startingCapital}))])
  await assert.rejects(f.client.confirm(opened.confirmationAuthority,value));
 assert.equal(f.calls.length,1);assert.equal(validateRealDNAConfirmation({...input,startingCapital:"0"}).startingCapital,0);
 assert.equal(command.startingCapital,25000.5);
});
test("older confirmed REAL DNA is restored with capital unrecorded, not inferred from browser data",async()=>{
 const {startingCapital,...legacy}=dna;
 const f=fixture({initial:legacy}),opened=await f.client.open();
 assert.equal(opened.status,"READY");assert.equal(Object.hasOwn(opened.dna,"startingCapital"),false);
 const context=buildScopedRealInvestorContext(ready(legacy),{...user,startingCapital:9999},owner);
 assert.equal(context.profile.startingCapital,null);assert.equal(context.practicePortfolio,null);
 await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code:"REAL_DNA_RELOAD_REQUIRED"});
 assert.equal(f.calls.length,1);
});
test("mismatched confirmed capital never verifies a write and no broker funds are created",async()=>{
 const f=fixture(),opened=await f.client.open();
 f.setResponse(()=>response({...ready({...dna,startingCapital:1}),created:true}));
 await assert.rejects(f.client.confirm(opened.confirmationAuthority,input),{code:"REAL_DNA_COMMIT_UNCONFIRMED"});
 const ctx=buildScopedRealInvestorContext(ready(),user,owner);
 assert.equal(ctx.profile.startingCapital,25000.5);
 for(const key of ["cash","availableCash","holdings","targetAmount","currentValue"])assert.equal(ctx.profile[key],undefined);
 assert.equal(ctx.practicePortfolio,null);
});
