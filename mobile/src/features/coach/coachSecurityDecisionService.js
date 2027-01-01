// Read-only presentation adapter for the existing NSE research and REAL portfolio authorities.
// This is a hypothetical single-security review, never an order or asset-allocation target.
import { findCurrentNseSecurity } from "../../utils/nseSecurityMaster.js";
import { canonicalSecuritySymbol } from "../trading/securityIdentityService.js";
import { buildPublishedRecoveryCandidate } from "../wealth-journey/goalRecoveryMarketEvidenceService.js";
import { calculateSectorAccommodation, calculateSectorReduction } from "../trading/coachGDecisionAccommodationService.js";
import { listRiskProfiles } from "../risk/riskProfiles.js";
import {isNativeAxysPrivateScreen,PRIVATE_AXYS_METHOD,PRIVATE_AXYS_DISCLOSURE} from "./nativeAxysPrivateScreen.js";

import {isSessionQuote} from "../../services/markets/nseQuoteFreshness.js";

const text = v => String(v ?? "").trim();
const num = v => ["number","string"].includes(typeof v) && text(v) !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
const positive = v => num(v) !== null && num(v) > 0;
const securityFor = v => findCurrentNseSecurity(canonicalSecuritySymbol(text(v).toUpperCase().replace(/\.NR$/,"")));
const day=86400000;
// The same canonical EOD quote determines research and the hypothetical portfolio projection.
// A board screening snapshot can never enter this path as a replacement quote.
export function eligibleSecurityDecisionQuotes(quotes,security,now=Date.now()) {
  if(quotes?.valuationEligible!==true||!["EOD","STALE"].includes(quotes.status)||quotes.error||
    !text(quotes.source)||/(demo|mock|fake|fallback|simulat|generated|synthetic|seed)/i.test(quotes.source)||
    !Array.isArray(quotes.quotes)||!security||!Number.isFinite(now))return [];
  const date=Date.parse(quotes.marketDate);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text(quotes.marketDate))||!Number.isFinite(date)||
     new Date(date).toISOString().slice(0,10)!==quotes.marketDate||date>now||now-date>7*day)return [];
  const grouped=new Map(),duplicates=new Set();
  for(const q of quotes.quotes){
    const identity=securityFor(q?.symbol);
    if(!identity||identity.sector!==security.sector)continue;
    if(grouped.has(identity.symbol))duplicates.add(identity.symbol);
    grouped.set(identity.symbol,{security:identity,quote:q});
  }
  return [...grouped.values()].filter(({security:identity,quote:q})=>{
    return !duplicates.has(identity.symbol)&&positive(q.price)&&isSessionQuote(q,quotes,now);
  }).sort((a,b)=>a.security.symbol.localeCompare(b.security.symbol));
}
const percent = v => v === null ? "not available" : v.toFixed(2) + "%";
const money = v => "KES " + v.toFixed(2);
const limitKeys = ["maximumSingleHoldingPercentage","maximumSectorPercentage","maximumTopThreePercentage"];
const notRated = (symbol, reason) => ({ kind:"REAL_SECURITY_DECISION", symbol, recommendation:"NOT RATED", confidence:null,
  marketRating:null, answer:reason, evidence:[], advisoryOnly:true });

// Bounded grammar: one explicit ticker, one action and optionally one explicit KES budget or whole-share quantity.
// Other questions retain the existing Coach G transport. Never guess a ticker from prose or parse an ambiguous number.
export function parseSecurityDecisionQuestion(value) {
  const q = text(value).replace(/\s+/g," ").replace(/[?.!]+$/,"");
  const match = q.match(/^(?:(?:should i|can i|what if i|would you recommend i) )?(buy|sell|reduce|hold) (?:(\d[\d,]*) shares? (?:of )?)?([A-Za-z0-9.]{1,16})(?: (?:for|with|worth) (?:KES|KSH)\s*([\d,]+(?:\.\d{1,2})?)| (\d[\d,]*) shares?)?$/i);
  if (!match) return null;
  const security = securityFor(match[3]);
  if (!security) return null;
  const action = match[1].toUpperCase();
  const shares = match[2] || match[5] ? Number((match[2] || match[5]).replace(/,/g,"")) : null;
  const budget = match[4] ? Number(match[4].replace(/,/g,"")) : null;
  if ((match[2] && (match[4] || match[5])) || (action==="HOLD" && (shares!==null || budget!==null)) ||
      (shares!==null && (!Number.isSafeInteger(shares)||shares<=0||shares>1e9)) ||
      (budget!==null && (!positive(budget)||budget>1e12))) return null;
  return {symbol:security.symbol, action, shares, budget};
}

