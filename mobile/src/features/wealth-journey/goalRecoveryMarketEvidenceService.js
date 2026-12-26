// Publicly published filing evidence plus the existing canonical market feed and research model.
// This module performs no network, storage, goal or order operation.
import {findCurrentNseSecurity} from "../../utils/nseSecurityMaster.js";
import {canonicalSecuritySymbol} from "../trading/securityIdentityService.js";
const text=v=>String(v??"").trim();
const upper=v=>text(v).toUpperCase();
const number=v=>!["number","string"].includes(typeof v)||text(v)===""?null:Number.isFinite(Number(v))?Number(v):null;
const positive=v=>number(v)>0;
const day=86400000;
const date=v=>{const s=text(v);if(!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(s))return NaN;const t=Date.parse(s);return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s.slice(0,10)?t:NaN;};
const currentIdentity=v=>findCurrentNseSecurity(canonicalSecuritySymbol(upper(v).replace(/\.NR$/,"")));
const id=v=>currentIdentity(v)?.symbol??canonicalSecuritySymbol(upper(v).replace(/\.NR$/,""));
const synthetic=v=>/(demo|mock|fake|fallback|simulat|generated|seed|synthetic)/i.test(text(v));
const validQuote=(quotes,now)=>quotes?.valuationEligible===true&&["EOD","STALE"].includes(quotes.status)&&!quotes.error&&text(quotes.source)&&!synthetic(quotes.source)&&
  Number.isFinite(date(quotes.marketDate))&&date(quotes.marketDate)<=now&&now-date(quotes.marketDate)<=7*day&&Array.isArray(quotes.quotes);
