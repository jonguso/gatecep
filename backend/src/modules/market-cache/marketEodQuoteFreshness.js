import { NSE_SECURITIES, getSecurityBySymbol } from "../../data/nseSecurityMaster.js";

// Price qualification only; a timestamp of retrieval/collection is not a quote date.
// Use the existing automatic EOD source UTC date convention; the Nairobi scheduler is unchanged.
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export function validMarketDate(value) {
  return typeof value === "string" && datePattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
export function quoteInstant(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== "string" || !validMarketDate(value.slice(0,10))) return NaN;
  if (!datePattern.test(value) && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
  return Date.parse(value);
}
export function quoteMarketDate(value) {
  const t = quoteInstant(value);
  if (!Number.isFinite(t)) return null;
  if (validMarketDate(value)) return value;
  return new Date(t).toISOString().slice(0,10);
}
export function isSessionQuote(row, snapshot, now=Date.now()) {
  const t=quoteInstant(row?.quotedAt), g=quoteInstant(snapshot?.generatedAt);
  return validMarketDate(snapshot?.marketDate) && Number.isFinite(now) && Number.isFinite(t) &&
    quoteMarketDate(row.quotedAt)===snapshot.marketDate &&
    (row.marketDate==null || row.marketDate===snapshot.marketDate) &&
    t<=now+300000 && (snapshot.generatedAt==null || (Number.isFinite(g) && t<=g+300000 && g<=now+300000));
}

const symbols = new Set(NSE_SECURITIES.map(s=>s.symbol));
const symbolOf = row => getSecurityBySymbol(String(row?.symbol??"")).symbol;
const rawSymbol = row => String(row?.symbol??"").trim().toUpperCase();
const positive = row => Number.isFinite(Number(row?.price??row?.lastPrice)) && Number(row?.price??row?.lastPrice)>0;
export const CANONICAL_QUOTE_COUNT = symbols.size;
export const minimumEodQuotes = () => {
  const value=Number(process.env.MARKET_EOD_MINIMUM_QUOTES || 40);
  if(!Number.isInteger(value)||value<1||value>symbols.size)throw Error("Invalid EOD minimum quote count.");
  return value;
};
// Never remap the retired spelling or admit duplicates, including a stale duplicate.
export function qualifyEodRows(rows, snapshot, {allowRetired=false,now=Date.now()}={}) {
  if(!Array.isArray(rows))throw Error("Missing EOD rows.");
  const seen=new Set(), data=[], omitted=[];
  let retired=0;
  for(const row of rows){
    if(allowRetired && rawSymbol(row)==="HFCK"){if(++retired>1)throw Error("Duplicate retired EOD row.");continue;}
    const symbol=symbolOf(row);
    if(!symbols.has(symbol)||seen.has(symbol))throw Error("Unknown or duplicate canonical EOD identity.");
    seen.add(symbol);
    if(positive(row)&&isSessionQuote(row,snapshot,now)){
      const price=Number(row.price??row.lastPrice);
      data.push({...row,symbol,price,lastPrice:price,quotedAt:new Date(quoteInstant(row.quotedAt)).toISOString()});
    }else{
      omitted.push(symbol);
    }
  }
  const canonicalObservedSymbols=[...seen].sort();
  const missingSymbols=[...symbols].filter(s=>!data.some(r=>r.symbol===s)).sort();
  return {data,canonicalObservedSymbols,missingSymbols,retired,omitted,
    count:data.length,pricedCount:data.length,unpricedCount:missingSymbols.length,
    canonicalCount:symbols.size,coverage:data.length===symbols.size?"FULL_MARKET":"PARTIAL_FRESH_MARKET"};
}
export function assertAutomaticEodSnapshot(snapshot, now=Date.now()){
  const checked=qualifyEodRows(snapshot.data,snapshot,{now});
  const expected=[...symbols].sort(), observed=snapshot.canonicalObservedSymbols;
  if(snapshot.valuationEligible!==true||snapshot.canonicalCoverage!=="FULL_CANONICAL_MARKET"||
     snapshot.provider!=="APIFY_NSE_KENYA_MARKET_DATA"||!Array.isArray(observed)||
     JSON.stringify(observed)!==JSON.stringify(expected)||!Number.isFinite(quoteInstant(snapshot.generatedAt))||
     checked.count!==snapshot.data.length||checked.count!==snapshot.count||
     checked.count!==snapshot.pricedCount||checked.unpricedCount!==snapshot.unpricedCount||
     checked.coverage!==snapshot.coverage||checked.count<Math.max(minimumEodQuotes(),symbols.size-1))
    throw Error("EOD requires full canonical identity coverage and at least all but one explicitly session-qualified price.");
  return checked;
}
