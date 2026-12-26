// Read-only adapter for the existing GateCEP Market Board public snapshot.
// No filing approval, financial-period inference, price authority, recommendation or DB write.
import { NSE_SECURITIES } from "../../data/nseSecurityMaster.js";
import { readPublicBoardFeed, loadBoardFeed } from "../market-cache/nseMarketBoardFeed.mjs";
const BOARD_URL="https://nse.gatecep.com/snapshot.json";
const day=86400000;
const number=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
const dateOnly=v=>{
  if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
  const t=Date.parse(v);return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v?t:null;
};
const instant=v=>{
  if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)||dateOnly(v.slice(0,10))===null)return null;
  const t=Date.parse(v);return Number.isFinite(t)?t:null;
};
const ticker=v=>typeof v==="string"&&/^[A-Z0-9.]{1,16}$/.test(v)?v:null;
const master=new Map();
for(const security of NSE_SECURITIES){
 for(const symbol of [security.symbol,...(security.aliases??[])]){
  const key=ticker(symbol);if(!key)continue;
  if(master.has(key)&&master.get(key).symbol!==security.symbol)throw Error("NSE_MASTER_ALIAS_COLLISION");
  master.set(key,security);
 }
}
// The board declares a broker research note date, not an issuer reporting period.
function axysNoteDate(snapshot,received){
 const m=/^AXYS Weekly Equities Note \((\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})\)$/.exec(snapshot?.sources?.bookValue??"");
 if(!m||typeof snapshot?.sources?.fundamentals!=="string"||!snapshot.sources.fundamentals.startsWith(m[0]+":"))return null;
 const month=String(["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].indexOf(m[2])+1).padStart(2,"0");
 const value=m[3]+"-"+month+"-"+m[1].padStart(2,"0");
 const t=dateOnly(value);return t!==null&&t<=received?value:null;
}
const safeguards=Object.freeze({scope:"SCREENING_ONLY",approvedFiling:false,financialPeriodVerified:false,
  valuationEligible:false,ratingEligible:false,mayWritePortfolio:false});
export function normalizeNseMarketBoardScreeningEvidence(snapshot,{now=Date.now()}={}){
 const unavailable=reason=>({status:"UNAVAILABLE",reason,rows:[],safeguards,source:BOARD_URL});
 const received=instant(snapshot?.fetchedAt);
 if(!Number.isFinite(now)||received===null||received>now+5*60000||now-received>7*day||
    !Array.isArray(snapshot?.stocks)||snapshot.stocks.length<1||snapshot.stocks.length>250)return unavailable("INVALID_OR_STALE_BOARD_SNAPSHOT");
 const rows=new Map(),duplicates=new Set();let unsupported=0;
 for(const item of snapshot.stocks){
  const rawSymbol=ticker(item?.symbol),security=master.get(rawSymbol);
  if(!security||["ETF","REIT"].includes(security.sector)||item.isEtf===true){unsupported++;continue;}
  if(rows.has(security.symbol))duplicates.add(security.symbol);
  const source=["axys","vendor"].includes(item.fundSrc)?item.fundSrc:null;
  const inputTime=dateOnly(item.metricsAsOf);
  const validDate=inputTime!==null&&inputTime<=received&&inputTime<=now;
  const metrics={earningsPerShare:number(item.eps),dividendPerShare:number(item.dps),bookValuePerShare:number(item.bookValuePerShare),
    reportedPE:number(item.pe),reportedPB:number(item.pb),reportedDividendYield:number(item.dy)};
  // A reported zero is not a missing value, and negative EPS is not turned into zero.
  if(metrics.dividendPerShare!==null&&metrics.dividendPerShare<0)metrics.dividendPerShare=null;
  for(const k of ["reportedPE","reportedPB"])if(metrics[k]!==null&&metrics[k]<=0)metrics[k]=null;
  if(metrics.reportedDividendYield!==null&&metrics.reportedDividendYield<0)metrics.reportedDividendYield=null;
  rows.set(security.symbol,{symbol:security.symbol,sourceSymbol:rawSymbol,sector:security.sector,source,sourceNoteDate:source==="axys"?axysNoteDate(snapshot,received):null,
    metricsAsOf:validDate?item.metricsAsOf:null,inputDateStatus:!validDate?"MISSING_OR_INVALID":now-inputTime>550*day?"OLDER_THAN_550_DAYS":"DATED",
    boardPriceDate:dateOnly(item.priceDate)!==null&&dateOnly(item.priceDate)<=received?item.priceDate:null,
    boardPriceFlagged:item.stale!==false,metrics,financialPeriodEnd:null,approvedFiling:false,ratingEligible:false});
 }
 for(const s of duplicates)rows.delete(s);
 return {status:rows.size?"SCREENING_ONLY":"UNAVAILABLE",source:BOARD_URL,snapshotFetchedAt:new Date(received).toISOString(),
  rows:[...rows.values()].sort((a,b)=>a.symbol.localeCompare(b.symbol)),duplicateCanonicalSymbols:[...duplicates].sort(),unsupported,safeguards};
}
export async function readNseMarketBoardScreeningEvidence({fetchImpl,now=Date.now()}={}){
 const snapshot=fetchImpl?await readPublicBoardFeed("market",{fetchImpl}):await loadBoardFeed("market");
 return normalizeNseMarketBoardScreeningEvidence(snapshot,{now});
}
