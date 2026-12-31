// Exercise the exact candidate scheduler with isolated dependency fixtures.
// Neither the actual database, authoritative provider, socket nor vendor is imported.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const schedulerSource=new URL("../../src/modules/market-cache/marketCache.scheduler.js",import.meta.url);
async function fixture(t,enabled){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"h25b-scheduler-"));
 const cache=path.join(dir,"market-cache"),live=path.join(dir,"live-portfolio");
 await fs.mkdir(cache);await fs.mkdir(live);
 await fs.writeFile(path.join(dir,"package.json"),'{"type":"module"}');
 await fs.copyFile(schedulerSource,path.join(cache,"marketCache.scheduler.js"));
 const stub=(name,content)=>fs.writeFile(path.join(cache,name),content);
 await stub("marketCache.service.js",`export const refreshMarketCache=()=>globalThis.__h25b.refresh();export const getMarketCache=()=>globalThis.__h25b.cache();`);
 await stub("marketCache.socket.js",`export const emitMarketCacheUpdated=x=>globalThis.__h25b.emit(x);`);
 await stub("marketEodCollector.service.js",`export const collectVerifiedEodIfDue=()=>globalThis.__h25b.collect();`);
 await stub("nativeMarketShadowCollector.mjs",`export const collectNativeMarketShadowIfDue=x=>globalThis.__h25b.shadow(x);`);
 await fs.writeFile(path.join(live,"livePortfolio.service.js"),`export const broadcastPortfolioUpdatesForActiveUsers=()=>globalThis.__h25b.broadcast();`);
 const events=[],reference=Object.freeze({provider:"LOCAL_VERIFIED_EOD",marketDate:"2026-12-30",generatedAt:"2026-12-30T13:00:00Z",count:1,valuationEligible:true,data:Object.freeze([])});
 const control={
  collect:async()=>{events.push("collect");return {updated:false};},
  refresh:async()=>{events.push("refresh");return {...reference};},
  emit:x=>{events.push("emit");assert.equal(x.provider,"LOCAL_VERIFIED_EOD");},
  broadcast:async()=>{events.push("broadcast");},
  cache:()=>{events.push("cache");return reference;},
  shadow:async x=>{events.push("shadow");assert.equal(x,reference);},
  history:()=>{events.push("history");}
 };
 const originalEnv=process.env.NSE_DIRECT_SHADOW_ENABLED;
 if(enabled)process.env.NSE_DIRECT_SHADOW_ENABLED="true";else delete process.env.NSE_DIRECT_SHADOW_ENABLED;
 globalThis.__h25b=control;
 let tick;
 const interval=t.mock.method(globalThis,"setInterval",fn=>{tick=fn;return 123;});
 t.mock.method(globalThis,"clearInterval",()=>{});
 const module=await import(pathToFileURL(path.join(cache,"marketCache.scheduler.js")).href);
 t.after(async()=>{
  module.stopMarketCacheScheduler();delete globalThis.__h25b;
  if(originalEnv===undefined)delete process.env.NSE_DIRECT_SHADOW_ENABLED;else process.env.NSE_DIRECT_SHADOW_ENABLED=originalEnv;
  await fs.rm(dir,{recursive:true,force:true});
 });
 const flush=()=>new Promise(r=>setImmediate(r));
 const start=async()=>{module.startMarketCacheScheduler({afterMarketCycle:control.history});await flush();};
 return {events,control,start,tick:()=>tick(),flush,interval,module};
}
test("default-off scheduler preserves authoritative initial and interval cycles plus independent history",async t=>{
 const h=await fixture(t,false);await h.start();
 assert.deepEqual(h.events,["collect","refresh","emit","broadcast","history"]);
 await h.tick();await h.flush();
 assert.deepEqual(h.events,["collect","refresh","emit","broadcast","history","collect","refresh","emit","broadcast","history"]);
 assert.equal(h.interval.mock.callCount(),1);h.module.startMarketCacheScheduler();assert.equal(h.interval.mock.callCount(),1);
});
test("enabled native hook receives only existing cache, and pending shadow never blocks authoritative scheduler",async t=>{
 const h=await fixture(t,true);let release;const pending=new Promise(r=>release=r);
 h.control.shadow=async()=>{h.events.push("shadow");await pending;};
 await h.start();assert.deepEqual(h.events,["collect","refresh","emit","broadcast","history","cache","shadow"]);
 await h.tick();await h.flush();assert.equal(h.events.filter(e=>e==="emit").length,2);assert.equal(h.events.filter(e=>e==="shadow").length,2);
 release();await h.flush();
});
test("authoritative refresh failure does not prevent independent optional shadow; no false publish or history",async t=>{
 const h=await fixture(t,true);h.control.refresh=async()=>{h.events.push("refresh");throw Error("fixture failure");};
 await h.start();assert.deepEqual(h.events,["collect","refresh","cache","shadow"]);
});
test("shadow rejection is contained; next authoritative cycle stays unchanged",async t=>{
 const h=await fixture(t,true);h.control.shadow=async()=>{h.events.push("shadow");throw Error("private fixture failure");};
 await h.start();await h.tick();await h.flush();
 assert.equal(h.events.filter(e=>e==="emit").length,2);assert.equal(h.events.filter(e=>e==="history").length,2);
});