export function planRecoveryMarketScreen({wealth,quotes,sector,now=Date.now()}={}) {
  if(wealth?.active!==true||wealth.safeguards?.practiceIncluded!==false||!Array.isArray(wealth.holdings))return {status:"UNAVAILABLE",reason:"REAL_EVIDENCE_UNAVAILABLE",candidates:[],excludedInstrumentCount:0};
  if(!validQuote(quotes,now))return {status:"UNAVAILABLE",reason:"MARKET_PRICE_UNAVAILABLE_OR_TOO_OLD",candidates:[],excludedInstrumentCount:0};
  // Mark every known holding identity, including an unusable or unpriced holding.
  // It must never be relabelled as a new security because portfolio evidence is incomplete.
  const held=new Set(wealth.holdings.flatMap(h=>[h?.symbol,h?.ticker,h?.code,h?.canonicalSymbol].filter(Boolean).map(id)));
  const map=new Map(),duplicates=new Set(),unsupported=new Set();
  for(const q of quotes.quotes){
    const security=currentIdentity(q?.symbol),symbol=security?.symbol;
    if(!symbol||held.has(symbol)||(sector&&security.sector!==sector))continue;
    if(["ETF","REIT"].includes(upper(security.sector))){unsupported.add(symbol);continue;}
    if(map.has(symbol))duplicates.add(symbol);
    map.set(symbol,{security,quote:q});
  }
  const candidates=[...map.values()].filter(({security,quote})=>!duplicates.has(security.symbol)&&positive(quote.price)&&
    Number.isFinite(date(quote.quotedAt))&&date(quote.quotedAt)<=now+5*60000&&date(quote.quotedAt)>=date(quotes.marketDate)-day)
    .sort((a,b)=>a.security.symbol.localeCompare(b.security.symbol));
  return {status:"AVAILABLE",candidates,excludedInstrumentCount:unsupported.size,duplicateCount:duplicates.size};
}
const latestPeriodEnd=p=>{
  const dates=[p?.latestPeriod?.periodEnd,...(Array.isArray(p?.periods)?p.periods.map(x=>x?.periodEnd??x?.reportingDate):[])].map(date).filter(Number.isFinite);
  return dates.length?Math.max(...dates):NaN;
};
const verifiedSources=p=>{
  const values=Array.isArray(p?.researchSources)?p.researchSources:Array.isArray(p?.sources)?p.sources:[];
  return values.filter(s=>s?.verified===true&&s?.authoritative===true&&["EXCHANGE","COMPANY_FILING","REGULATOR"].includes(upper(s?.type))&&!synthetic(s?.name));
};
export function preparePublishedRecoveryResearch({candidate,published,quotes,now=Date.now(),normalizeFundamentals}={}) {
  const bad=reason=>({valid:false,reason});
  const security=candidate?.security,q=candidate?.quote,p=published,publication=p?.publication;
  if(!security||!q||!validQuote(quotes,now)||!p||typeof p!=="object"||!text(p.symbol)||id(p.symbol)!==security.symbol)return bad("IDENTITY_OR_MARKET_EVIDENCE_INVALID");
  if(!text(publication?.approvedFilingId)||!Number.isInteger(number(publication?.revisionNumber))||number(publication.revisionNumber)<1||
    !Number.isFinite(date(publication.promotedAt))||date(publication.promotedAt)>now)return bad("UNAPPROVED_PUBLICATION");
  if((text(p.sector)&&!["UNKNOWN",upper(security.sector)].includes(upper(p.sector)))||
    upper(p.currency??p.latestPeriod?.currency)!=="KES"|| (p.exchange&&upper(p.exchange)!=="NSE"))return bad("SECTOR_OR_CURRENCY_MISMATCH");
  if(["INVALID_DATA","INSUFFICIENT_DATA","NOT_FOUND"].includes(upper(p.status))||p.validation?.valid===false)return bad("FUNDAMENTALS_INVALID");
  const period=latestPeriodEnd(p),promoted=date(publication.promotedAt);
  if(!Number.isFinite(period)||period>promoted||period>now||now-period>550*day)return bad("FINANCIAL_PERIOD_STALE_OR_MISSING");
  const sources=verifiedSources(p);
  if(!sources.length)return bad("NO_VERIFIED_AUTHORITATIVE_FILING_SOURCE");
  if(typeof normalizeFundamentals!=="function")return bad("NORMALIZER_UNAVAILABLE");
  const price=number(q.price);
  // Never use an old filing's price or price-derived valuation ratios.
  // Recompute normalized research input at the verified quote using the existing engine.
  const {symbol:_,name:__,sector:___,marketCapitalization:____,marketCap:_____,enterpriseValue:______,...remaining}=p;
  let prepared;
  try {
    prepared=normalizeFundamentals({company:{...remaining,symbol:security.symbol,name:security.name,sector:security.sector,
      exchange:"NSE",currency:"KES",currentPrice:price,priceUpdatedAt:q.quotedAt,financialDataUpdatedAt:new Date(period).toISOString(),
      sources,marketCapitalization:null,marketCap:null,enterpriseValue:null}});
  }catch{return bad("FUNDAMENTAL_MODEL_FAILED");}
  if(!prepared||prepared.validation?.valid!==true||!["AVAILABLE","PARTIAL","STALE_DATA"].includes(prepared.status)||number(prepared.dataQualityScore)<60||
    !positive(prepared.earningsPerShare)||!(positive(prepared.bookValuePerShare)||positive(prepared.freeCashFlowPerShare))||
    (number(prepared.dataQuality?.financialDataAgeDays)!==null&&number(prepared.dataQuality.financialDataAgeDays)>550)||upper(prepared.currency)!=="KES"||date(prepared.latestPeriod?.periodEnd)!==period||number(prepared.currentPrice)!==price)return bad("RESEARCH_INPUT_INSUFFICIENT");
  return {valid:true,security:{...prepared,symbol:security.symbol,name:security.name,sector:security.sector,quantity:0,isHeld:false,
    currentPrice:price,marketPrice:price,marketDataUpdatedAt:q.quotedAt,financialDataUpdatedAt:new Date(period).toISOString()},
    publication:{approvedFilingId:text(publication.approvedFilingId),revisionNumber:number(publication.revisionNumber),promotedAt:publication.promotedAt,periodEnd:new Date(period).toISOString().slice(0,10)},
    quote:q};
}
export function buildPublishedRecoveryCandidate({prepared,report,quotes}={}) {
  if(!prepared?.valid||!report)return null;
  const s=prepared.security,p=prepared.publication,q=prepared.quote,score=number(report.scorecard?.thesisScore),conviction=number(report.scorecard?.convictionPercentage),
    quality=number(report.scorecard?.researchQuality),vc=number(report.scorecard?.valuationConfidence),coverage=number(report.coverage?.percentage),
    price=number(q.price),buyUnder=number(report.priceLevels?.buyUnder),fair=number(report.priceLevels?.fairValue);
  if(report.advisoryOnly!==true||report.safeguards?.missingDataInvented!==false||report.status!=="AVAILABLE"||
    id(report.symbol)!==s.symbol||report.sector!==s.sector||upper(report.currency)!=="KES"||
    !["VERY_ATTRACTIVE","ATTRACTIVE"].includes(report.thesis?.classification?.code)||
    [score,conviction,quality,vc,coverage].some(x=>x===null||x<60||x>100)||coverage<70||
    number(report.priceLevels?.currentPrice)!==price||!(buyUnder>0&&fair>price&&price<=buyUnder&&buyUnder<=fair)||
    (Array.isArray(report.warnings)&&report.warnings.some(x=>["HIGH","CRITICAL"].includes(upper(x?.severity))))||
    !text(report.thesis?.narrative))return null;
  return {symbol:s.symbol,name:s.name,sector:s.sector,action:"BUY",advisorAction:"BUY",quantityHeld:0,
    price,quotedAt:q.quotedAt,marketDate:quotes.marketDate,priceStatus:quotes.status,priceSource:quotes.source,
    confidence:Math.min(conviction,quality,vc)>=80?"HIGH":"MEDIUM",score,concentrationBlocked:false,
    evidenceScope:"PUBLISHED_NSE_RESEARCH",publication:p,modelBuyUnder:buyUnder,modelFairValue:fair,
    rationale:text(report.thesis.narrative),advisoryOnly:true};
}
export function mergeRecoveryMarketEvidence(base,screen={}) {
  if(base?.status!=="AVAILABLE")return base;
  const held=new Set(base.rows.map(x=>id(x.symbol))),market=Array.isArray(screen.rows)?screen.rows:[],seen=new Map(),dupes=new Set();
  for(const row of market){const symbol=id(row?.symbol);if(!symbol||held.has(symbol)||row?.evidenceScope!=="PUBLISHED_NSE_RESEARCH"||row?.action!=="BUY"||row?.quantityHeld!==0)continue;
    if(seen.has(symbol))dupes.add(symbol);seen.set(symbol,row);}
  const rows=[...base.rows,...[...seen].filter(([symbol])=>!dupes.has(symbol)).map(([,x])=>x)];
  return {...base,scope:"REAL_HOLDINGS_AND_PUBLISHED_NSE_RESEARCH",rows,
    buyCandidates:rows.filter(x=>x.action==="BUY"&&!x.concentrationBlocked),
    marketScreen:{...screen,rows:undefined,eligibleNewCount:rows.length-base.rows.length}};
}

