// Public, read-only feed boundary. No credentials, writes, jobs or provider switching.
import { NSE_SECURITIES } from "../../data/nseSecurityMaster.js";
const URLS=Object.freeze({market:"https://nse.gatecep.com/snapshot.json",news:"https://nse.gatecep.com/news-snapshot.json"});
const DAY=86400000, LIMIT=2*1024*1024;
const canonical=new Map();
for(const s of NSE_SECURITIES)for(const key of [s.symbol,...(s.aliases??[])]){
 if(canonical.has(key)&&canonical.get(key)!==s.symbol)throw Error("BOARD_ALIAS_COLLISION");
 canonical.set(key,s.symbol);
}
export const boardCanonicalSymbol=s=>typeof s==="string"&&/^[A-Z0-9.]{1,16}$/.test(s)?canonical.get(s)??null:null;
const day=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:null;
const ts=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&day(v.slice(0,10))?Date.parse(v):NaN;
const timely=(v,now,max)=>Number.isFinite(ts(v))&&ts(v)<=now+300000&&now-ts(v)<=max;
const positive=v=>typeof v==="number"&&Number.isFinite(v)&&v>0;
const nairobi=t=>{const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(t)).map(p=>[p.type,p.value]));return parts.year+"-"+parts.month+"-"+parts.day;};
export async function readPublicBoardFeed(kind,{fetchImpl=globalThis.fetch}={}){
 if(!Object.hasOwn(URLS,kind))throw Error("BOARD_FEED_UNKNOWN");
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
  const response=await fetchImpl(URLS[kind],{method:"GET",redirect:"error",signal:controller.signal,credentials:"omit",cache:"no-store",headers:{accept:"application/json"}});
  if(!response.ok||!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type")??""))throw Error("BOARD_RESPONSE_INVALID");
  if(Number(response.headers.get("content-length")??0)>LIMIT)throw Error("BOARD_RESPONSE_TOO_LARGE");
  if(!response.body?.getReader)throw Error("BOARD_RESPONSE_BODY_UNAVAILABLE");
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>LIMIT){await reader.cancel();throw Error("BOARD_RESPONSE_TOO_LARGE");}chunks.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  const payload=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if(!payload||typeof payload!=="object"||Array.isArray(payload))throw Error("BOARD_RESPONSE_SCHEMA");
  return payload;
 }finally{clearTimeout(timer);}
}
// One in-flight request and short cache/backoff per process. No investor-specific contents.
export function createBoardFeedReader({load=readPublicBoardFeed,clock=Date.now}={}){
 const slots=new Map();
 return async kind=>{
  if(!Object.hasOwn(URLS,kind))throw Error("BOARD_FEED_UNKNOWN");
  const slot=slots.get(kind)??{};slots.set(kind,slot);
  if(slot.pending)return slot.pending;
  if(slot.expires>clock()){if(slot.failed)throw Error("BOARD_TEMPORARILY_UNAVAILABLE");return slot.value;}
  slot.pending=(async()=>{try{slot.value=await Promise.resolve().then(()=>load(kind));slot.failed=false;slot.expires=clock()+300000;return slot.value;}
   catch{slot.value=null;slot.failed=true;slot.expires=clock()+60000;throw Error("BOARD_TEMPORARILY_UNAVAILABLE");}
   finally{slot.pending=null;}})();
  return slot.pending;
 };
}
export const loadBoardFeed=createBoardFeedReader();
// Read-only coverage diagnosis. A recent collection timestamp does not prove an EOD price.
// Never returns valuationEligible=true, even when every quote matches the master.
export function assessBoardPriceCoverage(snapshot,{now=Date.now(),marketDate}={}){
 const expected=new Set(NSE_SECURITIES.map(s=>s.symbol));
 const fail=reason=>({status:"REVIEW_REQUIRED",reason,valuationEligible:false,expectedSymbols:expected.size});
 if(!Number.isFinite(now)||!timely(snapshot?.fetchedAt,now,7*DAY)||!Array.isArray(snapshot.stocks)||snapshot.stocks.length<1||snapshot.stocks.length>250)return fail("INVALID_OR_STALE_MARKET_SNAPSHOT");
 const maxDate=nairobi(Math.min(now,ts(snapshot.fetchedAt)));
 const date=day(marketDate);
 if(!date||date>maxDate)return fail("EXPECTED_MARKET_DATE_REQUIRED");
 const seen=new Map(),duplicates=new Set();let unsupported=0;
 for(const row of snapshot.stocks){
  const symbol=boardCanonicalSymbol(row?.symbol);
  if(!symbol){unsupported++;continue;}
  if(seen.has(symbol))duplicates.add(symbol);
  seen.set(symbol,row);
 }
 const rows=[],missing=[],flagged=[],wrongDate=[],invalid=[];
 for(const symbol of expected){
  const row=seen.get(symbol);
  if(!row){missing.push(symbol);continue;}
  if(duplicates.has(symbol))continue;
  if(row.stale!==false){flagged.push(symbol);continue;}
  if(!day(row.priceDate)||row.priceDate!==date){wrongDate.push(symbol);continue;}
  if(!positive(row.price)){invalid.push(symbol);continue;}
  rows.push({symbol,price:row.price,priceDate:row.priceDate});
 }
 return {status:"SHADOW_ONLY",marketDate:date,snapshotFetchedAt:new Date(ts(snapshot.fetchedAt)).toISOString(),expectedSymbols:expected.size,
  receivedRows:snapshot.stocks.length,usableRows:rows.length,unsupportedRows:unsupported,duplicateSymbols:[...duplicates].sort(),missingSymbols:missing.sort(),flaggedSymbols:flagged.sort(),otherDateSymbols:wrongDate.sort(),invalidPriceSymbols:invalid.sort(),rows,
  fullSameDayCoverage:rows.length===expected.size,valuationEligible:false,reason:"REQUIRES_SESSION_CLOSE_AND_INDEPENDENT_EOD_COMPARISON"};
}
const https=v=>{try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password;}catch{return false;}};
const bounded=(v,n)=>typeof v==="string"&&v.trim().length>0&&v.length<=n;
export function assessBoardNewsCoverage(snapshot,{now=Date.now()}={}){
 const fail=reason=>({status:"REVIEW_REQUIRED",reason,newsEligible:false,calendarEligible:false});
 if(!Number.isFinite(now)||!timely(snapshot?.mirroredAt,now,2*DAY)||!timely(snapshot?.checkedAt,now,2*DAY)||
  !Array.isArray(snapshot.articles)||snapshot.articles.length>1000||!Array.isArray(snapshot.sources)||snapshot.sources.length>100)return fail("INVALID_OR_STALE_NEWS_SNAPSHOT");
 const seen=new Set();let duplicate=0,invalid=0,dated=0;const matched=new Set();
 for(const a of snapshot.articles){
  if(!bounded(a?.id,200)||!bounded(a.title,500)||!bounded(a.source,200)||!https(a.url)||!timely(a.publishedAt,now,90*DAY)){invalid++;continue;}
  if(seen.has(a.id)){duplicate++;continue;}seen.add(a.id);dated++;
  if(Array.isArray(a.symbols))for(const s of a.symbols){const canonical=boardCanonicalSymbol(s);if(canonical)matched.add(canonical);}
 }
 return {status:"SHADOW_ONLY",mirroredAt:snapshot.mirroredAt,checkedAt:snapshot.checkedAt,sourceStale:snapshot.stale!==false,
  articleRows:snapshot.articles.length,datedUniqueArticles:dated,duplicateArticleIds:duplicate,invalidArticles:invalid,matchedCanonicalSymbols:matched.size,
  sourceCount:snapshot.sources.length,connectedSources:snapshot.sources.filter(x=>x?.status==="connected").length,
  eventRows:Array.isArray(snapshot.events)?snapshot.events.length:0,verifiedCalendarConnected:snapshot.verifiedCalendarConnected===true,
  newsEligible:false,calendarEligible:false,reason:"REQUIRES_NEWS_AUTHORITY_COMPARISON_AND_REVIEW"};
}
