import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRealValuationHistoryWorker as worker,createRealValuationHistoryReadHandler as reader} from "../../src/modules/portfolio-history/realValuationHistory.mjs";
import {validateRealValuationHistory as validate,buildRecordedValuationPlot as plot} from "../../../mobile/src/features/performance/realValuationHistoryService.js";

const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const source="AUTHORITATIVE_BROKER_SNAPSHOT";
const observedAt="2026-12-28T16:00:00.000Z",marketDate="2026-12-28",generatedAt="2026-12-28T14:00:00.000Z",updatedAt="2026-12-25T12:00:00.000Z";
const collectedAt="2026-12-28T14:10:00.000Z";
const row=(a,s,q)=>({ownerId:owner,accountKey:a,symbol:s,quantity:q,source,updatedAt});
const cash=(a,q)=>({ownerId:owner,accountKey:a,currency:"KES",cashBalance:q,source,updatedAt});
const fixture=()=>({
 marketReady:true,eligible:true,existing:false,insertRows:1,
 links:[{ownerId:owner,broker:"AIB-AXYS",clientNumber:"a1",status:"ACTIVE"},
 {ownerId:owner,broker:"ABC",clientNumber:"b1",status:"ACTIVE"}],
 holdings:[row("AIB|A1","EQT","2.5"),row("ABC|B1","SCOM","10")],
 cash:[cash("AIB|A1","40.25"),cash("ABC|B1","0")],
 market:[{id:"123",provider:"LOCAL_VERIFIED_EOD",coverage:"FULL_MARKET",marketDate,generatedAt,collectedAt,quoteCount:2,payloadHash:"a".repeat(64)}],
 quotes:[{snapshotId:"123",symbol:"EQT",price:"10",quotedAt:generatedAt},{snapshotId:"123",symbol:"SCOM",price:"2.5",quotedAt:generatedAt}]
});
function mocked(f=fixture()){
 const calls=[],inserts=[],released=[];
 const result=rows=>({rows,rowCount:rows.length});
 const db={
   async query(sql,params=[]){
     calls.push({scope:"transaction",sql,params});
     if(/^(BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(sql))return result([]);
     if(sql.includes('AS "observedAt"')&&sql.startsWith("SELECT to_char(transaction_timestamp"))return result([{observedAt,marketDate}]);
     if(sql.includes("FOR SHARE OF u,e"))return result(f.eligible?[{ownerId:owner}]:[]);
     if(sql.startsWith("SELECT 1 FROM public.real_portfolio_valuation_observations"))return result(f.existing?[{}]:[]);
     if(sql.includes("FROM public.market_eod_snapshots"))return result(f.market);
     if(sql.includes("FROM public.user_broker_links"))return result(f.links);
     if(sql.includes("FROM public.user_portfolios"))return result(f.holdings);
     if(sql.includes("FROM public.user_cash_balances"))return result(f.cash);
     if(sql.includes("FROM public.market_eod_quotes"))return result(f.quotes);
     if(sql.startsWith("INSERT INTO public.real_portfolio_valuation_observations")){
       if(f.failInsert)throw Error("DATABASE_ERROR_WITH_SENSITIVE_DETAILS");
       inserts.push({sql,params});return {rows:[],rowCount:f.insertRows};
     }
     throw Error("unexpected query "+sql);
   },
   release(discard){released.push(discard);}
 };
 const pool={
   async query(sql,params=[]){
     calls.push({scope:"pool",sql,params});
     if(sql.startsWith("SELECT 1 FROM public.market_eod_snapshots"))return result(f.marketReady?[{}]:[]);
     if(sql.startsWith("SELECT u.id::text"))return result([{ownerId:owner}]);
     throw Error("unexpected pool query");
   },
   async connect(){return db}
 };
 return {pool,calls,inserts,released};
}
async function run(f,enabled=()=>true){
 const m=mocked(f);const logs=[];
 const result=await worker({pool:m.pool,enabled,log:r=>logs.push(r)})();
 return {...m,result,logs};
}
const outcome=(r,key)=>assert.equal(r.result.counts[key],1);

test("writer uses active REAL subscription, exact linked accounts, DB time and append-only observation",async()=>{
 const r=await run(fixture());
 outcome(r,"CAPTURED");
 assert.equal(r.inserts.length,1);
 const {sql,params}=r.inserts[0];
 assert.equal(params[0],owner);assert.equal(params[1],marketDate);assert.equal(params[2],observedAt);
 assert.equal(params[10],"50.00");assert.equal(params[11],"40.25");
 assert.equal(params[12],2);assert.equal(params[13],2);
 assert.match(sql,/ON CONFLICT \(owner_id,market_date\) DO NOTHING/);
 assert.match(sql,/clock_timestamp\(\).*Africa\/Nairobi/);
 assert.doesNotMatch(sql,/DO UPDATE/);
 assert.match(r.calls.find(c=>c.sql.includes("FOR SHARE OF u,e")).sql,/e.starts_at <= transaction_timestamp\(\).*\n.*e.expires_at > transaction_timestamp\(\) AND e.revoked_at IS NULL/);
 assert.equal(r.calls.find(c=>c.scope==="transaction").sql,"BEGIN ISOLATION LEVEL REPEATABLE READ");
 for(const call of r.calls.filter(c=>c.scope==="transaction" && /FROM public\.(user_broker_links|user_portfolios|user_cash_balances)/.test(c.sql)))assert.deepEqual(call.params,[owner]);
 assert.equal(r.calls.at(-1).sql,"COMMIT");assert.deepEqual(r.released,[false]);
 assert.equal(JSON.stringify(r.logs).includes(owner),false);
 assert.equal(JSON.stringify(r.logs).includes("40.25"),false);
});
test("disabled and stale-market cycles do not connect to owner writer or insert",async()=>{
 const off=await run(fixture(),()=>false);assert.equal(off.result.status,"DISABLED");assert.equal(off.calls.length,0);
 const f=fixture();f.marketReady=false;const r=await run(f);
 assert.equal(r.result.status,"SAME_DAY_EOD_UNAVAILABLE");assert.equal(r.calls.length,1);assert.equal(r.inserts.length,0);
});
test("missing or expired owner eligibility, existing record, and duplicate insert never overwrite",async()=>{
 const denied=fixture();denied.eligible=false;const d=await run(denied);outcome(d,"NOT_ELIGIBLE");assert.equal(d.inserts.length,0);
 const already=fixture();already.existing=true;const a=await run(already);outcome(a,"ALREADY_CAPTURED");assert.equal(a.inserts.length,0);
 const duplicate=fixture();duplicate.insertRows=0;const b=await run(duplicate);outcome(b,"DUPLICATE_OR_CAPTURE_WINDOW_CLOSED");
});
test("active link inventory cannot be silently reduced and broker aliases cannot be double counted",async()=>{
 for (const mutate of [
  f=>f.links.push({ownerId:owner,broker:"NCBA",clientNumber:"x",status:"ACTIVE"}),
  f=>f.links.pop(),
  f=>f.cash[0].accountKey="AIB-AXYS|A1",
  f=>f.holdings.push(row("AIB-AXYS|A1","EQT","1")),
  f=>f.links.push({...f.links[0],broker:"AIB"}),
  f=>f.holdings[0].ownerId=other,
  f=>f.cash[0].ownerId=other
 ]){
   const f=fixture();mutate(f);const r=await run(f);outcome(r,"INCOMPLETE_ACCOUNT_INVENTORY");assert.equal(r.inserts.length,0);
 }
});
test("recognized PRACTICE rows excluded, REAL invalid source and missing cash fail closed",async()=>{
 const f=fixture();f.links.push({ownerId:owner,broker:"GDB",clientNumber:"fake",status:"ACTIVE"});
 f.holdings.push({...row("GDB|FAKE","EQT","100000"),source:"PRACTICE"});f.cash.push({...cash("GDB|FAKE","900000"),source:"PRACTICE"});
 const r=await run(f);outcome(r,"CAPTURED");assert.equal(r.inserts[0].params[10],"50.00");assert.equal(r.inserts[0].params[11],"40.25");
 const bad=fixture();bad.holdings[0].source="UNKNOWN";const a=await run(bad);outcome(a,"HOLDING_SCOPE_OR_SOURCE_MISMATCH");assert.equal(a.inserts.length,0);
 const missing=fixture();missing.cash.pop();const b=await run(missing);outcome(b,"INCOMPLETE_ACCOUNT_EVIDENCE");assert.equal(b.inserts.length,0);
});
test("missing held quotes, wrong day or missing same-day snapshot cannot become observations",async()=>{
 const f=fixture();f.quotes.pop();f.market[0].quoteCount=1;const a=await run(f);outcome(a,"HELD_SYMBOL_EOD_UNAVAILABLE");assert.equal(a.inserts.length,0);
 const old=fixture();old.market[0].marketDate="2026-12-25";const b=await run(old);outcome(b,"EOD_NOT_CURRENT_NAIROBI_DAY");assert.equal(b.inserts.length,0);
 const none=fixture();none.market=[];const c=await run(none);outcome(c,"SAME_DAY_EOD_UNAVAILABLE");assert.equal(c.inserts.length,0);
});
test("failed writes roll back and release transaction without leaking database error detail",async()=>{
 const f=fixture();f.failInsert=true;const r=await run(f);
 outcome(r,"CAPTURE_FAILED");assert.equal(r.calls.at(-1).sql,"ROLLBACK");assert.deepEqual(r.released,[false]);
 assert.equal(JSON.stringify(r.logs).includes("SENSITIVE_DETAILS"),false);
});
test("slow scheduler cycles do not overlap",async()=>{
 const m=mocked();let resume;
 const block=new Promise(resolve=>{resume=resolve;});
 const query=m.pool.query;
 m.pool.query=async(...args)=>{await block;return query(...args)};
 const cycle=worker({pool:m.pool,enabled:()=>true});
 const first=cycle();
 assert.equal((await cycle()).status,"BUSY");
 resume();assert.equal((await first).counts.CAPTURED,1);
});
const observed={marketDate,observedAt,holdingsValue:"50.00",availableCash:"40.25",netWorth:"90.25"};
const req=()=>({user:{id:owner,status:"ACTIVE",role:"USER"},authSession:{id:"session",userId:owner},realAccess:{scope:"REAL_INVESTOR",userId:owner,sessionId:"session"},query:{}});
async function callRead({request=req(),enabled=true,records=[observed],error=false}={}){
 const calls=[];const res={headers:{},set(k,v){this.headers[k]=v;return this;},status(v){this.code=v;return this;},json(v){this.body=v;return this;}};
 const pool={async query(sql,params){calls.push({sql,params});if(error)throw Error("private SQL");return {rows:records}}};
 await reader({pool,enabled:()=>enabled})(request,res);
 return {res,calls};
}
test("read is exact aggregate GET scope with trusted owner parameter and no-store",async()=>{
 const r=await callRead({records:[{...observed,ownerId:owner,evidenceHash:"SECRET",valuationComponents:[1]}]});
 assert.equal(r.res.code,200);assert.equal(r.res.headers["Cache-Control"],"no-store");
 assert.deepEqual(r.calls[0].params,[owner]);assert.match(r.calls[0].sql,/WHERE owner_id=a.id/);
 assert.deepEqual(r.res.body.observations,[observed]);
 assert.equal(r.res.body.scope,"REAL_INVESTOR");
 assert.doesNotMatch(JSON.stringify(r.res.body),/SECRET|ownerId|valuationComponents/);
});
test("held, grantless, Practice/admin, mismatched owner and user query override cannot access data",async()=>{
 const disabled=await callRead({enabled:false});assert.equal(disabled.res.code,503);assert.equal(disabled.calls.length,0);
 for (const mutate of [
  q=>{q.realAccess=null},q=>{q.realAccess.scope="PRACTICE"},q=>{q.user.role="ADMIN"},
  q=>{q.realAccess.userId=other},q=>{q.authSession.userId=other},q=>{q.realAccess.sessionId="wrong"}
 ]){
   const q=req();mutate(q);const r=await callRead({request:q});assert.equal(r.res.code,403);assert.equal(r.calls.length,0);
 }
 const q=req();q.query={ownerId:other};const r=await callRead({request:q});assert.equal(r.res.code,400);assert.equal(r.calls.length,0);
});
test("empty observation store differs from revoked eligibility and unavailable database",async()=>{
 const empty=await callRead({records:[{marketDate:null}]});assert.equal(empty.res.body.status,"EMPTY");assert.deepEqual(empty.res.body.observations,[]);
 const denied=await callRead({records:[]});assert.equal(denied.res.code,403);
 const failed=await callRead({error:true});assert.equal(failed.res.code,503);assert.equal(failed.res.body.code,"REAL_VALUATION_HISTORY_UNAVAILABLE");
});
test("mobile validates scope, ordering, same Nairobi date, exact cents and excludes false performance returns",async()=>{
 const r=await callRead();const ok=validate(r.res.body);
 assert.equal(ok.observations[0].netWorthCents,9025);
 assert.equal("return" in ok.observations[0],false);
 for(const change of [
  x=>{x.scope="PRACTICE"},x=>{x.source="LOCAL_STORAGE"},x=>{x.status="EMPTY"},
  x=>{x.observations[0].netWorth="90.24"},x=>{x.observations[0].availableCash=null},
  x=>{x.observations[0].observedAt="2026-12-28T21:00:00.000Z"},
  x=>{x.observations.push({...x.observations[0]})},x=>{x.hasMore=true}
 ]){
   const copy=structuredClone(r.res.body);change(copy);assert.throws(()=>validate(copy),/HISTORY_/);
 }
 const old={...observed,marketDate:"2026-12-25",observedAt:"2026-12-25T16:00:00.000Z"};
 const middle={...observed,marketDate:"2026-12-27",observedAt:"2026-12-27T16:00:00.000Z"};
 const points=plot(validate({...r.res.body,observations:[observed,middle,old]}).observations).points;
 assert.equal(points.length,3);assert.ok(Math.abs((points[1].x-points[0].x)*0.5-(points[2].x-points[1].x))<0.000001);
 assert.equal(plot(ok.observations),null);
});
test("actual scheduler, exact grant boundary allowlist and main-page presentation remain connected with opt-in",()=>{
 const root=new URL("../../../",import.meta.url);
 const read=f=>readFileSync(new URL(f,root),"utf8");
 const server=read("backend/src/server.js"),scheduler=read("backend/src/modules/market-cache/marketCache.scheduler.js");
 const app=read("mobile/app/performance.js"),api=read("mobile/src/features/portfolio/api/realReadOnlyApi.uat01j3.js");
 assert.match(server,/process\.env\.REAL_HISTORICAL_EVIDENCE_ENABLED === "true"/);
 assert.match(server,/deployedHistoricalEvidenceAuthorized\(\) &&\s*req.method === "GET" && req.path === "\/portfolio-performance\/valuations"/);
 assert.match(server,/deployedRealValuationReadAllowed \|\|/);
 assert.ok(server.indexOf("return realProductionGrantRequired(")<server.indexOf('app.get("/portfolio-performance/valuations"'));
 assert.match(server,/const afterMarketCycle = deployedHistoricalEvidenceAuthorized\(\)/);
 assert.match(server,/startVerifiedNewsScheduler\(\)/);
 assert.ok(scheduler.indexOf("await collectVerifiedEodIfDue()")<scheduler.indexOf("Promise.resolve().then(afterMarketCycle)"));
 assert.ok(scheduler.indexOf("await refreshMarketCache()")<scheduler.indexOf("Promise.resolve().then(afterMarketCycle)"));
 assert.match(app,/await loadAuthorizedRealAnalytics\(\)/);
 assert.match(app,/await getRealValuationHistory\(\)/);
 assert.match(app,/subscribePracticeSelection/);
 assert.match(app,/setSnapshots\(\[\]\)/);
 assert.doesNotMatch(app,/setSnapshots\(history/);
 assert.match(app,/Recorded net worth is not investment return/);
 assert.match(app,/getRealGrantExpiry\(historyToken\) !== expiry/);
 assert.match(api,/realGet\("\/portfolio-performance\/valuations", \{ token, grant, expiry \}\)/);
 assert.match(api,/validateRealValuationHistory\(result\)/);
});
