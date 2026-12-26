import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {summarizeRealOperationalEvidence as summary,createRealOperationalEvidenceReadHandler as handler,OPERATIONAL_READ_SQL as SQL,REAL_OPERATIONAL_EVIDENCE_PATH as route} from "../../src/modules/portfolio/realOperationalEvidence.mjs";
import {classifyRealRequestPath} from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";
import {validateRealOperationalEvidence as validate,summarizeRealOperationalEvidence as present} from "../../../mobile/src/features/analytics/realOperationalEvidenceService.js";

const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const a="33333333-3333-4333-8333-333333333333",b="44444444-4444-4444-8444-444444444444";
const now="2026-12-28T16:00:00.000Z",updatedAt="2026-12-25T12:00:00.000Z",source="AUTHORITATIVE_BROKER_SNAPSHOT";
const link=(linkId,broker,clientNumber)=>({ownerId:owner,linkId,broker,clientNumber,status:"ACTIVE"});
const holding=(accountKey,symbol="SCOM")=>({ownerId:owner,accountKey,symbol,quantity:"2.5",source,updatedAt});
const cash=(accountKey,cashBalance="0")=>({ownerId:owner,accountKey,currency:"KES",cashBalance,source,updatedAt});
const hist=(linkId,accountKey,hasReady=true)=>({ownerId:owner,linkId,accountKey,hasReady});
const fixture=()=>({ownerId:owner,checkedAt:now,links:[link(a,"AIB-AXYS","001"),link(b,"ABC CAPITAL","DE-2")],
  holdings:[holding("AIB|001"),holding("ABC|DE-2")],cash:[cash("AIB|001"),cash("ABC|DE-2","45.25")],
  history:[hist(a,"AIB|001"),hist(b,"ABC|DE-2",false)]});
const check=(f,status,complete,ready)=>{const r=summary(f);assert.equal(r.status,status);assert.equal(r.completeLinks,complete);assert.equal(r.readyHistoryAccounts,ready);assert.deepEqual(validate(r),r);return r;};