// Bounded request batches, explicit missing/failed counts, and an admission check
// before dispatch and before returning any results. Only the supplied authenticated
// read function is permitted to obtain publication evidence.
export async function screenRecoveryMarket({wealth,quotes,sector,now=Date.now(),assertCurrent,readPublished,normalizeFundamentals,buildReport}={}) {
  const plan=planRecoveryMarketScreen({wealth,quotes,sector,now});
  const result={status:plan.status==="AVAILABLE"?"COMPLETE":"UNAVAILABLE",reason:plan.reason??null,
    sector:sector??null,quotedCandidateCount:plan.candidates.length,excludedInstrumentCount:plan.excludedInstrumentCount,
    duplicateCount:plan.duplicateCount??0,missingCount:0,failedCount:0,rejectedCount:0,reviewedCount:0,rows:[]};
  if(plan.status!=="AVAILABLE")return result;
  if(typeof assertCurrent!=="function"||typeof readPublished!=="function"||typeof buildReport!=="function"||typeof normalizeFundamentals!=="function")throw new Error("Published research dependencies unavailable.");
  const prepared=[];
  const candidates=plan.candidates.slice(0,80);
  if(candidates.length<plan.candidates.length){result.status="PARTIAL";result.reason="SCAN_LIMIT";}
  for(let i=0;i<candidates.length;i+=4){
    await assertCurrent();
    const batch=await Promise.allSettled(candidates.slice(i,i+4).map(async candidate=>{
      await assertCurrent();
      const published=await readPublished(candidate.security.symbol);
      await assertCurrent();
      return {candidate,published};
    }));
    await assertCurrent();
    // A rejected authorization cannot be converted into a "no eligible" decision.
    if(batch.some(x=>x.status==="rejected"&&[401,403].includes(Number(x.reason?.status))))throw new Error("Published fundamental authorization failed.");
    for(const item of batch){
      if(item.status==="rejected"){result.failedCount++;continue;}
      if(item.value.published===null){result.missingCount++;continue;}
      const p=preparePublishedRecoveryResearch({...item.value,quotes,now,normalizeFundamentals});
      if(!p.valid){result.rejectedCount++;continue;}
      prepared.push(p);
    }
  }
  const securities=prepared.map(x=>x.security);
  for(const p of prepared){
    try {
      const report=buildReport({security:p.security,securities,reportPolicy:{includeRawSources:false}});
      result.reviewedCount++;
      const row=buildPublishedRecoveryCandidate({prepared:p,report,quotes});
      if(row)result.rows.push(row);else result.rejectedCount++;
    }catch{result.failedCount++;}
  }
  await assertCurrent();
  if(result.failedCount){result.status="PARTIAL";result.reason="PUBLISHED_READ_OR_RESEARCH_FAILED";}
  return result;
}

export function recoveryPortfolioIdentity(wealth) {
  if(wealth?.active!==true||wealth.safeguards?.practiceIncluded!==false||!Array.isArray(wealth.holdings))return null;
  const net=number(wealth.netWorth),holdings=number(wealth.holdingsValue);
  if(net===null||holdings===null)return null;
  const rows=wealth.holdings.map(h=>[id(h?.symbol??h?.ticker??h?.code),text(h?.sector),number(h?.quantity),number(h?.marketValue??h?.currentValue??h?.value),number(h?.marketPrice??h?.price)]);
  if(rows.some(r=>!r[0]||!r[1]||r[2]===null||(r[3]===null&&r[4]===null)))return null;
  return JSON.stringify([net,holdings,rows.map(x=>JSON.stringify(x)).sort()]);
}