// The existing publication gate supplies source, approval, period, currency and canonical price.
// Market rating is separate from the investor's concentration decision.
export function evaluatePublishedMarketRating({prepared,report,quotes}={}) {
  if(!prepared?.valid || !report) return null;
  const price=num(prepared.quote?.price), levels=report.priceLevels || {};
  const scores=[report.scorecard?.convictionPercentage,report.scorecard?.researchQuality,report.scorecard?.valuationConfidence,report.coverage?.percentage].map(num);
  const code=report.thesis?.classification?.code;
  if(report.advisoryOnly!==true || report.safeguards?.missingDataInvented!==false || report.status!=="AVAILABLE" ||
     securityFor(report.symbol)?.symbol!==prepared.security.symbol || report.sector!==prepared.security.sector ||
     report.currency!=="KES" || !positive(price) || num(levels.currentPrice)!==price ||
     scores.some(x=>x===null||x<60||x>100)||scores[3]<70 ||
     !positive(report.scorecard?.thesisScore)||num(report.scorecard.thesisScore)>100 ||
     !Array.isArray(report.warnings)||report.warnings.some(x=>["HIGH","CRITICAL"].includes(text(x?.severity).toUpperCase())) ||
     !text(report.thesis?.narrative)) return null;
  const confidence=Math.floor(Math.min(...scores));
  const buy=buildPublishedRecoveryCandidate({prepared,report,quotes});
  const fair=num(levels.fairValue), sell=num(levels.sellOver), buyUnder=num(levels.buyUnder), strong=num(levels.strongBuyBelow);
  if(buy) return {rating:code==="VERY_ATTRACTIVE"&&confidence>=80&&strong>0&&strong<=buyUnder&&price<=strong?"STRONG BUY":"BUY",confidence};
  if(!positive(fair)||!positive(buyUnder)||!positive(sell)||!(buyUnder<fair&&fair<sell))return null;
  if(["CAUTIOUS","UNATTRACTIVE"].includes(code)&&price>=sell)
    return {rating:code==="UNATTRACTIVE"&&confidence>=80?"SELL":"REDUCE",confidence};
  if(["BALANCED","MODERATELY_ATTRACTIVE"].includes(code)&&price>buyUnder&&price<sell)
    return {rating:"HOLD",confidence};
  // Not a fallback HOLD; contradictory or incomplete research does not support a rating.
  return null;
}

