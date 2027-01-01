// GateCEP H26B-B5-R1. Market-derived evidence is not a filing, price or rating.
// The identity exceptions are exact, provider-specific and supported by
// the H26B-B4-R1 capture plus CMA/issuer identity references.
// No transport call, scheduler, publication, DB or portfolio mutation.
import {NSE_SECURITIES} from "../../data/nseSecurityMaster.js";
import {decodeMarketLensSecurityRows} from "./NseDirectMarketShadow.mjs";
const SOURCE="MARKETLENS360";
const REF="https://marketlens360.com/stocks";
const AUTHOR="GateCEP / Coach G";
const DAY=86400000;
const byTicker=new Map();
const equities=NSE_SECURITIES.filter(s=>!["ETF","REIT"].includes(s.sector));
for(const s of equities)for(const t of [s.symbol,...(s.aliases??[])]){
 if(!/^[A-Z0-9.]{1,16}$/.test(t))continue;
 if(byTicker.has(t)&&byTicker.get(t).symbol!==s.symbol)throw Error("NSE_IDENTITY_COLLISION");
 byTicker.set(t,s);
}
const EXACT_NAMES=Object.freeze({
 CABL:Object.freeze({ticker:"CABL",names:Object.freeze(["E.A.Cables PLC"])}),
 IM:Object.freeze({ticker:"IMH",names:Object.freeze(["I&M Group Plc"])}),
 KAPC:Object.freeze({ticker:"KAPC",names:Object.freeze(["Kapchorua Tea Kenya PLC"])}),
 KEGN:Object.freeze({ticker:"KEGN",names:Object.freeze(["Kenya Electricity Generating Company PLC - KENGEN"])}),
 LIMT:Object.freeze({ticker:"LIMT",names:Object.freeze(["Limuru Tea Plc"])}),
 PORT:Object.freeze({ticker:"PORT",names:Object.freeze(["East African Portland Cement Co. Ltd"])}),
 SASN:Object.freeze({ticker:"SASN",names:Object.freeze(["Sasini PLC"])}),
 SLAM:Object.freeze({ticker:"SLAM",names:Object.freeze(["Sanlam Kenya PLC"])}),
 HFCB:Object.freeze({ticker:"HFCB",names:Object.freeze(["HF Group PLC","HFCB Group","HFCB Group Plc"])}),
});
const normalizeName=s=>typeof s==="string"?s.toLowerCase().trim().replace(/\b(?:public limited company|plc|limited|ltd)\.?$/i,"").replace(/&/g,"and").replace(/[^a-z0-9]/g,""):null;
// Case/whitespace normalizing exact exceptions only, no substrings or fuzzy matching.
const literalName=s=>typeof s==="string"?s.trim().replace(/\s+/g," ").toLowerCase():null;
const dateOnly=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s?s:null;
const number=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
const bound=(v,min,max)=>v!==null&&v>=min&&v<=max;
const policy=Object.freeze({providerUsageAuthorized:false,metricDefinitionsConfirmed:false,financialPeriodVerified:false,
 currencyConfirmed:false,epsBasisConfirmed:false,yieldUnitConfirmed:false,approvedFiling:false,publicationAuthorized:false,ratingEligible:false,valuationEligible:false,mayWritePortfolio:false});
