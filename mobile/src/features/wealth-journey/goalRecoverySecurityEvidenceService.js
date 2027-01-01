// This adapter accepts only the existing REAL holding advisor's evidence.
// A market quote for an unheld security does not establish investment suitability.
import { findCurrentNseSecurity } from "../../utils/nseSecurityMaster.js";
import { canonicalSecuritySymbol } from "../trading/securityIdentityService.js";
import { buildRecoveryAllocationCandidates } from "./goalRecoveryDiversifiedAllocationService.js";
import {isSessionQuote} from "../../services/markets/nseQuoteFreshness.js";
const n=v=>v===null||v===undefined||v===""||typeof v==="boolean"?null:Number.isFinite(Number(v))?Number(v):null;
const clean=v=>String(v??"").trim();
const upper=v=>clean(v).toUpperCase();
const symbol=v=>{const x=canonicalSecuritySymbol(upper(v).replace(/\.NR$/,""));return findCurrentNseSecurity(x)?.symbol??x;};
const buys=new Set(["STRONG_BUY","BUY","ACCUMULATE"]);
const sells=new Set(["REDUCE","SELL"]);
const accepted=new Set([...buys,...sells,"HOLD"]);
const confidence=new Set(["MEDIUM","HIGH","VERY_HIGH"]);
const blocked=v=>/BREACH|EXCEED|CRITICAL/.test(upper(v));
const fail=(status,message)=>({status,message,rows:[],buyCandidates:[],marketUniverseCount:null,scope:"VERIFIED_REAL_HOLDINGS_ONLY"});
export function buildRecoverySecurityEvidence({wealth,advice,quotes,now=Date.now()}={}) {
  if(wealth?.active!==true||!Array.isArray(wealth.holdings)||wealth.safeguards?.practiceIncluded!==false)return fail("REAL_EVIDENCE_UNAVAILABLE","Verified REAL holdings are unavailable.");
  if(!advice||advice.status==="NOT_READY"||!Array.isArray(advice?.recommendations?.recommendations))return fail("ADVISOR_UNAVAILABLE","The investment evidence provider did not return recommendations.");
  if(quotes?.valuationEligible!==true||!["EOD","STALE"].includes(quotes?.status)||quotes?.error||
    !clean(quotes?.source)||/(demo|mock|fake|fallback|simulat|generated)/i.test(quotes.source)||
    !/^\d{4}-\d{2}-\d{2}$/.test(clean(quotes.marketDate))||!Number.isFinite(Date.parse(quotes.marketDate))||Date.parse(quotes.marketDate)>now||now-Date.parse(quotes.marketDate)>7*86400000||!Array.isArray(quotes?.quotes))return fail("MARKET_EVIDENCE_UNAVAILABLE","Verified NSE reference prices are unavailable. No purchase or sale quantities are estimated.");
  const positions=new Map(),quoteMap=new Map(),duplicateQuotes=new Set(),seenQuotes=new Set();
  for(const h of wealth.holdings){
    const id=symbol(h?.symbol??h?.ticker??h?.code),qty=n(h?.quantity),sector=clean(h?.sector);
    if(!id||!(qty>0)||!sector||/^(other|unknown|unclassified|n\/a)$/i.test(sector))continue;
    const old=positions.get(id);
    positions.set(id,{sector:old?.sector??sector,qty:(old?.qty??0)+qty,invalid:old?.invalid===true||Boolean(old&&upper(old.sector)!==upper(sector))});
  }
  for(const q of quotes.quotes){
    const id=symbol(q?.symbol),price=n(q?.price);
    if(!findCurrentNseSecurity(id))continue;
    if(seenQuotes.has(id))duplicateQuotes.add(id);
    seenQuotes.add(id);
    if(!(price>0)||!isSessionQuote(q,quotes,now))continue;
    quoteMap.set(id,{price,quotedAt:q.quotedAt});
  }
  const rows=[],seen=new Set(),duplicates=new Set();
  for(const rec of advice.recommendations.recommendations){
    const id=symbol(rec?.symbol),pos=positions.get(id),q=quoteMap.get(id),action=upper(rec?.action),conf=upper(rec?.confidence?.code);
    if(seen.has(id))duplicates.add(id);
    seen.add(id);
    if(!pos||pos.invalid||!q||duplicateQuotes.has(id)||rec?.isHeld!==true||rec?.status!=="AVAILABLE"||rec?.advisoryOnly!==true||
      !accepted.has(action)||action!==upper(rec?.rating?.code)||!confidence.has(conf)||n(rec?.score)===null||
      n(rec?.portfolio?.quantity)===null||Math.abs(n(rec.portfolio.quantity)-pos.qty)>0.000001||
      upper(rec?.sector)!==upper(pos.sector)||!clean(rec?.explanation))continue;
    const riskStatus=upper(rec?.portfolio?.riskStatus);
    const row={symbol:id,name:clean(rec.name)||id,sector:pos.sector,
      action:buys.has(action)?"BUY":sells.has(action)?"SELL":"HOLD",advisorAction:action,
      quantityHeld:pos.qty,price:q.price,priceSource:quotes.source,quotedAt:q.quotedAt,marketDate:quotes.marketDate,
      priceStatus:quotes.status,confidence:conf,score:n(rec.score),rationale:clean(rec.explanation),
      concentrationStatus:riskStatus,concentrationBlocked:blocked(riskStatus),
      evidenceScope:"VERIFIED_REAL_HOLDING",advisoryOnly:true};
    rows.push(row);
  }
  const unique=rows.filter(x=>!duplicates.has(x.symbol)).sort((a,b)=>b.score-a.score);
  return {status:"AVAILABLE",scope:"VERIFIED_REAL_HOLDINGS_ONLY",marketUniverseCount:quoteMap.size,
    rows:unique,buyCandidates:unique.filter(x=>x.action==="BUY"&&!x.concentrationBlocked)};
}

export function buildSectorRecoverySecurityReview({evidence,holdings,sectorRow,sectorPlan,months,allowPurchases=true}={}) {
  if(evidence?.status!=="AVAILABLE")return {status:"UNAVAILABLE",rows:[]};
  const sector=clean(sectorRow?.sector),total=n(sectorRow?.directedContribution),periods=n(months);
  const monthlyBudget=periods>0&&total>0?Math.floor(total/periods*100)/100:0;
  const targetSectorWeights=Object.fromEntries((Array.isArray(sectorPlan)?sectorPlan:[]).map(x=>[x.sector,x.targetPercentage]));
  const candidates=allowPurchases&&monthlyBudget>0?buildRecoveryAllocationCandidates({holdings,opportunities:evidence.buyCandidates.filter(x=>x.sector===sector),recoveryAmount:monthlyBudget,targetSectorWeights,sectorLimitPercent:40}).eligible:[];
  const qualified=new Map(candidates.map(x=>[x.symbol,x]));
  const rows=evidence.rows.filter(x=>x.sector===sector).map(x=>{
    const candidate=qualified.get(x.symbol);
    // Alternatives individually compare the sector budget. They are not a combined basket.
    const budget=candidate?Math.min(monthlyBudget,n(candidate.maxAdditionalBeforeSectorGuard)??0):0;
    const qty=budget>0?Math.floor(budget/x.price):0;
    return {...x,scenarioEligible:Boolean(candidate&&qty>0),monthlyBudget:budget,
      approximateShares:qty,estimatedGross:Math.round(qty*x.price*100)/100,
      projectedSectorWeight:candidate?.wholeBudgetProjectedSectorWeight??null};
  });
  return {status:"AVAILABLE",monthlyBudget,rows,advisoryOnly:true};
}