// The Market Board's published opportunity-cost screen is conditional research,
// not an AIB-AXYS trade recommendation or issuer filing. The quote always comes
// from the separately verified NSE authority. No financial period is inferred.
export function evaluateBrokerResearchScreen({screening,security,price,marketDate,now}={}){
 const s=screening,b=s?.brokerResearch?.benchmark,m=s?.metrics;
 const exactDate=v=>{
  if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
  const t=Date.parse(v);return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v?t:null;
 };
 const native=isNativeAxysPrivateScreen(s);
 const note=exactDate(s?.sourceNoteDate),snapshot=native?note:Date.parse(s?.snapshotFetchedAt),bench=exactDate(b?.asOf),
  quoteDate=exactDate(marketDate),inputDate=exactDate(s?.metricsAsOf);
 const finite=v=>typeof v==="number"&&Number.isFinite(v);
 if(!security||["ETF","REIT"].includes(security.sector)||s?.symbol!==security.symbol||s.source!=="AIB-AXYS"||
    (!native&&s.scope!=="SCREENING_ONLY")||s.ratingEligible!==false||!Number.isFinite(now)||!Number.isFinite(snapshot)||
    snapshot>now+300000||now-snapshot>7*day||note===null||note>snapshot||note>now||quoteDate===null||note>quoteDate||
    bench===null||bench>snapshot||bench>now||bench>quoteDate||now-bench>120*day||
    !(native?b?.origin==="H22_DATED_REFERENCE":["BOARD_DATED_REFERENCE","BOARD_SNAPSHOT"].includes(b?.origin))||!finite(b.ifb)||b.ifb<=0||b.ifb>100||b.equityRiskPremium!==5.5||
    !["ABSENT","VALID"].includes(s.brokerResearch?.inputDateState)||
    (s.brokerResearch.inputDateState==="ABSENT"&&s.metricsAsOf!==null)||
    (s.brokerResearch.inputDateState==="VALID"&&(inputDate===null||inputDate>snapshot||inputDate>quoteDate||s.inputDateStatus!=="DATED"))||
    !finite(price)||price<=0||!finite(m?.earningsPerShare)||m.earningsPerShare<=0||
    !finite(m?.bookValuePerShare)||m.bookValuePerShare<=0)return null;
 // Input coverage dates and the note date are disclosed, not substituted for a fiscal year.
 // Existing board exclusions: EPS/price positive, P/E <=100, P/B <=50, yield <=40%.
 const pe=price/m.earningsPerShare,pb=price/m.bookValuePerShare;
 if(!finite(pe)||!finite(pb)||pe>100||pb>50)return null;
 const yieldRaw=finite(m.dividendPerShare)&&m.dividendPerShare>=0?100*m.dividendPerShare/price:null;
 const dividendYield=finite(yieldRaw)&&yieldRaw<=40?yieldRaw:null;
 const earningsYield=100*m.earningsPerShare/price;
 if(!finite(earningsYield))return null;
 const rating=earningsYield>=b.ifb+b.equityRiskPremium?"STRONG BUY":earningsYield>=b.ifb?"HOLD":"SELL";
 return {rating,confidence:null,confidenceLevel:"LIMITED",brokerResearch:{
  source:"AIB-AXYS",sourceNoteDate:s.sourceNoteDate,metricsAsOf:s.metricsAsOf,financialPeriodVerified:false,
  benchmark:{...b},quoteDate:marketDate,eps:m.earningsPerShare,bvps:m.bookValuePerShare,
  dps:finite(m.dividendPerShare)&&m.dividendPerShare>=0?m.dividendPerShare:null,
  pe,pb,dividendYield,earningsYield,method:native?PRIVATE_AXYS_METHOD:"BOARD_EARNINGS_YIELD_SCREEN"}};
}

export function canonicalRows(wealth) {
  if(wealth?.active!==true||wealth.sourceId!=="ALL"||wealth.safeguards?.practiceIncluded!==false||
     wealth.reconciliation?.balanced!==true||!Array.isArray(wealth.holdings)||!positive(wealth.holdingsValue)||
     num(wealth.availableCash)===null)return null;
  const map=new Map();
  for(const h of wealth.holdings){
    const s=securityFor(h.canonicalSymbol??h.symbol), qty=num(h.quantity), marketValue=num(h.marketValue);
    if(!s||qty===null||qty<0||marketValue===null||marketValue<0||(qty>0&&marketValue<=0)||(qty===0&&marketValue!==0))return null;
    if(!qty)continue;
    const previous=map.get(s.symbol)||{symbol:s.symbol,sector:s.sector,quantity:0,marketValue:0};
    previous.quantity+=qty;previous.marketValue+=marketValue;map.set(s.symbol,previous);
  }
  const rows=[...map.values()];
  if(Math.abs(rows.reduce((s,h)=>s+h.marketValue,0)-num(wealth.holdingsValue))>=0.01)return null;
  return rows;
}

