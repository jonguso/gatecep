// Read-only REAL opportunity basket. Existing H22 ratings and Goal Recovery
// construction are reused; the adapter supplies questionnaire strategy and
// whole-share/fee/concentration checks. No persisted target or order is created.
import { canonicalRows, riskLimits, eligibleSecurityDecisionQuotes,
  evaluatePublishedMarketRating, evaluateBrokerResearchScreen } from "./coachSecurityDecisionService.js";
import { findCurrentNseSecurity } from "../../utils/nseSecurityMaster.js";
import { canonicalSecuritySymbol } from "../trading/securityIdentityService.js";
import { buildGoalPreservingDiversifiedRecoveryAllocation } from "../wealth-journey/goalRecoveryDiversifiedAllocationService.js";
import { estimateBrokerOrderCharges, isVerifiedBrokerFeeSchedule } from "../../services/brokers/brokerFeeAdviceService.js";
import {PRIVATE_AXYS_METHOD,PRIVATE_AXYS_BASIS,PRIVATE_AXYS_DISCLOSURE} from "./nativeAxysPrivateScreen.js";

const n=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
const finiteMoney=v=>n(v)!==null&&v>=0&&v<=1e12;
const centsDown=v=>Math.floor(v*100+1e-7);
const centsUp=v=>Math.ceil(v*100-1e-7);
const fmt=v=>"KES "+v.toFixed(2);
const pct=v=>v.toFixed(2)+"%";
const symbolFor=v=>findCurrentNseSecurity(canonicalSecuritySymbol(String(v??"").trim().toUpperCase().replace(/\.NR$/,"")));
const eligibleBuy=r=>["BUY","STRONG BUY"].includes(r?.rating);
const noRating=reason=>({kind:"REAL_OPPORTUNITY_BASKET",recommendation:"NOT RATED",confidence:null,answer:reason,
  purchases:[],holdingReviews:[],evidence:[],advisoryOnly:true});
const riskKeys=["maximumSingleHoldingPercentage","maximumSectorPercentage","maximumTopThreePercentage"];

export function parsePortfolioOpportunityQuestion(value){
  const q=String(value??"").trim().replace(/\s+/g," ").replace(/[?.!]+$/,"");
  if(/^(find investment opportunities|what should i invest in|what should i buy|recommend a portfolio|review (my|the) investment opportunities)$/i.test(q))return {budget:null};
  const m=q.match(/^(?:invest|allocate|find investments for|find investment opportunities for) (?:KES|KSH)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)$/i);
  if(!m)return null;
  const budget=Number(m[1].replace(/,/g,""));
  return finiteMoney(budget)&&budget>0?{budget}:null;
}

export function mapQuestionnaireStrategy(context,owner){
  const dna=context?.investorDNA;
  if(context?.authority!=="SERVER_REAL_DNA"||context.ownerId!==owner||context.productScope!=="REAL"||
     context.realDNAStatus!=="READY"||dna?.userId!==owner||dna.productScope!=="REAL"||
     dna.confirmationSource!=="INVESTOR_QUESTIONNAIRE"||
     !["DIVIDEND_INCOME","WEALTH_GROWTH","FINANCIAL_FREEDOM","RETIREMENT","HOME_PURCHASE"].includes(dna.goal)||
     !["CONSERVATIVE","BALANCED","GROWTH","AGGRESSIVE"].includes(dna.riskProfile)||
     !["UNDER_1_YEAR","1_3_YEARS","3_5_YEARS","5_PLUS_YEARS","10_PLUS_YEARS"].includes(dna.timeHorizon))return null;
  const strategy=dna.goal==="DIVIDEND_INCOME"?"INCOME":dna.goal==="WEALTH_GROWTH"?"GROWTH":"BALANCED";
  // Never turn a short funding horizon into an automatic share purchase.
  return {goal:dna.goal,riskProfile:dna.riskProfile,strategy,timeHorizon:dna.timeHorizon,
    purchaseReviewAllowed:dna.timeHorizon!=="UNDER_1_YEAR"};
}

