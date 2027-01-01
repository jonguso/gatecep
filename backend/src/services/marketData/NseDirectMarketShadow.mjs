// Port of the user's existing HostGator update.php price-extraction logic.
// Private shadow authority only; this module never publishes a valuation.
import { NSE_SECURITIES } from "../../data/nseSecurityMaster.js";
const SOURCES=Object.freeze({
 MANSA_MARKETS:"https://www.mansamarkets.com/kenya",
 MARKETLENS360:"https://marketlens360.com/stocks"
});
const MAX_BYTES=8_000_000, MAX_ROWS=250;
const canonical=new Map();
for(const s of NSE_SECURITIES)for(const text of [s.symbol,...(s.aliases??[])]){
 if(!/^[A-Z0-9.]{1,16}$/.test(text))continue;
 if(canonical.has(text)&&canonical.get(text)!==s.symbol)throw Error("CANONICAL_ALIAS_COLLISION");
 canonical.set(text,s.symbol);
}
const isoDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s?s:null;
const strictNum=s=>{
 if(typeof s==="number")return Number.isFinite(s)?s:null;
 if(typeof s!=="string")return null;
 const t=s.trim().replace(/\u2212/g,"-");
 if(!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(t))return null;
 const n=Number(t.replace(/,/g,""));return Number.isFinite(n)?n:null;
};
const positive=v=>{const n=strictNum(v);return n!==null&&n>0?n:null};
const months={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
function dateWords(day,month,year){const m=months[String(month).slice(0,3).toLowerCase()];return m?isoDate(year+"-"+String(m).padStart(2,"0")+"-"+String(day).padStart(2,"0")):null;}
const htmlText=h=>h.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,"").replace(/<!--[\s\S]*?-->/g,"").replace(/<[^>]+>/g,"|").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&").replace(/&minus;|&#8722;/gi,"−").replace(/\|+/g,"|");
const cellsText=h=>htmlText(h).replace(/^\|+|\|+$/g,"").trim();
const bounded=h=>{if(typeof h!=="string"||Buffer.byteLength(h)>MAX_BYTES||!h.trim())throw Error("INVALID_SOURCE_DOCUMENT");return h;};
function out(provider,rows,metadata,discarded){
 if(rows.length>MAX_ROWS)throw Error("SOURCE_ROW_BOUND_EXCEEDED");
 const seen=new Set(),duplicates=new Set();
 for(const r of rows)if(r.symbol){if(seen.has(r.symbol))duplicates.add(r.symbol);seen.add(r.symbol);}
 const data=rows.filter(x=>x.symbol&&!duplicates.has(x.symbol));
 return {provider,metadata,receivedRows:rows.length,unsupportedRows:rows.filter(x=>!x.symbol).length,duplicateSymbols:[...duplicates].sort(),discardedRows:discarded,rows:data,valuationEligible:false};
}
export function parseMansaMarketHTML(document){
 const h=bounded(document),t=htmlText(h).replace(/\s+/g," ");
 const session=t.match(/\bUpdated\s*\|?\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s+GMT\+3\b/i);
 const market=t.match(/\bon\s+[A-Za-z]+,\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\b/i);
 const marketDate=market?dateWords(market[1],market[2],market[3]):null;
 const sessionDay=session?dateWords(session[1],session[2],session[3]):null;
 const sessionUpdatedAt=sessionDay&&Number(session[4])<24&&Number(session[5])<60?sessionDay+"T"+session[4].padStart(2,"0")+":"+session[5]+":00+03:00":null;
 const rows=[];let discarded=0;
 // The original collector uses the stock table's second and third cells.
 // Unknown table layouts and ambiguous tickers stay rejected.
 const tables=[...h.matchAll(/<tbody(?:\s[^>]*)?>([\s\S]*?)<\/tbody>/gi)];
 for(const table of tables)for(const row of table[1].matchAll(/<tr(?:\s[^>]*)?>([\s\S]*?)<\/tr>/gi)){
  const cells=[...row[1].matchAll(/<td(?:\s[^>]*)?>([\s\S]*?)<\/td>/gi)].map(m=>cellsText(m[1]));
  if(cells.length<8){discarded++;continue;}
  const raw=cells[1].split("|").map(x=>x.trim()).filter(x=>/^[A-Z0-9.]{2,16}$/.test(x));
  const known=[...new Set(raw.filter(x=>canonical.has(x)))];
  if(known.length>1){discarded++;continue;}
  const vendorSymbol=known[0]??raw[0]??null;
  if(!vendorSymbol){discarded++;continue;}
  rows.push({symbol:canonical.get(vendorSymbol)??null,vendorSymbol,provider:"MANSA_MARKETS",reportedPrice:positive(cells[2]),marketDate,
   dateBasis:marketDate?"PROVIDER_MARKET_SUMMARY":"UNKNOWN",sessionUpdatedAt,
   rowStale:null,active:null,priceBasis:"REPORTED_PRICE_NOT_PROVEN_CLOSE",valuationEligible:false});
 }
 if(!rows.length)throw Error("MANSA_STOCK_TABLE_NOT_RECOGNIZED");
 return out("MANSA_MARKETS",rows,{marketDate,sessionUpdatedAt,dateDisagreement:Boolean(marketDate&&sessionDay&&marketDate!==sessionDay)},discarded);
}
// Resolve only the Nuxt/devalue payload shape used by the existing PHP collector.
// Never eval script, execute JS, navigate or resolve arbitrary URLs.
function nuxtResolve(pool,root){
 let steps=0;const visiting=new Set();
 function visit(i,depth){
  if(++steps>200000||depth>60)throw Error("NUXT_RESOLUTION_BOUND");
  if(!Number.isInteger(i)||i<0||i>=pool.length)return null;
  if(visiting.has(i))return null;
  const v=pool[i];
  if(v===null||typeof v!=="object")return v;
  visiting.add(i);
  try{
   if(Array.isArray(v)){
    if(typeof v[0]==="string"&&["ShallowReactive","Reactive","Ref"].includes(v[0]))return visit(v[1],depth+1);
    return v.map(x=>visit(x,depth+1));
   }
   const o=Object.create(null);
   for(const [k,x] of Object.entries(v)){if(["__proto__","constructor","prototype"].includes(k))continue;o[k]=visit(x,depth+1);}
   return o;
  }finally{visiting.delete(i);}
 }
 return visit(root,0);
}
export function decodeMarketLensSecurityRows(document){
 const h=bounded(document),hit=h.match(/<script\b[^>]*\bid=["']__NUXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
 if(!hit)throw Error("MARKETLENS_NUXT_PAYLOAD_NOT_RECOGNIZED");
 const pool=JSON.parse(hit[1]);if(!Array.isArray(pool)||pool.length>200000)throw Error("MARKETLENS_NUXT_ARRAY_INVALID");
 const list=nuxtResolve(pool,2)?.["securities-list"]?.data;
 if(!Array.isArray(list)||!list.length||list.length>MAX_ROWS)throw Error("MARKETLENS_SECURITIES_NOT_RECOGNIZED");
 return list;
}
export function parseMarketLensHTML(document){
 const list=decodeMarketLensSecurityRows(document);
 const rows=[];let discarded=0;
 for(const x of list){
  if(!x||typeof x!=="object"||typeof x.symbol!=="string"||!/^[A-Z0-9.]{1,16}$/.test(x.symbol)){discarded++;continue;}
  const vendorSymbol=x.symbol;
  rows.push({symbol:canonical.get(vendorSymbol)??null,vendorSymbol,provider:"MARKETLENS360",reportedPrice:positive(x.current_price),marketDate:isoDate(x.price_date),
   dateBasis:isoDate(x.price_date)?"PROVIDER_SECURITY_ROW":"UNKNOWN",sessionUpdatedAt:null,
   rowStale:typeof x.is_price_stale==="boolean"?x.is_price_stale:null,active:typeof x.is_active==="boolean"?x.is_active:null,
   priceBasis:"REPORTED_PRICE_NOT_PROVEN_CLOSE",valuationEligible:false});
 }
 if(!rows.length)throw Error("MARKETLENS_NO_RECOGNIZED_ROWS");
 return out("MARKETLENS360",rows,{},discarded);
}
export function assessDirectMarketShadow({mansa=null,marketLens=null,expectedMarketDate}={}){
 if(!isoDate(expectedMarketDate))throw Error("EXPECTED_MARKET_DATE_REQUIRED");
 const indexes=[mansa,marketLens].map(x=>new Map((x?.rows??[]).map(r=>[r.symbol,r])));
 const rows=NSE_SECURITIES.map(s=>{
  const [m,l]=indexes.map(x=>x.get(s.symbol)??null);
  const matching=x=>x&&x.marketDate===expectedMarketDate&&x.reportedPrice>0&&x.active!==false&&x.rowStale!==true;
  const comparable=Boolean(matching(m)&&matching(l)&&!mansa?.metadata?.dateDisagreement);
  return {symbol:s.symbol,mansa:m,marketLens:l,comparison:!comparable?"NOT_COMPARABLE":m.reportedPrice===l.reportedPrice?"EXACT_REPORTED_PRICE":"DIFFERENT_REPORTED_PRICE",valuationEligible:false};
 });
 const counts=Object.fromEntries(["EXACT_REPORTED_PRICE","DIFFERENT_REPORTED_PRICE","NOT_COMPARABLE"].map(k=>[k,rows.filter(r=>r.comparison===k).length]));
 return {status:"SHADOW_ONLY",expectedMarketDate,canonicalCount:rows.length,counts,rows,valuationEligible:false,publicationAuthorized:false,sourceUsageAuthorized:false};
}
export async function fetchDirectMarketSource(source,{sourceAccessApproved=false,fetchImpl=globalThis.fetch}={}){
 if(sourceAccessApproved!==true)throw Error("SOURCE_ACCESS_REVIEW_REQUIRED");
 if(!Object.hasOwn(SOURCES,source))throw Error("UNKNOWN_DIRECT_SOURCE");
 const response=await fetchImpl(SOURCES[source],{method:"GET",redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(30000),headers:{accept:"text/html"}});
 if(!response.ok||!/^text\/html(?:\s*;|$)/i.test(response.headers.get("content-type")??"")||Number(response.headers.get("content-length")??0)>MAX_BYTES||!response.body?.getReader)throw Error("DIRECT_SOURCE_RESPONSE_INVALID");
 const reader=response.body.getReader();const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error("DIRECT_SOURCE_BODY_TOO_LARGE");}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 const body=Buffer.concat(chunks).toString("utf8");
 const parsed=source==="MANSA_MARKETS"?parseMansaMarketHTML(body):parseMarketLensHTML(body);
 return {...parsed,retrievedAt:new Date().toISOString()};
}