export function riskLimits(dna,config,ownerId) {
  const profile=listRiskProfiles().find(p=>p.code===dna?.investorDNA?.riskProfile);
  if(dna?.authority!=="SERVER_REAL_DNA"||dna.ownerId!==ownerId||dna.productScope!=="REAL"||
     dna.realDNAStatus!=="READY"||!profile||config?.productMode!=="REAL"||
     !listRiskProfiles().some(p=>p.code===config.profileCode))return null;
  const limits={};
  for(const key of limitKeys) {
    const a=num(profile.limits[key]),b=num(config.limits?.[key]);
    if(!positive(a)||a>100||!positive(b)||b>100)return null;
    limits[key]=Math.min(a,b);
  }
  return limits;
}
const topThree=(values,total)=>total>0?[...values].sort((a,b)=>b-a).slice(0,3).reduce((s,v)=>s+v,0)/total*100:null;
const pct=(a,b)=>b>0?a/b*100:null;

// An aggregate-only scenario uses a clearly labeled 3% assumed cost allowance, not an account-specific fee quote.
// Never treat aggregate broker cash as executable purchasing power. Account-specific fees/settlement remain in Trade.
export function buildSecurityDecision({intent,prepared,report,quotes,wealth,dna,config,ownerId,now=Date.now(),researchStatus=null,screening=null}={}) {
  const security=securityFor(intent?.symbol), symbol=security?.symbol;
  if(!security||!["BUY","SELL","REDUCE","HOLD"].includes(intent?.action))return notRated(null,"Specify one NSE security and action.");
  if((intent.shares!==null&&(!Number.isSafeInteger(intent.shares)||intent.shares<=0||intent.shares>1e9))||
     (intent.budget!==null&&(!positive(intent.budget)||intent.budget>1e12))||
     (intent.shares!==null&&intent.budget!==null))return notRated(symbol,"Specify one valid hypothetical share quantity or KES budget.");
  const target=eligibleSecurityDecisionQuotes(quotes,security,now).find(x=>x.security.symbol===symbol);
  const price=target ? num(target.quote.price) : null;
  const publishedMarket=target&&prepared?.security?.symbol===symbol&&num(prepared?.quote?.price)===price&&
    text(prepared.quote?.quotedAt)===text(target.quote?.quotedAt)
    ?evaluatePublishedMarketRating({prepared,report,quotes}):null;
  const market=publishedMarket??(target&&researchStatus==="PUBLICATION_NOT_FOUND"&&!prepared?.valid?
    evaluateBrokerResearchScreen({screening,security,price,marketDate:quotes.marketDate,now}):null);
  const broker=market?.brokerResearch??null;
  const brokerEvidence=broker?[
    ...(broker.method===PRIVATE_AXYS_METHOD?[PRIVATE_AXYS_DISCLOSURE]:[]),
    "AIB-AXYS source note "+broker.sourceNoteDate+"; financial reporting period unverified"+(broker.metricsAsOf?"; input date "+broker.metricsAsOf: "; financial input date not supplied"),
    "Verified NSE price "+broker.quoteDate+"; EPS "+money(broker.eps)+", BVPS "+money(broker.bvps)+
      ", P/E "+broker.pe.toFixed(2)+"×, P/B "+broker.pb.toFixed(2)+"×, earnings yield "+percent(broker.earningsYield)+
      ", dividend yield "+percent(broker.dividendYield),
    "Dated IFB reference "+percent(broker.benchmark.ifb)+" ("+broker.benchmark.asOf+", "+(broker.benchmark.origin==="H22_DATED_REFERENCE"?"previously accepted H22 dated reference; not a live yield":broker.benchmark.origin==="BOARD_DATED_REFERENCE"?"board reference":"market-board snapshot")+
      "); equity risk premium "+broker.benchmark.equityRiskPremium+" percentage points. Static earnings yield, not a forecast."
  ]:[];
  const ratingReason=market?"":!target?"A verified recent NSE price is unavailable. ":
    researchStatus==="PUBLICATION_NOT_FOUND"?"No approved fundamental publication is available for "+symbol+". ":
    "Verified fundamental evidence does not support a security rating. ";
  const result={...notRated(symbol,""), marketRating:market?.rating??null, researchConfidence:market?.confidence??null,
    researchConfidenceLevel:market?.confidenceLevel??null,brokerResearch:broker,evidence:brokerEvidence};
  const unavailable=message=>ratingReason+message;
  const rows=canonicalRows(wealth), limits=riskLimits(dna,config,ownerId);
  if(!rows||!limits)return {...result,answer:unavailable("Complete REAL portfolio and confirmed Investor DNA risk evidence is required for a personal assessment.")};
  const total=num(wealth.holdingsValue), cash=num(wealth.availableCash);
  const owned=rows.find(h=>h.symbol===symbol), heldValue=owned?.marketValue??0;
  const sectorValue=rows.filter(h=>h.sector===security.sector).reduce((s,h)=>s+h.marketValue,0);
  const current={security:pct(heldValue,total),sector:pct(sectorValue,total),topThree:topThree(rows.map(h=>h.marketValue),total)};
  const context= {sector:security.sector,current,limits,riskProfile:dna.investorDNA.riskProfile};
  const line=()=>symbol+" is "+percent(current.security)+" of your investments; "+security.sector+" is "+percent(current.sector)+".";
  const buyAction=intent.action==="BUY", holdAction=intent.action==="HOLD";
  if(!buyAction&&!owned)return {...result,context,answer:unavailable("You do not currently hold "+symbol+". "+line())};
  if(holdAction) {
    const exceeds=current.security>limits.maximumSingleHoldingPercentage||current.sector>limits.maximumSectorPercentage||current.topThree>limits.maximumTopThreePercentage;
    const rating=market?(market.rating==="SELL"||market.rating==="REDUCE"||exceeds?"REDUCE":(market.rating==="HOLD"||(broker&&market.rating==="STRONG BUY"))?"HOLD":null):null;
    const reason=exceeds?"Current concentration exceeds the DNA or active risk limits.":rating==="REDUCE"?"Review reducing the existing position in light of market research.":rating==="HOLD"?"Market research supports holding within current concentration limits.":"Specify a purchase or sale size to assess the portfolio impact.";
    return {...result,context,recommendation:rating??"NOT RATED",confidence:rating?market.confidence:null,
      decisionSummary:unavailable(reason), answer:unavailable(line()+" "+reason)};
  }
  if(price===null)return {...result,context,answer:unavailable(line()+" Purchase or sale quantities cannot be calculated without a verified price.")};
  // A single ticker request without size gets a one-share illustrative change only, never an implied full allocation.
  const illustrative=intent.shares===null&&intent.budget===null;
  // Round purchase allowance upwards, so the budget is never exceeded by rounding.
  const cost=q=>Math.ceil((q*price*1.03)*100)/100;
  const grossBudget=intent.budget===null?null:Math.floor(intent.budget*100)/100;
  let quantity=intent.shares??(grossBudget!==null?Math.floor(grossBudget/(price*(buyAction?1.03:1))):1);
  if(buyAction&&grossBudget!==null&&cost(quantity)>grossBudget)quantity--;
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1e9)
    return {...result,context,answer:unavailable("The specified budget does not cover a whole share with the assumed purchase charges. "+line())};
  if(buyAction&&cost(quantity)>cash)return {...result,context:{...context,quantity,modeledCost:cost(quantity)},recommendation:market?"HOLD":"NOT RATED",confidence:market?.confidence??null,answer:unavailable("Modeled cost "+money(cost(quantity))+" for "+quantity+" shares exceeds aggregate REAL cash. "+line())};
  // A sale can only use actually held quantity and must reconcile valuation with the quote.
  if(!buyAction&&(quantity>owned.quantity||Math.abs(owned.marketValue-owned.quantity*price)>=0.01))
    return {...result,context,answer:unavailable("The proposed sale size or current holding valuation cannot be reconciled with the verified quote. "+line())};
  // Also refuse to mix a different price for a held security in a BUY what-if.
  if(buyAction&&owned&&Math.abs(owned.marketValue-owned.quantity*price)>=0.01)
    return {...result,context,answer:unavailable("Current holding valuation does not match the verified quote. "+line())};
  const gross=quantity*price, delta=buyAction?gross:-gross, afterTotal=total+delta;
  if(afterTotal<=0)return {...result,context,answer:unavailable("The scenario would leave no invested holdings. Review your goal and liquidity separately.")};
  // Reuse existing sector accommodation/reduction on validated, consolidated inputs.
  const impact=buyAction?calculateSectorAccommodation({holdings:rows,proposedSector:security.sector,proposedAmount:gross,sectorLimitPercent:limits.maximumSectorPercentage}):
    calculateSectorReduction({holdings:rows,proposedSector:security.sector,proposedSymbol:symbol,proposedAmount:gross});
  const values=rows.filter(h=>h.symbol!==symbol).map(h=>h.marketValue).concat(heldValue+delta);
  const after={security:pct(heldValue+delta,afterTotal),sector:pct(sectorValue+delta,afterTotal),topThree:topThree(values,afterTotal)};
  if(Math.abs(after.sector-impact.projectedSectorWeight)>0.011)return {...result,context,answer:unavailable("Portfolio projection did not reconcile.")};
  const violates=after.security>limits.maximumSingleHoldingPercentage||after.sector>limits.maximumSectorPercentage||after.topThree>limits.maximumTopThreePercentage;
  let recommendation="NOT RATED";
  let reason="The requested action is not supported by the available market and concentration evidence.";
  if(!market){
    reason=ratingReason+(violates?"This hypothetical size exceeds a concentration limit. ":"This hypothetical size is within the checked concentration limits. ")+"No buy/sell recommendation is supported by the available research.";
  }else if(buyAction){
    if(violates||["HOLD","REDUCE","SELL"].includes(market.rating)){recommendation="HOLD";reason=violates?"Do not add this size: projected concentration exceeds a risk limit.":"Market research does not support adding at this price.";}
    else if(!illustrative&&["STRONG BUY","BUY"].includes(market.rating)){recommendation=market.rating;reason="Market research supports adding and this hypothetical size is within the checked concentration limits, subject to account cash, actual fees and your goal needs.";}
    else if(illustrative)reason="Specify a budget in KES or number of shares for a size-specific recommendation.";
  }else if(!illustrative&&["REDUCE","SELL"].includes(market.rating)&&after.security<current.security&&after.sector<=current.sector&&after.topThree<=current.topThree+1e-8){
    recommendation=market.rating;reason="Market research supports reducing exposure; modeled security and sector weights decrease.";
  }else if(["STRONG BUY","BUY","HOLD"].includes(market.rating)&&!violates){recommendation="HOLD";reason="Market research does not support selling on its own; consider your liquidity and goal needs.";}
  return {...result,context:{...context,after,quantity,illustrative,modeledCost:buyAction?cost(quantity):null,concentrationLimitExceeded:violates},recommendation,
    confidence:recommendation==="NOT RATED"?null:market?.confidence??null,
    decisionSummary:reason,
    answer:reason+" "+(illustrative?"One-share illustration: ":quantity+" whole shares: ")+symbol+" "+percent(current.security)+" → "+percent(after.security)+"; "+security.sector+" "+percent(current.sector)+" → "+percent(after.sector)+"; top three "+percent(current.topThree)+" → "+percent(after.topThree)+". "+(buyAction?"Modeled cost "+money(cost(quantity))+" including a 3% assumed charge allowance; not a verified broker fee or executable account budget.":"Sale value "+money(gross)+" before broker charges; no sale is executed."),
    evidence:[...brokerEvidence,...(publishedMarket?["Published filing period "+prepared.publication.periodEnd]:[]),"NSE quote "+quotes.marketDate, "Concentration limits: "+dna.investorDNA.riskProfile+" DNA and active REAL risk policy. Confidence measures market research evidence, not probability of gain or complete financial suitability."]};
}
