// Read-only native Markets display. No vendor calls, provider selection, publication or writes.
import { NSE_SECURITIES, applySecurityMaster } from "../../utils/nseSecurityMaster.js";
import { isSessionQuote } from "./nseQuoteFreshness.js";
export const MARKET_BOARD_CHECK_MS = 60000;
const validSymbol = new Set(NSE_SECURITIES.map(s => s.symbol));
const rejectedSource = /(demo|mock|fake|fallback|simulat|generated|synthetic|seed|bundled)/i;
const dateOnly = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
const instant = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}T/.test(s) && Number.isFinite(Date.parse(s));
function nairobiClock(now) {
  const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit",
    weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(now)).filter(x=>x.type!=="literal").map(x=>[x.type,x.value]));
  return {today:p.year+"-"+p.month+"-"+p.day,weekday:p.weekday,minutes:Number(p.hour)*60+Number(p.minute)};
}
// Display only: same conservative completed weekday EOD convention as canonicalNseQuoteService.
// Holidays are not inferred; date and generatedAt stay the original source evidence.
export function expectedBoardEodDate(now) {
  const {today,weekday,minutes}=nairobiClock(now);
  const daysBack=weekday==="Sun"?2:weekday==="Sat"?1:minutes<15*60+20?(weekday==="Mon"?3:1):0;
  const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()-daysBack);return d.toISOString().slice(0,10);
}
export function boardEvidenceLabel(snapshot,now=Date.now()) {
  if(!snapshot)return "UNAVAILABLE";
  if(snapshot.provider!=="LOCAL_VERIFIED_EOD")return "VERIFIED_SNAPSHOT";
  return snapshot.marketDate===expectedBoardEodDate(now)?"VERIFIED_EOD":"LAST_VERIFIED_EOD";
}
export function normalizeMarketBoardSnapshot(payload,now=Date.now()) {
  const provider=payload?.provider;
  if(payload?.ok!==true||payload.valuationEligible!==true||typeof provider!=="string"||
    !/^[A-Z0-9_]{1,80}$/i.test(provider)||rejectedSource.test(provider)||
    !Number.isFinite(now)||!dateOnly(payload.marketDate)||!instant(payload.generatedAt)||
    payload.marketDate>nairobiClock(now).today||Date.parse(payload.generatedAt)>now+300000||
    (provider==="LOCAL_VERIFIED_EOD"&&payload.marketDate>expectedBoardEodDate(now))||
    !Array.isArray(payload.data)||payload.data.length<1||payload.data.length>250||
    !Number.isInteger(payload.count)||payload.count!==payload.data.length)throw Error("Verified NSE cache evidence is unavailable.");
  const bySymbol=new Map(),seen=new Set();
  let retired=false;
  for(const raw of payload.data){
    if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid verified quote.");
    if(provider==="LOCAL_VERIFIED_EOD"&&String(raw.symbol??"").trim().toUpperCase()==="HFCK"){
      if(retired)throw Error("Duplicate retired quote.");retired=true;continue;
    }
    const mastered=applySecurityMaster(raw), symbol=mastered.symbol,price=raw.price;
    if(!validSymbol.has(symbol)||seen.has(symbol)||typeof price!=="number"||!Number.isFinite(price)||price<=0||
       (typeof raw.priceSource==="string"&&rejectedSource.test(raw.priceSource)))throw Error("Invalid or duplicate canonical market quote.");
    seen.add(symbol);
    if(!isSessionQuote(raw,payload,now))continue;
    bySymbol.set(symbol,{...mastered,price,lastPrice:price,hasVerifiedPrice:true});
  }
  if(!bySymbol.size)throw Error("No session-qualified prices in verified NSE cache.");
  const rows=NSE_SECURITIES.map(s=>bySymbol.get(s.symbol)??{...s,price:null,lastPrice:null,prevClose:null,change:null,
    changePct:null,volume:null,turnover:null,bid:null,ask:null,hasLivePrice:false,hasVerifiedPrice:false,priceSource:null,quotedAt:null})
    .sort((a,b)=>a.symbol.localeCompare(b.symbol));
  return {provider,marketDate:payload.marketDate,generatedAt:payload.generatedAt,rows,verifiedRows:rows.filter(r=>r.hasVerifiedPrice===true)};
}
export async function readMarketBoardSnapshot(apiUrl,{signal,fetchImpl=globalThis.fetch,now=Date.now}={}) {
  // The API URL is the established GateCEP app configuration, not a user-entered or vendor URL.
  const response=await fetchImpl(apiUrl+"/prices",{method:"GET",cache:"no-store",credentials:"omit",redirect:"error",signal});
  if(!response.ok)throw Error("Verified NSE cache request failed.");
  return normalizeMarketBoardSnapshot(await response.json(),now());
}
export function createMarketBoardRefreshController({request,onState,now=Date.now,intervalMs=MARKET_BOARD_CHECK_MS,timeoutMs=12000,
  setTimer=(f,ms)=>setTimeout(f,ms),clearTimer=t=>clearTimeout(t)}={}){
  if(typeof request!=="function"||typeof onState!=="function"||!Number.isFinite(intervalMs)||intervalMs<1000||
     !Number.isFinite(timeoutMs)||timeoutMs<100||timeoutMs>intervalMs)throw Error("Invalid board refresh configuration.");
  let active=false,generation=0,timer=null,flight=null,state={snapshot:null,checking:false,error:"",lastChecked:null,lastSuccessfulCheck:null,checks:0};
  const emit=patch=>{state={...state,...patch};onState({...state,evidence:boardEvidenceLabel(state.snapshot,now())});};
  const cancelTimer=()=>{if(timer!==null){clearTimer(timer);timer=null;}};
  const schedule=()=>{cancelTimer();if(active)timer=setTimer(()=>{timer=null;void reload();},intervalMs);};
  function reload(){
    if(!active)return Promise.resolve(null);
    if(flight)return flight.promise;
    cancelTimer();
    const epoch=generation,abort=new AbortController();
    const ticket={abort,promise:null,timeout:null,cancel:null};
    flight=ticket;
    emit({checking:true});
    const valid=()=>active&&generation===epoch&&flight===ticket;
    const timeout=new Promise((_,reject)=>{
      ticket.cancel=()=>reject(Error("Market board focus ended."));
      ticket.timeout=setTimer(()=>{abort.abort();reject(Error("Verified NSE cache request timed out."));},timeoutMs);
    });
    ticket.promise=Promise.race([Promise.resolve().then(()=>{if(!valid())throw Error("Market board focus ended.");return request({signal:abort.signal});}),timeout]).then(snapshot=>{
      if(!valid()||abort.signal.aborted)return null;
      if(state.snapshot&&(snapshot.marketDate<state.snapshot.marketDate||
        (snapshot.marketDate===state.snapshot.marketDate&&Date.parse(snapshot.generatedAt)<Date.parse(state.snapshot.generatedAt))))throw Error("Older snapshot rejected.");
      const checkedAt=new Date(now()).toISOString();
      emit({snapshot,checking:false,error:"",lastChecked:checkedAt,lastSuccessfulCheck:checkedAt,checks:state.checks+1});
      return snapshot;
    }).catch(()=>{
      if(valid())emit({checking:false,error:"Refresh failed; the last verified snapshot is retained if available.",lastChecked:new Date(now()).toISOString(),checks:state.checks+1});
      return null;
    }).finally(()=>{
      if(ticket.timeout!==null)clearTimer(ticket.timeout);
      if(valid()){flight=null;schedule();}
    });
    return ticket.promise;
  }
  function setActive(next){
    next=next===true;if(next===active)return;
    active=next;generation++;
    if(!active){
      cancelTimer();if(flight){flight.abort.abort();flight.cancel?.();if(flight.timeout!==null)clearTimer(flight.timeout);flight=null;}
      // No asynchronous response from a prior focus/app session can update the visible board.
      return;
    }
    void reload();
  }
  return {setActive,reload};
}