test("two exact accounts, documented aliases, same symbol across accounts and genuine zero cash",()=>{
 const r=check(fixture(),"MATCHED",2,1);assert.equal(r.activeLinks,2);assert.equal(r.snapshotGroups,2);
 assert.equal(r.linksNeedingReview,0);assert.equal(r.groupsNeedingReview,0);
 assert.match(present(r).headline,/2 of 2/);assert.match(present(r).findings[0],/1 of 2/);
 assert.equal(Object.hasOwn(r,"score"),false);assert.doesNotMatch(JSON.stringify(r),/001|DE-2|SCOM|45\.25|11111111/);
});
test("optional absence or nonready history does not make verified account pair incomplete",()=>{
 const f=fixture();f.history=[];check(f,"MATCHED",2,0);
});
test("same broker different client, punctuation and leading zero changes never match",()=>{
 for(const key of ["AIB|1","AIB|002","AIB|00-1","ABC|001","AIBEXTRA|001"]){
  const f=fixture();f.holdings[0].accountKey=key;f.cash[0].accountKey=key;
  const r=check(f,"REVIEW_REQUIRED",1,0);assert.equal(r.linksNeedingReview,1);assert.equal(r.groupsNeedingReview,1);
 }
});
test("different raw aliases must not merge holdings and cash or two complete alias pairs",()=>{
 const f=fixture();f.cash[0].accountKey="AIB-AXYS|001";check(f,"REVIEW_REQUIRED",1,0);
 const g=fixture();g.holdings.push(holding("AIB AXYS|001"));g.cash.push(cash("AIB AXYS|001"));
 const r=check(g,"REVIEW_REQUIRED",1,0);assert.equal(r.groupsNeedingReview,2);
});
test("duplicate canonical link and unlinked groups stay visible as review rather than healthy",()=>{
 const f=fixture();f.links.push(link("55555555-5555-4555-8555-555555555555","AIB","001"));
 const r=check(f,"REVIEW_REQUIRED",1,0);assert.equal(r.linksNeedingReview,2);
 const g=fixture();g.cash.push(cash("ABC|NEW"));const q=check(g,"REVIEW_REQUIRED",2,1);assert.equal(q.groupsNeedingReview,1);
});
test("missing holdings or cash, duplicate cash or symbol, invalid quality and currency require review",()=>{
 const mutations=[
  f=>f.cash.shift(),f=>f.holdings.shift(),f=>f.cash.push(cash("AIB|001")),f=>f.holdings.push(holding("AIB|001")),
  f=>f.holdings[0].source="MANUAL",f=>f.holdings[0].quantity="0",f=>f.cash[0].cashBalance="NaN",f=>f.cash[0].currency="USD",
  f=>f.cash[0].updatedAt="2027-01-01T00:00:00.000Z",f=>f.holdings[0].updatedAt=null
 ];
 for(const mutate of mutations){const f=fixture();mutate(f);check(f,"REVIEW_REQUIRED",1,0);}
});
test("malformed account keys and malformed active links cannot hide findings",()=>{
 const f=fixture();f.links[0].clientNumber="";f.holdings[0].accountKey="-_|001";f.cash[0].accountKey="AIB||001";
 const r=check(f,"REVIEW_REQUIRED",1,0);assert.equal(r.linksNeedingReview,1);assert.equal(r.unkeyedSnapshotRows,2);
});
test("Practice aliases and Practice-origin rows excluded, not added to REAL coverage",()=>{
 const f=fixture();
 f.links.push(link("55555555-5555-4555-8555-555555555555","GBD","V1"));
 f.holdings.push(holding("GDB|V1"),{...holding("ABC|DEMO123"),source:"PRACTICE_LEDGER"});
 f.cash.push(cash("GateCEP Demo Broker|V1"));
 check(f,"MATCHED",2,1);
});
test("no accounts differs from orphaned snapshot evidence or an active link without a pair",()=>{
 const f=fixture();f.links=[];f.holdings=[];f.cash=[];f.history=[];
 assert.equal(check(f,"NO_ACCOUNT_EVIDENCE",0,0).activeLinks,0);
 f.holdings=[holding("AIB|001")];check(f,"REVIEW_REQUIRED",0,0);
 f.holdings=[];f.links=[link(a,"AIB","001")];check(f,"REVIEW_REQUIRED",0,0);
});
test("history must bind exact account and immutable link, cannot cure a mismatched snapshot",()=>{
 const f=fixture();f.history=[hist(b,"AIB|001"),hist(a,"AIB-AXYS|001"),hist(a,"AIB|1")];check(f,"MATCHED",2,0);
 f.history=[hist(a,"AIB|001")];f.cash[0].accountKey="AIB|002";check(f,"REVIEW_REQUIRED",1,0);
});
test("cross-owner data, inconsistent query rows and over-limit inputs fail closed",()=>{
 for(const kind of ["links","holdings","cash","history"]){const f=fixture();f[kind][0].ownerId=other;assert.throws(()=>summary(f));}
 const f=fixture();f.history.push(f.history[0]);assert.throws(()=>summary(f));
 const g=fixture();g.cash=Array.from({length:1001},()=>cash("AIB|001"));assert.throws(()=>summary(g));
});
test("mobile validator rejects missing fields, forged counts, wrong product and unexpected identifier",()=>{
 const r=summary(fixture());
 for(const change of [{productScope:"PRACTICE"},{completeLinks:3},{linksNeedingReview:1},{readyHistoryAccounts:3},{status:"REVIEW_REQUIRED"},{checkedAt:"invalid"},{ownerId:owner},{activeLinks:"2"}]){
  assert.throws(()=>validate({...r,...change}));assert.match(present({...r,...change}).headline,/unavailable/i);
 }
 assert.match(present(null).headline,/unavailable/i);assert.match(present({...r,completeLinks:null}).headline,/unavailable/i);
});
function request(overrides={}){
 return {method:"GET",path:route,user:{id:owner,role:"USER",status:"ACTIVE"},authSession:{id:"s",userId:owner},
  realAccess:{scope:"REAL_INVESTOR",userId:owner,sessionId:"s"},query:{},body:{},...overrides};
}
function mock(f=fixture(),options={}){
 const calls=[],release=[],connections=[];
 const result=rows=>({rows});
 const db={async query(sql,params=[]){
  calls.push({sql,params});
  if(options.failure===sql)throw Error("RAW_PRIVATE_DATABASE_ERROR");
  if(sql===SQL.eligible)return result(options.ineligible?[]:[{ownerId:owner,checkedAt:now}]);
  for(const key of ["links","holdings","cash","history"])if(sql===SQL[key])return result(f[key]);
  if(/^(BEGIN|SET LOCAL|ROLLBACK)/.test(sql))return result([]);
  throw Error("UNEXPECTED_QUERY");
 },release(discard){release.push(discard)}};
 return {pool:{async connect(){connections.push(1);return db;}},calls,release,connections};
}
async function run(req=request(),f=fixture(),options={}){
 const m=mock(f,options),headers={};let code,body;
 const res={set(name,val){headers[name]=val;return res;},status(val){code=val;return res;},json(val){body=val;return res;}};
 await handler({pool:m.pool,enabled:options.enabled??(()=>true)})(req,res);
 return {...m,headers,code,body};
}
test("read handler uses one read-only repeatable snapshot and owner parameters; rolls back then releases",async()=>{
 const r=await run();assert.equal(r.code,200);assert.deepEqual(r.body,summary(fixture()));
 assert.equal(r.headers["Cache-Control"],"no-store");assert.equal(r.connections.length,1);
 assert.equal(r.calls[0].sql,"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 assert.equal(r.calls.at(-1).sql,"ROLLBACK");assert.deepEqual(r.release,[false]);
 assert.deepEqual(r.calls.filter(x=>x.params.length).map(x=>x.params),Array.from({length:5},()=>[owner]));
 assert.equal(r.calls.filter(x=>/^SELECT/.test(x.sql)).length,5);
});
test("disabled, wrong path, wrong method, missing grant, other owner, admin, and override are denied without database access",async()=>{
 for(const req of [request({method:"POST"}),request({path:route+"/"}),request({realAccess:null}),request({user:{id:other,role:"USER",status:"ACTIVE"}}),request({user:{id:owner,role:"ADMIN",status:"ACTIVE"}}),request({authSession:{id:"different",userId:owner}})]){
  const r=await run(req);assert.equal(r.code,403);assert.equal(r.connections.length,0);
 }
 for(const req of [request({query:{ownerId:other}}),request({body:{ownerId:other}})]){
  const r=await run(req);assert.equal(r.code,400);assert.equal(r.connections.length,0);
 }
 const held=await run(request(),fixture(),{enabled:()=>false});assert.equal(held.code,503);assert.equal(held.connections.length,0);
});
test("ineligible user, query error, rollback error and runtime hold never return partial or private data",async()=>{
 const denied=await run(request(),fixture(),{ineligible:true});assert.equal(denied.code,403);assert.equal(denied.calls.filter(x=>x.params.length).length,1);assert.equal(denied.calls.at(-1).sql,"ROLLBACK");
 const failed=await run(request(),fixture(),{failure:SQL.history});assert.equal(failed.code,503);assert.deepEqual(failed.body,{ok:false,code:"REAL_OPERATIONAL_EVIDENCE_UNAVAILABLE"});assert.equal(failed.calls.at(-1).sql,"ROLLBACK");
 const rollback=await run(request(),fixture(),{failure:"ROLLBACK"});assert.equal(rollback.code,503);assert.deepEqual(rollback.release,[true]);
 let n=0;const held=await run(request(),fixture(),{enabled:()=>++n===1});assert.equal(held.code,503);
});
test("SQL anchors entitlement, current generation, immutable link, ready flags, and no writes",()=>{
 for(const sql of Object.values(SQL)){assert.match(sql,/^SELECT/);assert.match(sql,/\$1::uuid/);assert.doesNotMatch(sql,/\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|FOR SHARE|FOR UPDATE)\b/i);}
 assert.match(SQL.eligible,/e\.revoked_at IS NULL/);assert.match(SQL.eligible,/e\.expires_at>transaction_timestamp\(\)/);
 assert.match(SQL.history,/h\.authority_generation=a\.current_generation/);
 assert.match(SQL.history,/h\.broker_link_id=a\.broker_link_id/);
 assert.match(SQL.history,/h\.broker_account_key=a\.broker_account_key/);
 assert.match(SQL.history,/h\.fifo_eligible IS TRUE AND h\.can_affect_fifo IS TRUE/);
 assert.match(SQL.history,/l\.status='ACTIVE'/);
});
test("actual route stays within REAL global boundary and existing analytics focus and expiry guards",()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
 const server=read("../../src/server.js"),mobile=read("../../../mobile/app/unified-portfolio-analytics.js"),api=read("../../../mobile/src/features/portfolio/api/realReadOnlyApi.uat01j3.js");
 assert.equal(classifyRealRequestPath(route),"REAL");
 assert.match(server,/const dashboardReadAllowed =\s*req\.method === "GET" &&[\s\S]*?req\.path === REAL_OPERATIONAL_EVIDENCE_PATH/);
 assert.ok(server.indexOf("app.get(REAL_OPERATIONAL_EVIDENCE_PATH")>server.indexOf("return realProductionGrantRequired("));
 assert.ok(server.indexOf("app.get(REAL_OPERATIONAL_EVIDENCE_PATH")<server.indexOf('app.use("/user-portfolio", portfolioRoutes)'));
 assert.match(api,/realGet\("\/user-portfolio\/operational-evidence", \{ token, grant, expiry \}\)/);
 assert.match(mobile,/if \(readError instanceof RealReadAuthorizationError\) throw readError/);
 assert.ok(mobile.indexOf("await getRealOperationalEvidence()")<mobile.indexOf("const currentToken = await getStoredAccessToken()"));
 assert.ok(mobile.indexOf("expiry <= Date.now()",mobile.indexOf("const currentToken = await getStoredAccessToken()"))<mobile.indexOf("setAnalytics({ ...analyticsResult, operationalEvidence })"));
 assert.match(mobile,/Broker account evidence/);assert.match(mobile,/a complete operational health score has not been established/);
});
test("actual mobile read adapter denies Practice and rejects delayed session changes; never dispatches an owner override",async()=>{
 const apiSource=readFileSync(new URL("../../../mobile/src/features/portfolio/api/realReadOnlyApi.uat01j3.js",import.meta.url),"utf8");
 // Test-only dependency injection of the actual candidate adapter body. No fetch
 // to the network; realGet and getRealOperationalEvidence themselves are unchanged.
 const transformed=apiSource.replace(/^import[\s\S]*? from "[^"]+";\n/gm,"");
 assert.doesNotMatch(transformed,/^import /m);
 const validator=new URL("../../../mobile/src/features/analytics/realOperationalEvidenceService.js",import.meta.url).href;
 const stub=`
 import { validateRealOperationalEvidence } from ${JSON.stringify(validator)};
 const validateRealValuationHistory=()=>{throw Error("UNEXPECTED_HISTORY_VALIDATION")};
 let state; export function setTestState(s){state=s;}
 const API_URL="https://fixture.invalid";
 const getStoredAccessToken=async()=>state.token;
 const readProductMode=()=>state.mode;
 const getRealGrantExpiry=()=>state.expiry;
 const readRealGrant=()=>state.grant;
 const clearRealGrant=()=>{state.grant=null;state.cleared=true;};
 const fetch=(...args)=>state.fetch(...args);
 `;
 const api=await import("data:text/javascript;base64,"+Buffer.from(stub+transformed).toString("base64"));
 const data=summary(fixture()), call=[];
 const response=(status,value)=>({status,ok:status>=200&&status<300,text:async()=>JSON.stringify(value)});
 const state=()=>({token:"synthetic-token",mode:"REAL",grant:"synthetic-grant",expiry:Date.now()+20000,
   fetch:async(url,opts)=>{call.push({url,opts});return response(200,data);}});
 let s=state();api.setTestState(s);assert.deepEqual(await api.getRealOperationalEvidence(),data);
 assert.deepEqual(call.map(c=>c.url),["https://fixture.invalid/user-portfolio/operational-evidence"]);
 assert.equal(call[0].opts.method,"GET");assert.equal(call[0].opts.cache,"no-store");
 assert.equal(call[0].opts.headers["X-Real-Grant"],"synthetic-grant");
 s=state();s.mode="PRACTICE";api.setTestState(s);await assert.rejects(()=>api.getRealOperationalEvidence(),api.RealReadAuthorizationError);
 assert.equal(call.length,1);
 for(const field of ["token","grant","mode","expiry"]){
  s=state();s.fetch=async()=>{s[field]=null;return response(200,data);};api.setTestState(s);
  await assert.rejects(()=>api.getRealOperationalEvidence(),api.RealReadAuthorizationError);
 }
 s=state();s.fetch=async()=>response(403,{ok:false});api.setTestState(s);
 await assert.rejects(()=>api.getRealOperationalEvidence(),api.RealReadAuthorizationError);assert.equal(s.cleared,true);
 s=state();s.fetch=async()=>response(503,{ok:false,code:"UNAVAILABLE"});api.setTestState(s);
 await assert.rejects(()=>api.getRealOperationalEvidence(),e=>!(e instanceof api.RealReadAuthorizationError));assert.equal(s.cleared,undefined);
});
