import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {normalizeMarketBoardSnapshot,readMarketBoardSnapshot,expectedBoardEodDate,boardEvidenceLabel,createMarketBoardRefreshController} from "../../../mobile/src/services/markets/marketBoardAutoRefresh.js";
const NOW=Date.parse("2026-12-31T11:00:00Z"),DATE="2026-12-30",GEN="2026-12-30T12:21:00Z";
const payload=(overrides={})=>({ok:true,provider:"LOCAL_VERIFIED_EOD",valuationEligible:true,marketDate:DATE,generatedAt:GEN,count:2,
 data:[{symbol:"EQTY",price:100.5,priceSource:"LOCAL_VERIFIED_EOD",quotedAt:GEN,volume:100},{symbol:"SCOM",price:33.55,priceSource:"LOCAL_VERIFIED_EOD",quotedAt:GEN,volume:20}],...overrides});
test("native verified cache maps canonical aliases, preserves quote and source date; counts only priced rows",()=>{
 const s=normalizeMarketBoardSnapshot(payload(),NOW);
 assert.equal(s.verifiedRows.length,2);assert(s.rows.length>2);
 assert.equal(s.verifiedRows.find(r=>r.symbol==="EQT").price,100.5);assert.equal(s.verifiedRows.find(r=>r.symbol==="EQT").volume,100);
 assert.equal(s.marketDate,DATE);assert.equal(s.generatedAt,GEN);
 assert(s.rows.filter(r=>!r.hasVerifiedPrice).every(r=>r.price===null));
});
test("reject nonverified, synthetic, incomplete, duplicate, invalid, future and wrong session evidence",()=>{
 for(const p of [payload({valuationEligible:false}),payload({provider:"BUNDLED_EOD_REFERENCE"}),payload({count:3}),payload({data:[{symbol:"EQTY",price:100},{symbol:"EQT",price:101}]}),
 payload({data:[{symbol:"UNKNOWN",price:1},{symbol:"SCOM",price:33}]}),payload({data:[{symbol:"EQTY",price:-1},{symbol:"SCOM",price:33}]}),
 payload({marketDate:"2026-12-31"}),payload({generatedAt:"2027-01-01T00:00:00Z"}),payload({marketDate:"2026-02-31"})])assert.throws(()=>normalizeMarketBoardSnapshot(p,NOW));
});
test("same Nairobi weekday convention before/after EOD, weekend; no fabricated current-price label",()=>{
 assert.equal(expectedBoardEodDate(NOW),DATE);
 assert.equal(expectedBoardEodDate(Date.parse("2026-12-31T12:20:00Z")),"2026-12-31");
 assert.equal(expectedBoardEodDate(Date.parse("2027-01-03T20:00:00Z")),"2027-01-01");
 const s=normalizeMarketBoardSnapshot(payload(),NOW);
 assert.equal(boardEvidenceLabel(s,NOW),"VERIFIED_EOD");assert.equal(boardEvidenceLabel(s,NOW+86400000),"LAST_VERIFIED_EOD");
});
test("uses only fixed GateCEP cache GET; no external fetch, no credentials, no write",async()=>{
 let calls=0;
 const s=await readMarketBoardSnapshot("http://127.0.0.1:4000",{now:()=>NOW,fetchImpl:async(url,o)=>{
  calls++;assert.equal(url,"http://127.0.0.1:4000/prices");assert.equal(o.method,"GET");assert.equal(o.credentials,"omit");assert.equal(o.cache,"no-store");
  return {ok:true,json:async()=>payload()};
 }});
 assert.equal(calls,1);assert.equal(s.verifiedRows.length,2);
});
function timerHarness(){
 const timers=new Map();let next=0;
 return {timers,setTimer(f,ms){const id=++next;timers.set(id,{f,ms});return id;},clearTimer(id){timers.delete(id);},
  tick(ms){const el=[...timers].find(([,t])=>t.ms===ms);assert(el,"timer not found "+ms);timers.delete(el[0]);el[1].f();}};
}
const flush=()=>new Promise(r=>setImmediate(r));
test("active foreground schedules automatic refresh, no overlap, updates checks not source market date",async()=>{
 const t=timerHarness();let n=0,clock=NOW,states=[];
 const c=createMarketBoardRefreshController({...t,now:()=>clock,request:async()=>{n++;return normalizeMarketBoardSnapshot(payload(),clock);},onState:s=>states.push(s)});
 c.setActive(true);c.setActive(true);await flush();assert.equal(n,1);
 clock+=60000;t.tick(60000);await flush();assert.equal(n,2);assert.equal(states.at(-1).checks,2);assert.equal(states.at(-1).snapshot.generatedAt,GEN);assert.equal(states.at(-1).lastChecked,new Date(clock).toISOString());
 c.setActive(false);assert.equal(t.timers.size,0);
});
test("foreground failure and older response retain last good data with clear refresh failure",async()=>{
 const t=timerHarness();let n=0,last;
 const c=createMarketBoardRefreshController({...t,now:()=>NOW,request:async()=>{
  n++;if(n===2)throw Error("offline");return normalizeMarketBoardSnapshot(payload(n===3?{marketDate:"2026-12-29",generatedAt:"2026-12-29T12:21:00Z",data:payload().data.map(r=>({...r,quotedAt:"2026-12-29T12:21:00Z"}))}:{}),NOW);
 },onState:s=>last=s});
 c.setActive(true);await flush();t.tick(60000);await flush();
 assert.match(last.error,/Refresh failed/);assert.equal(last.snapshot.marketDate,DATE);
 t.tick(60000);await flush();assert.match(last.error,/Refresh failed/);assert.equal(last.snapshot.marketDate,DATE);
 t.tick(60000);await flush();assert.equal(last.error,"");c.setActive(false);
});
test("blur aborts and late result cannot render, subsequent focus safely reloads",async()=>{
 const t=timerHarness();let release,last,signal,n=0;
 const c=createMarketBoardRefreshController({...t,now:()=>NOW,onState:s=>last=s,request:({signal:s})=>{n++;signal=s;if(n===1)return new Promise(r=>release=r);return Promise.resolve(normalizeMarketBoardSnapshot(payload(),NOW));}});
 c.setActive(true);await flush();const first=c.reload();c.setActive(false);assert(signal.aborted);
 release(normalizeMarketBoardSnapshot(payload({marketDate:"2026-12-29",generatedAt:"2026-12-29T12:21:00Z",data:payload().data.map(r=>({...r,quotedAt:"2026-12-29T12:21:00Z"}))}),NOW));await first;await flush();assert.equal(last.snapshot,null);
 c.setActive(true);await flush();assert.equal(last.snapshot.marketDate,DATE);c.setActive(false);
});
test("timeout fails closed and schedules retry; no request while unfocused",async()=>{
 const t=timerHarness();let last,n=0;
 const c=createMarketBoardRefreshController({...t,now:()=>NOW,onState:s=>last=s,request:()=>{n++;return new Promise(()=>{});}});
 await c.reload();assert.equal(n,0);c.setActive(true);await flush();t.tick(12000);await flush();assert(last.error);assert.equal(last.snapshot,null);assert.equal(t.timers.size,1);c.setActive(false);assert.equal(t.timers.size,0);
});
test("shared Markets route alone uses the scoped foreground hook and labels independent of quote timestamp",()=>{
 const ui=readFileSync(new URL("../../../mobile/app/(tabs)/markets.js",import.meta.url),"utf8"),hook=readFileSync(new URL("../../../mobile/src/services/markets/useNativeMarketBoardData.js",import.meta.url),"utf8");
 assert.match(ui,/useNativeMarketBoardData\(\)/);assert.match(ui,/market\.verifiedRows\.length/);assert.match(ui,/Last checked/);assert.match(ui,/Market date/);assert.match(hook,/useFocusEffect/);assert.match(hook,/visibilitychange/);assert.match(hook,/setActive\(false\)/);
});