// A configured, verified fee schedule is only an estimate for the uniquely
// selected active broker. Aggregate cash is never an executable account budget.
export function opportunityFeeModel(accounts){
  const active=(Array.isArray(accounts)?accounts:[]).filter(a=>a?.connected===true&&a.linked===true&&
    a.status==="ACTIVE"&&typeof a.brokerId==="string"&&/^[A-Z0-9_-]{1,32}$/.test(a.brokerId)&&
    !/^(GDB|GATECEP|SIM|DEMO|PRACTICE)/i.test(a.brokerId));
  const defaults=active.filter(a=>a.defaultBroker===true);
  const account=defaults.length===1?defaults[0]:active.length===1?active[0]:null;
  const s=account?.feeSchedule;
  const fields=["commissionRatePct","otherChargesRatePct","minimumCommission","fixedCharges"];
  if(account&&typeof account.id==="string"&&account.id&&isVerifiedBrokerFeeSchedule(s)&&s.currency==="KES"&&
    fields.every(k=>finiteMoney(s[k]))&&s.commissionRatePct+s.otherChargesRatePct<=100&&
    Number.isFinite(Date.parse(s.verifiedAt))){
    const schedule=Object.fromEntries(fields.map(k=>[k,s[k]]));
    return {kind:"CONFIGURED_VERIFIED_ESTIMATE",brokerId:account.brokerId,accountId:account.id,
      schedule:{...schedule,currency:"KES",verified:true,source:s.source,verifiedAt:s.verifiedAt}};
  }
  return {kind:"ASSUMED_3_PERCENT",brokerId:null};
}
function feeCents(model,grossCents){
  if(model.kind==="ASSUMED_3_PERCENT")return Math.ceil(grossCents*3/100);
  const estimate=estimateBrokerOrderCharges({schedule:model.schedule,consideration:grossCents/100});
  const c=estimate?.totalCharges;
  return finiteMoney(c)?centsUp(c):Infinity;
}

// Same quote validity gate as the single-security decision, no alternate
// provider or board quote fallback. Duplicate canonical tickers fail closed.
export function opportunityQuoteCandidates(quotes,now){
  const bySector=new Map();
  for(const q of Array.isArray(quotes?.quotes)?quotes.quotes:[]){
    const s=symbolFor(q?.symbol);
    if(s&& !["ETF","REIT"].includes(s.sector))bySector.set(s.sector,s);
  }
  return [...bySector.values()].flatMap(s=>eligibleSecurityDecisionQuotes(quotes,s,now))
    .sort((a,b)=>a.security.symbol.localeCompare(b.security.symbol));
}

// H22's approved-filing priority is retained. An unsuccessful read or invalid
// approved filing is not permission to fall back to broker screening.
export function evaluateOpportunityEvidence({candidate,prepared,report,screening,publicationAbsent,quotes,now}={}){
  const s=candidate?.security,q=candidate?.quote,price=Number(q?.price);
  const verified=eligibleSecurityDecisionQuotes(quotes,s,now).find(x=>x.security.symbol===s?.symbol);
  if(!verified||Number(verified.quote.price)!==price||verified.quote.quotedAt!==q.quotedAt)return null;
  const published=prepared?.valid&&prepared.security?.symbol===s.symbol&&
    Number(prepared.quote?.price)===price&&prepared.quote?.quotedAt===q.quotedAt
    ?evaluatePublishedMarketRating({prepared,report,quotes}):null;
  const market=published??(publicationAbsent===true&&!prepared?.valid?
    evaluateBrokerResearchScreen({screening,security:s,price,marketDate:quotes.marketDate,now}):null);
  if(!market)return null;
  const dividend=market.brokerResearch?.dividendYield??(published&&n(prepared.security.dividendPerShare)!==null&&prepared.security.dividendPerShare>=0?
    100*prepared.security.dividendPerShare/price:null);
  const earnings=market.brokerResearch?.earningsYield??(published&&n(prepared.security.earningsPerShare)!==null&&prepared.security.earningsPerShare>0?
    100*prepared.security.earningsPerShare/price:null);
  return {symbol:s.symbol,name:s.name,sector:s.sector,price,rating:market.rating,confidence:market.confidence,
    confidenceLevel:market.confidenceLevel??null,dividendYield:n(dividend)!==null&&dividend>=0&&dividend<=40?dividend:null,
    earningsYield:n(earnings)!==null&&earnings>0?earnings:null,
    basis:market.brokerResearch?(market.brokerResearch.method===PRIVATE_AXYS_METHOD?PRIVATE_AXYS_BASIS:"AIB-AXYS_SCREEN"):"APPROVED_PUBLICATION",
    ...(market.brokerResearch?.method===PRIVATE_AXYS_METHOD?{privateScreen:true,benchmark:market.brokerResearch.benchmark}:{}),
    sourceDate:market.brokerResearch?.sourceNoteDate??prepared?.publication?.periodEnd??null,
    quoteDate:quotes.marketDate};
}