function reviewedIdentity(row,security){
 const a=normalizeName(row.name),b=normalizeName(security.name);
 if(a&&a===b)return "CANONICAL_NAME_MATCH";
 const reviewed=EXACT_NAMES[security.symbol];
 if(reviewed?.ticker===row.symbol&&reviewed.names.some(n=>literalName(n)===literalName(row.name)))return "REVIEWED_PROVIDER_NAME_MATCH";
 return "IDENTITY_REVIEW_REQUIRED";
}
export function normalizeMarketDerivedFundamentals(document,{now=Date.now()}={}){
 if(!Number.isFinite(now))throw Error("INVALID_EVIDENCE_CLOCK");
 const observationDay=Date.parse(new Date(now).toISOString().slice(0,10));
 const rows=decodeMarketLensSecurityRows(document),map=new Map(),duplicates=new Set();
 let unsupported=0;
 for(const raw of rows){
  if(!raw||typeof raw!=="object"||typeof raw.symbol!=="string") {unsupported++;continue;}
  const s=byTicker.get(raw.symbol);
  if(!s){unsupported++;continue;}
  if(map.has(s.symbol)){duplicates.add(s.symbol);continue;}
  const identity=reviewedIdentity(raw,s);
  const date=dateOnly(raw.metrics_as_of),age=date===null?null:(observationDay-Date.parse(date))/DAY;
  const recent=age!==null&&age>=0&&age<=180;
  const year=Number.isInteger(raw.eps_fiscal_year)&&raw.eps_fiscal_year>=1900&&raw.eps_fiscal_year<=9999?raw.eps_fiscal_year:null;
  const eps=number(raw.eps),pe=number(raw.pe_ratio),pb=number(raw.pb_ratio),dy=number(raw.dividend_yield);
  const plausibleYear=date!==null&&year!==null&&year<=Number(date.slice(0,4))&&year>=Number(date.slice(0,4))-2;
  const valid=identity!=="IDENTITY_REVIEW_REQUIRED"&&raw.is_active===true&&recent;
  // No inferred units, currency, period-end, DPS, BVPS, EOD price or financial source authority.
  map.set(s.symbol,Object.freeze({
   symbol:s.symbol,providerSymbol:raw.symbol,provider:SOURCE,scope:"PRIVATE_MARKET_DERIVED_EVIDENCE",
   identity,active:raw.is_active===true,metricsAsOf:date,observationStatus:age===null?"MISSING_OR_INVALID":age<0?"FUTURE_HELD":recent?"RECENT_OBSERVATION":"OLDER_THAN_180_DAYS",
   reportedFiscalYear:year,financialPeriodEnd:null,
   qualification:Object.freeze({epsCandidate:valid&&eps!==null&&plausibleYear,peCandidate:valid&&pe!==null&&pe>0&&pe<=100,pbCandidate:valid&&pb!==null&&pb>0&&pb<=50,
    yieldCandidate:valid&&bound(dy,0,0.4)}),
   privateProviderValues:Object.freeze({reportedEPS:eps,reportedPE:pe,reportedPB:pb,reportedDividendYield:dy}),
   sourceReference:REF,analysisAuthor:AUTHOR,...policy
  }));
 }
 for(const s of duplicates)map.delete(s);
 const candidates=[...map.values()].sort((a,b)=>a.symbol.localeCompare(b.symbol));
 return Object.freeze({scope:"PRIVATE_MARKET_DERIVED_EVIDENCE",provider:SOURCE,sourceReference:REF,analysisAuthor:AUTHOR,
   candidates:Object.freeze(candidates),canonicalEquityUniverse:equities.length,unsupportedRows:unsupported,
   duplicateCanonicalSymbols:Object.freeze([...duplicates].sort()),...policy});
}
// The default handoff deliberately has no activation override. A new source
// approval and metric-specific definition contract must be reviewed first.
// The existing filing and private AXYS decision paths remain their own authority.
export function prepareGatecepMarketDerivedResearchHandoff(evidence,{symbol}={}){
 const s=byTicker.get(symbol);
 const row=s&&evidence?.scope==="PRIVATE_MARKET_DERIVED_EVIDENCE"&&evidence.provider===SOURCE&&Array.isArray(evidence.candidates)?
  evidence.candidates.find(r=>r.symbol===s.symbol):null;
 return Object.freeze({
  kind:"GATECEP_MARKET_DERIVED_RESEARCH_HANDOFF",symbol:s?.symbol??null,
  status:row?"HELD_SOURCE_AUTHORITY_AND_DEFINITIONS":"UNAVAILABLE",analysisAuthor:AUTHOR,
  evidenceReferences:Object.freeze(row?[Object.freeze({source:SOURCE,url:REF,sourceSymbol:row.providerSymbol,metricsAsOf:row.metricsAsOf,reportedFiscalYear:row.reportedFiscalYear})]:[]),
  researchInput:null,publication:null,screening:null,marketRating:null,recommendation:null,...policy
 });
}
