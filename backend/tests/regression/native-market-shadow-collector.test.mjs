import test from "node:test";
import assert from "node:assert/strict";
import { createNativeMarketShadowCollector } from "../../src/modules/market-cache/nativeMarketShadowCollector.mjs";

const DATE="2026-12-30", AT="2026-12-30T13:00:00Z";
const flags=()=>({NSE_DIRECT_SHADOW_ENABLED:"true",NSE_DIRECT_MANSA_ACCESS_APPROVED:"true",NSE_DIRECT_MARKETLENS_ACCESS_APPROVED:"true"});
const row=(s,p)=>`<tr><td>1</td><td><span>${s}</span></td><td>${p}</td><td>0</td><td>0</td><td>1</td><td>1</td><td>1</td></tr>`;
const mansa=(rows=row("EQTY","100.25"),date="on Wednesday, 30 December 2026",update="Updated 30 Dec 2026, 18:01 GMT+3")=>`<p>${date}</p><p>${update}</p><tbody>${rows}</tbody>`;
const record=(symbol,current_price,extra={})=>({symbol,current_price,price_date:DATE,is_active:true,is_price_stale:false,...extra});
function lens(records=[record("EQTY",100.25)]){
 const pool=[null,null,{"securities-list":3},{data:4},[]];
 for(const rec of records){pool[4].push(pool.length);const obj={};pool.push(obj);for(const [k,v] of Object.entries(rec)){obj[k]=pool.length;pool.push(v);}}
 return `<script id="__NUXT_DATA__">${JSON.stringify(pool)}</script>`;
}
const response=html=>new Response(html,{headers:{"content-type":"text/html"}});
const verified=(rows=[{symbol:"EQTY",price:100.25}],extra={})=>({provider:"LOCAL_VERIFIED_EOD",valuationEligible:true,marketDate:DATE,data:rows,...extra});
const isMansa=url=>url==="https://www.mansamarkets.com/kenya";
function harness({env=flags(),at=AT,fetchOverride,logOverride}={}){
 let time=new Date(at);const calls=[],logs=[];
 const runner=createNativeMarketShadowCollector({
  env,now:()=>time,log:logOverride??(x=>logs.push(x)),
  fetchImpl:async(url,options)=>{
   calls.push(url);assert(["https://www.mansamarkets.com/kenya","https://marketlens360.com/stocks"].includes(url));
   assert.equal(options.method,"GET");assert.equal(options.redirect,"error");assert.equal(options.credentials,"omit");
   return fetchOverride?fetchOverride(url,options):response(isMansa(url)?mansa():lens());
  }
 });
 return {runner,calls,logs,env,moveTo:v=>{time=new Date(v);}};
}
test("default-off even with access flags, and exact true required",async()=>{
 for(const env of [{},{...flags(),NSE_DIRECT_SHADOW_ENABLED:"TRUE"}, {...flags(),NSE_DIRECT_SHADOW_ENABLED:"false"}]){
  const h=harness({env});assert.equal((await h.runner.runIfDue()).status,"DISABLED");assert.equal(h.calls.length,0);
 }
});
test("per-source explicit access, no implicit fallback or vendor request",async()=>{
 const h=harness({env:{NSE_DIRECT_SHADOW_ENABLED:"true"}});assert.equal((await h.runner.runIfDue()).status,"SOURCE_ACCESS_REVIEW_REQUIRED");
 h.env.NSE_DIRECT_MARKETLENS_ACCESS_APPROVED="true";const result=await h.runner.runIfDue();
 assert.equal(result.status,"OBSERVED");assert.deepEqual(h.calls,["https://marketlens360.com/stocks"]);
 assert.equal(result.crossSourceCounts.EXACT_REPORTED_PRICE,0);
});
test("Nairobi policy: before close and weekends do not collect",async()=>{
 for(const at of ["2026-12-30T12:19:59Z","2027-01-02T13:00:00Z","2027-01-03T13:00:00Z"]){
  const h=harness({at});assert.equal((await h.runner.runIfDue()).status,"NOT_DUE");assert.equal(h.calls.length,0);
 }
});
test("cutoff invalid and clock invalid fail closed",async()=>{
 const h=harness({at:"invalid"});assert.equal((await h.runner.runIfDue()).status,"INVALID_CLOCK");
 const original=process.env.MARKET_EOD_COLLECTION_HOUR;try{
  process.env.MARKET_EOD_COLLECTION_HOUR="invalid";const b=harness();
  assert.equal((await b.runner.runIfDue()).status,"INVALID_EOD_POLICY");assert.equal(b.calls.length,0);
 }finally{if(original===undefined)delete process.env.MARKET_EOD_COLLECTION_HOUR;else process.env.MARKET_EOD_COLLECTION_HOUR=original;}
});
test("both sources compare with same-date canonical verified reference; all observations stay non-authoritative",async()=>{
 const h=harness(),snapshot=verified();const previous=structuredClone(snapshot);
 const r=await h.runner.runIfDue(snapshot);
 assert.equal(r.referenceStatus,"SAME_SESSION_LOCAL_VERIFIED_EOD");assert.equal(r.referenceCount,1);
 assert.equal(r.crossSourceCounts.EXACT_REPORTED_PRICE,1);assert.equal(r.sources.MANSA_MARKETS.referenceComparison.EXACT_REPORTED_PRICE,1);
 assert.equal(r.sources.MARKETLENS360.referenceComparison.EXACT_REPORTED_PRICE,1);
 assert.equal(r.valuationEligible,false);assert.equal(r.publicationAuthorized,false);assert.deepEqual(snapshot,previous);
 const status=h.runner.getStatus();assert.equal(status.latest.comparison.rows.find(x=>x.symbol==="EQT").valuationEligible,false);
 status.latest.observations.MANSA_MARKETS.rows[0].reportedPrice=999;
 assert.equal(h.runner.getStatus().latest.observations.MANSA_MARKETS.rows[0].reportedPrice,100.25);
 assert(!JSON.stringify(h.logs).includes("100.25"));assert(!JSON.stringify(h.logs).includes("https://"));
});
test("same-session reference required; other provider, stale date, unknown and duplicate canonical symbols rejected",async()=>{
 for(const snapshot of [verified(undefined,{marketDate:"2026-12-29"}),verified(undefined,{provider:"APIFY_NSE"}),verified(undefined,{valuationEligible:false}),
  verified([{symbol:"EQTY",price:100.25},{symbol:"EQT",price:100.25},{symbol:"NOTEXIST",price:20}])]){
  const h=harness();const r=await h.runner.runIfDue(snapshot);
  assert.equal(r.referenceStatus,"NO_SAME_SESSION_VERIFIED_REFERENCE");assert.equal(r.referenceCount,0);
  assert.equal(r.sources.MANSA_MARKETS.referenceComparison.NOT_COMPARABLE,1);
 }
});
test("date, source stale/active flags and differing reported price remain distinct",async()=>{
 const h=harness({fetchOverride:url=>response(isMansa(url)?mansa(row("EQTY","100.25")+row("SCOM","33.35"),"on Tuesday, 29 December 2026"):lens([record("EQTY",100.25),record("SCOM",33.35,{is_price_stale:true}),record("KCB",88,{is_active:false}),record("BAT",497)]))});
 const r=await h.runner.runIfDue(verified([{symbol:"EQT",price:100.25},{symbol:"SCOM",price:33.35},{symbol:"KCB",price:88},{symbol:"BAT",price:496}]));
 assert.equal(r.sources.MANSA_MARKETS.dateDisagreement,true);assert.equal(r.sources.MANSA_MARKETS.referenceComparison.NOT_COMPARABLE,2);
 assert.equal(r.sources.MARKETLENS360.referenceComparison.EXACT_REPORTED_PRICE,1);assert.equal(r.sources.MARKETLENS360.referenceComparison.NOT_COMPARABLE,2);
 assert.equal(r.sources.MARKETLENS360.referenceComparison.DIFFERENT_REPORTED_PRICE,1);assert.equal(r.crossSourceCounts.EXACT_REPORTED_PRICE,0);
});
test("concurrent cycles and retry window bound requests; retries after one hour",async()=>{
 let release;const pending=new Promise(r=>{release=r;});
 const h=harness({fetchOverride:async url=>{await pending;return response(isMansa(url)?mansa():lens());}});
 const first=h.runner.runIfDue();assert.equal((await h.runner.runIfDue()).status,"COLLECTION_IN_PROGRESS");
 release();await first;assert.equal(h.calls.length,2);
 h.moveTo("2026-12-30T13:59:59Z");assert.equal((await h.runner.runIfDue()).status,"RETRY_WINDOW");
 h.moveTo("2026-12-30T14:00:00Z");await h.runner.runIfDue();assert.equal(h.calls.length,4);
});
test("partial and total failures retain prior successful evidence separately, never re-use it as current",async()=>{
 let mode=0;const h=harness({fetchOverride:url=>{if(mode===2||(mode===1&&isMansa(url)))throw Error("PRIVATE ERROR BODY");return response(isMansa(url)?mansa():lens());}});
 assert.equal((await h.runner.runIfDue()).status,"OBSERVED");
 mode=1;h.moveTo("2026-12-30T14:00:00Z");
 const part=await h.runner.runIfDue();assert.equal(part.status,"PARTIAL");assert.equal(part.crossSourceCounts.EXACT_REPORTED_PRICE,0);
 assert(!h.runner.getStatus().latest.observations.MANSA_MARKETS);assert(h.runner.getStatus().lastSuccessful.MANSA_MARKETS);
 mode=2;h.moveTo("2026-12-30T15:00:00Z");assert.equal((await h.runner.runIfDue()).status,"FAILED_OR_HELD");
 assert.deepEqual(Object.keys(h.runner.getStatus().latest.observations),[]);assert.equal(Object.keys(h.runner.getStatus().lastSuccessful).length,2);
 assert(!JSON.stringify(h.logs).includes("PRIVATE ERROR BODY"));
});
test("access revoked while collecting: later provider not called and revoked result not compared",async()=>{
 const env=flags();const h=harness({env,fetchOverride:()=>{env.NSE_DIRECT_SHADOW_ENABLED="false";return response(mansa());}});
 assert.equal((await h.runner.runIfDue()).status,"FAILED_OR_HELD");assert.equal(h.calls.length,1);
 assert.equal(Object.keys(h.runner.getStatus().lastSuccessful).length,0);
});
test("logging failure isolated from successful observations",async()=>{
 const h=harness({logOverride:()=>{throw Error("log failure");}});assert.equal((await h.runner.runIfDue()).status,"OBSERVED");
 assert.equal(h.runner.getStatus().running,false);
});