function strategyScore(row,strategy){
  // Ranking preference only, not confidence or a predicted return.
  const d=row.dividendYield,e=row.earningsYield;
  if(strategy==="INCOME")return d>0?Math.min(d,40):null;
  if(strategy==="GROWTH")return e>0?Math.min(e,100):null;
  return e>0&&d!==null?(Math.min(e,100)/2+Math.min(d,40)):null;
}
function exposures(rows){
  const total=rows.reduce((v,r)=>v+r.marketValue,0),sectors=new Map();
  for(const r of rows)sectors.set(r.sector,(sectors.get(r.sector)||0)+r.marketValue);
  const weights=new Map(rows.map(r=>[r.symbol,100*r.marketValue/total]));
  return {total,sectors:new Map([...sectors].map(([s,v])=>[s,100*v/total])),weights,
    topThree:100*[...rows].sort((a,b)=>b.marketValue-a.marketValue).slice(0,3).reduce((s,r)=>s+r.marketValue,0)/total};
}
function addHolding(rows,row,gross,quantity){
  const found=rows.find(r=>r.symbol===row.symbol);
  return found?rows.map(r=>r===found?{...r,marketValue:r.marketValue+gross,quantity:r.quantity+quantity}:r):
    [...rows,{symbol:row.symbol,sector:row.sector,marketValue:gross,quantity}];
}
function withinPurchaseLimits(rows,base,added,limits){
  const now=exposures(rows),eps=1e-8;
  // An existing unrelated overweight may remain, but cannot worsen.
  // Every added holding and sector must be within the DNA and active limits.
  if(now.topThree>limits.maximumTopThreePercentage+eps)return false;
  for(const [id,w] of now.weights){
    const old=base.weights.get(id)||0;
    if(w>Math.max(limits.maximumSingleHoldingPercentage,old)+eps||(added.symbols.has(id)&&w>limits.maximumSingleHoldingPercentage+eps))return false;
  }
  for(const [id,w] of now.sectors){
    const old=base.sectors.get(id)||0;
    if(w>Math.max(limits.maximumSectorPercentage,old)+eps||(added.sectors.has(id)&&w>limits.maximumSectorPercentage+eps))return false;
  }
  return true;
}

