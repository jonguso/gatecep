// Only prospective aggregate observations returned by the protected server.
// No local snapshots, interpolation, return series, or fallback-to-zero.
const SOURCE="REAL_PORTFOLIO_VALUATION_OBSERVATIONS_V1";
const MAX_ROWS=180;
const MONEY=/^(?:0|[1-9]\d{0,17})\.\d{2}$/;
function exactCents(value) {
  if(typeof value!=="string"||!MONEY.test(value))throw Error("HISTORY_AMOUNT_INVALID");
  const n=Number(value.replace(".",""));
  if(!Number.isSafeInteger(n))throw Error("HISTORY_AMOUNT_OUT_OF_RANGE");
  return n;
}
function validTimestamp(v) {
  return typeof v==="string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)
    && Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v;
}
export function validateRealValuationHistory(data) {
  if(data?.ok!==true||data.scope!=="REAL_INVESTOR"||data.source!==SOURCE||
     !Array.isArray(data.observations)||data.observations.length>MAX_ROWS||
     typeof data.hasMore!=="boolean"||data.hasMore&&data.observations.length!==MAX_ROWS||
     data.status!==(data.observations.length?"AVAILABLE":"EMPTY"))throw Error("HISTORY_RESPONSE_INVALID");
  let previous=null;
  const observations=data.observations.map(row=>{
    if(!validTimestamp(row?.observedAt)||typeof row.marketDate!=="string"||
       !/^\d{4}-\d\d-\d\d$/.test(row.marketDate)||
       new Date(Date.parse(row.observedAt)+3*3600000).toISOString().slice(0,10)!==row.marketDate||
       previous!==null&&row.marketDate>=previous)throw Error("HISTORY_DATE_INVALID");
    previous=row.marketDate;
    const holdings=exactCents(row.holdingsValue),cash=exactCents(row.availableCash),net=exactCents(row.netWorth);
    if(!Number.isSafeInteger(holdings+cash)||holdings+cash!==net)throw Error("HISTORY_NET_WORTH_INVALID");
    return {marketDate:row.marketDate,observedAt:row.observedAt,holdingsValue:row.holdingsValue,
      availableCash:row.availableCash,netWorth:row.netWorth,netWorthCents:net};
  });
  return {status:data.status,observations,hasMore:data.hasMore};
}
export function recordedMoney(value) {
  exactCents(value);
  const [whole,fraction]=value.split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g,",")+"."+fraction;
}
// Discrete data points, actual calendar spacing, never fill missing dates.
export function buildRecordedValuationPlot(observations) {
  const recent=observations.slice(0,30).reverse();
  if(recent.length<2)return null;
  const start=Date.parse(recent[0].marketDate+"T00:00:00Z");
  const end=Date.parse(recent[recent.length-1].marketDate+"T00:00:00Z");
  const values=recent.map(r=>r.netWorthCents);
  const low=Math.min(...values),high=Math.max(...values);
  if(!(end>start))return null;
  return {points:recent.map(r=>({
    date:r.marketDate,
    x:12+296*(Date.parse(r.marketDate+"T00:00:00Z")-start)/(end-start),
    y:high===low?56:12+88*(high-r.netWorthCents)/(high-low)
  })),startDate:recent[0].marketDate,endDate:recent[recent.length-1].marketDate,
    low:recent[values.indexOf(low)].netWorth,high:recent[values.indexOf(high)].netWorth,count:recent.length};
}