export function buildPortfolioOpportunityBasket({intent,wealth,dna,config,ownerId,quotes,evaluated=[],accounts=[],coverage={},now=Date.now()}={}){
  const profile=mapQuestionnaireStrategy(dna,ownerId),holdings=canonicalRows(wealth),limits=riskLimits(dna,config,ownerId);
  if(!profile||!holdings||!limits||riskKeys.some(k=>!Number.isFinite(limits[k])))return noRating("A reconciled REAL portfolio with invested holdings and confirmed questionnaire-derived Investor DNA are required. Cash-only portfolios need a separate starter plan.");
  const cash=Number(wealth.availableCash);
  if(!finiteMoney(cash))return noRating("Verified aggregate broker cash is unavailable.");
  const budget=intent?.budget===null?centsDown(cash)/100:intent?.budget;
  if(!finiteMoney(budget)||budget>cash)return noRating("The requested budget exceeds verified aggregate broker cash or is invalid. No basket was proposed.");
  if(!profile.purchaseReviewAllowed)return noRating("Your questionnaire indicates a funding horizon under one year. Review liquidity and Goal Recovery before allocating cash to shares.");
  const model=opportunityFeeModel(accounts),base=exposures(holdings),budgetCents=centsDown(budget);
  const holdingReviews=[],opportunities=[],seen=new Set();
  for(const row of evaluated){
    if(!row||seen.has(row.symbol))continue;
    seen.add(row.symbol);
    if(!["BUY","STRONG BUY","HOLD","REDUCE","SELL"].includes(row.rating)||
       !(((row.basis==="AIB-AXYS_SCREEN"||row.basis===PRIVATE_AXYS_BASIS&&row.privateScreen===true)&&row.confidence===null&&row.confidenceLevel==="LIMITED")||
         (row.basis==="APPROVED_PUBLICATION"&&Number.isFinite(row.confidence)&&row.confidence>=60&&row.confidence<=100)))continue;
    const s=symbolFor(row.symbol),qt=eligibleSecurityDecisionQuotes(quotes,s,now).find(x=>x.security.symbol===row.symbol);
    if(!s||s.symbol!==row.symbol||s.sector!==row.sector||!qt||Number(qt.quote.price)!==row.price)continue;
    const owned=holdings.find(h=>h.symbol===row.symbol);
    if(owned&&Math.abs(owned.marketValue-owned.quantity*row.price)>=0.01)continue;
    if(owned&&["HOLD","SELL","REDUCE","STRONG BUY","BUY"].includes(row.rating)){
      const topThreeMember=[...holdings].sort((a,b)=>b.marketValue-a.marketValue).slice(0,3).some(h=>h.symbol===row.symbol);
      const overweight=(base.weights.get(row.symbol)||0)>limits.maximumSingleHoldingPercentage||
        (base.sectors.get(row.sector)||0)>limits.maximumSectorPercentage||(topThreeMember&&base.topThree>limits.maximumTopThreePercentage);
      const review=overweight||["SELL","REDUCE"].includes(row.rating)?"REVIEW REDUCTION":"REVIEW HOLD";
      holdingReviews.push({...row,review,currentWeight:base.weights.get(row.symbol),currentSectorWeight:base.sectors.get(row.sector)});
    }
    if(!eligibleBuy(row))continue;
    const score=strategyScore(row,profile.strategy);
    if(score===null)continue;
    // Existing constructor accepts BUY plus ordinal research evidence; never
    // convert a limited broker screen into a numeric confidence percentage.
    opportunities.push({...row,action:"BUY",score,researchConfidence:row.confidence,confidence:row.confidence!==null?(row.confidence>=80?"HIGH":"MEDIUM"):"LIMITED",
      rationale:"Questionnaire strategy preference; "+row.basis+"; market "+row.rating});
  }
  const selection=buildGoalPreservingDiversifiedRecoveryAllocation({holdings,opportunities,
    recoveryAmount:budgetCents/100,sectorLimitPercent:limits.maximumSectorPercentage,minimumDistinctSectors:2,maximumSecurities:4});
  
  let projected=holdings,spent=0;
  const purchases=[],added={symbols:new Set(),sectors:new Set()};
  for(const leg of selection.allocation||[]){
    const row=evaluated.find(r=>r.symbol===leg.symbol);
    if(!row||!opportunities.some(r=>r.symbol===row.symbol)||!finiteMoney(row.price)||row.price<=0)continue;
    // EOD share prices must be exactly expressible in KES cents for this estimate.
    const priceCents=Math.round(row.price*100);
    if(!Number.isSafeInteger(priceCents)||priceCents<=0||Math.abs(priceCents/100-row.price)>1e-9)continue;
    const legBudget=Math.min(centsDown(leg.proposedAmount),budgetCents-spent);
    const trial=q=>{
      const gross=q*priceCents,fee=feeCents(model,gross),cost=gross+fee;
      return {gross,fee,cost,next:addHolding(projected,row,gross/100,q)};
    };
    const check=q=>{
      const t=trial(q);
      return t.cost<=legBudget&&withinPurchaseLimits(t.next,base,{
        symbols:new Set([...added.symbols,row.symbol]),sectors:new Set([...added.sectors,row.sector])
      },limits);
    };
    // Starting from a valid one-share increment, all applicable added
    // security/sector caps and the upper top-three bound have interval feasibility.
    // No risk-limit override when a one-share standalone increment fails.
    if(legBudget<priceCents||!check(1))continue;
    let lo=1,hi=Math.min(1e9,Math.floor(legBudget/priceCents));
    while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(check(mid))lo=mid;else hi=mid-1;}
    if(!check(lo))continue;
    const t=trial(lo);spent+=t.cost;projected=t.next;added.symbols.add(row.symbol);added.sectors.add(row.sector);
    purchases.push({...row,quantity:lo,gross:t.gross/100,estimatedCharges:t.fee/100,estimatedCost:t.cost/100,
      currentWeight:base.weights.get(row.symbol)||0,currentSectorWeight:base.sectors.get(row.sector)||0});
  }
  // A single remaining leg is not a diversified basket. Return no partial plan,
  // and do not represent the unspent cash as a prescribed allocation.
  const accepted=purchases.length>=2&&added.sectors.size>=2&&spent<=budgetCents&&withinPurchaseLimits(projected,base,added,limits);
  const rows=accepted?purchases:[];
  const after=accepted?exposures(projected):base;
  for(const row of rows){row.projectedWeight=after.weights.get(row.symbol);row.projectedSectorWeight=after.sectors.get(row.sector);}
  const used=accepted?spent/100:0;
  const confidenceLabel=r=>r.confidence===null?"Limited research confidence":r.confidence+"% research confidence";
  const coverageText=(coverage.partial?"Partial":"Completed")+" quoted-equity review: "+(coverage.reviewed??0)+"/"+(coverage.eligible??0)+"; "+(coverage.rated??0)+" rated; "+(coverage.failed??0)+" read/report failures. ETF/REIT research not rated in this pathway.";
  const feeText=model.kind==="ASSUMED_3_PERCENT"?"3% assumed purchase-cost allowance; not a verified fee cap.":"Configured "+model.brokerId+" fee schedule estimate; not a broker quote.";
  const privateRated=evaluated.filter(r=>r?.basis===PRIVATE_AXYS_BASIS&&r.privateScreen===true).length;
  const summary=(privateRated?PRIVATE_AXYS_DISCLOSURE+" ":"")+(rows.length?"A "+profile.strategy.toLowerCase()+"-oriented purchase basket: "+rows.length+" securities; modeled cost "+fmt(used)+". "+fmt(Math.max(0,budgetCents-spent)/100)+" remains unspent in this scenario.":
    "No diversified purchase basket is supported within the available evidence, budget and risk limits. Unspent cash remains purchasing power.");
  return {kind:"REAL_OPPORTUNITY_BASKET",recommendation:rows.length?"REVIEW BASKET":"NO BASKET",confidence:null,answer:summary,
    strategy:profile.strategy,goal:profile.goal,riskProfile:profile.riskProfile,budget,estimatedCost:used,unspentBudget:accepted?(budgetCents-spent)/100:budget,
    purchases:rows.map(r=>({...r,confidenceLabel:confidenceLabel(r)})),
    holdingReviews:holdingReviews.sort((a,b)=>b.currentWeight-a.currentWeight).slice(0,8).map(r=>({...r,confidenceLabel:confidenceLabel(r)})),
    coverage,feeText,evidence:[coverageText,...(privateRated?[PRIVATE_AXYS_DISCLOSURE,privateRated+" private AXYS screens; report 2026-12-29; H22 IFB reference 12.45% dated 2026-10-22 + 5.5 percentage-point premium; not a live yield."]:[]),feeText,"Aggregate cash is illustrative; no broker account is selected for execution.",
      "Maximum whole shares within each selected constructor budget and concentration limits; not a global cash-exhaustion optimizer.",
      "Current top three "+pct(base.topThree)+"; modeled top three "+pct(after.topThree)+".",
      "Strategy ranking uses current earnings/dividend evidence, not a forecast or probability of gain. Balanced ranking requires both metrics; income ranking requires positive dividend evidence."],
    advisoryOnly:true};
}
