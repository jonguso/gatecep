import test from "node:test";
import assert from "node:assert/strict";
import { buildPortfolioOpportunityBasket,mapQuestionnaireStrategy,opportunityFeeModel,opportunityQuoteCandidates,parsePortfolioOpportunityQuestion,evaluateOpportunityEvidence } from "../../../mobile/src/features/coach/coachPortfolioOpportunityService.js";
import { runCoachPortfolioOpportunity } from "../../../mobile/src/features/coach/coachPortfolioOpportunityOrchestrator.js";
import { findCurrentNseSecurity } from "../../../mobile/src/utils/nseSecurityMaster.js";
import { RISK_PROFILES } from "../../../mobile/src/features/risk/riskProfiles.js";

// Entirely synthetic observations, not market research or expected returns.
const ownerId="11111111-1111-1111-1111-111111111111";
const now=Date.now(), day=new Date(now).toISOString().slice(0,10);
const holdings=["EQT","SCOM","KEGN","BRIT","EABL","KQ","CTUM","CGEN"].map(symbol=>({
  symbol,sector:findCurrentNseSecurity(symbol).sector,quantity:100,marketValue:10000,marketPrice:100
}));
const wealth={active:true,sourceId:"ALL",safeguards:{practiceIncluded:false},reconciliation:{balanced:true},holdings,holdingsValue:80000,availableCash:10000,netWorth:90000};
const dna={authority:"SERVER_REAL_DNA",ownerId,productScope:"REAL",realDNAStatus:"READY",
  investorDNA:{userId:ownerId,productScope:"REAL",confirmationSource:"INVESTOR_QUESTIONNAIRE",goal:"DIVIDEND_INCOME",riskProfile:"GROWTH",timeHorizon:"5_PLUS_YEARS"}};
const config={productMode:"REAL",profileCode:"GROWTH",limits:RISK_PROFILES.GROWTH.limits};
const symbols=["EQT","SCOM","KEGN","BRIT","EABL","KQ","CTUM","CGEN","GLD"];
const quotes={valuationEligible:true,status:"EOD",source:"VERIFIED_NSE_EOD",marketDate:day,
  quotes:symbols.map(symbol=>({symbol,price:100,quotedAt:new Date(now).toISOString()}))};
const screening=symbol=>({symbol,source:"AIB-AXYS",scope:"SCREENING_ONLY",ratingEligible:false,snapshotFetchedAt:new Date(now).toISOString(),
  sourceNoteDate:day,inputDateStatus:"UNDATED",metricsAsOf:null,metrics:{earningsPerShare:25,bookValuePerShare:80,dividendPerShare:5},
  brokerResearch:{inputDateState:"ABSENT",benchmark:{asOf:day,origin:"BOARD_DATED_REFERENCE",ifb:12,equityRiskPremium:5.5}}});
const candidates=opportunityQuoteCandidates(quotes,now);
const evaluated=candidates.map(candidate=>evaluateOpportunityEvidence({candidate,screening:screening(candidate.security.symbol),
  publicationAbsent:true,quotes,now}));
const base={intent:{budget:null},wealth,dna,config,ownerId,quotes,evaluated,accounts:[],now,
  coverage:{eligible:8,reviewed:8,rated:8,partial:false}};
const verifiedAccount={id:"configured",brokerId:"AIB",status:"ACTIVE",connected:true,linked:true,defaultBroker:true,
  feeSchedule:{currency:"KES",verified:true,source:"fixture",verifiedAt:new Date(now).toISOString(),commissionRatePct:1,
    otherChargesRatePct:0.5,minimumCommission:20,fixedCharges:5}};
test("questionnaire goal drives strategy without a new form, and scope/owner/source must match",()=>{
  assert.equal(mapQuestionnaireStrategy(dna,ownerId).strategy,"INCOME");
  for(const [goal,strategy] of [["WEALTH_GROWTH","GROWTH"],["RETIREMENT","BALANCED"],["HOME_PURCHASE","BALANCED"]])
    assert.equal(mapQuestionnaireStrategy({...dna,investorDNA:{...dna.investorDNA,goal}},ownerId).strategy,strategy);
  assert.equal(mapQuestionnaireStrategy(dna,"other"),null);
  assert.equal(mapQuestionnaireStrategy({...dna,productScope:"PRACTICE"},ownerId),null);
  assert.equal(mapQuestionnaireStrategy({...dna,investorDNA:{...dna.investorDNA,confirmationSource:"LEGACY_FORM"}},ownerId),null);
});
test("explicit general investment question is distinct from single-security intent",()=>{
  assert.deepEqual(parsePortfolioOpportunityQuestion("Find investment opportunities?"),{budget:null});
  assert.deepEqual(parsePortfolioOpportunityQuestion("Invest KES 2,500.25"),{budget:2500.25});
  assert.equal(parsePortfolioOpportunityQuestion("Should I buy EQT?"),null);
});
test("canonical quote gate drops duplicate aliases and excludes ETF/REIT",()=>{
  const dup={...quotes,quotes:[...quotes.quotes,{symbol:"EQTY",price:100,quotedAt:quotes.quotes[0].quotedAt}]};
  assert.equal(opportunityQuoteCandidates(dup,now).some(r=>r.security.symbol==="EQT"),false);
  assert.equal(candidates.some(r=>r.security.symbol==="GLD"),false);
  assert.equal(opportunityQuoteCandidates({...quotes,source:"synthetic"},now).length,0);
});
test("broker research screen remains limited and only follows explicit no-publication evidence",()=>{
  assert(evaluated.every(x=>x?.rating==="STRONG BUY"&&x.confidence===null&&x.confidenceLevel==="LIMITED"));
  const candidate=candidates[0];
  assert.equal(evaluateOpportunityEvidence({candidate,screening:screening(candidate.security.symbol),quotes,now}),null);
  assert.equal(evaluateOpportunityEvidence({candidate,prepared:{valid:false},screening:screening(candidate.security.symbol),publicationAbsent:false,quotes,now}),null);
});
test("diversified basket uses integer shares, exact costs, fees and invested-only exposure",()=>{
  const result=buildPortfolioOpportunityBasket(base);
  assert.equal(result.recommendation,"REVIEW BASKET");
  assert(result.purchases.length>=2);
  assert.equal(new Set(result.purchases.map(x=>x.sector)).size,result.purchases.length);
  assert(result.purchases.every(x=>Number.isInteger(x.quantity)&&x.quantity>0&&x.estimatedCharges===x.gross*0.03&&x.confidence===null));
  assert(result.estimatedCost<=10000);
  assert.equal(result.estimatedCost+result.unspentBudget,10000);
  assert(result.purchases.every(x=>x.currentWeight===12.5&&x.projectedWeight<=30&&x.projectedSectorWeight<=50));
  assert(result.advisoryOnly);
  assert.equal(wealth.holdingsValue,80000);assert.equal(wealth.availableCash,10000);
});
test("verified selected configured fee schedule is used instead of assumed allowance",()=>{
  assert.equal(opportunityFeeModel([verifiedAccount]).kind,"CONFIGURED_VERIFIED_ESTIMATE");
  const result=buildPortfolioOpportunityBasket({...base,accounts:[verifiedAccount]});
  assert(result.purchases.length>=2);
  for(const purchase of result.purchases)assert.equal(purchase.estimatedCharges,Math.max(20,purchase.gross*.01)+purchase.gross*.005+5);
  assert.equal(opportunityFeeModel([{...verifiedAccount,brokerId:"GDB"}]).kind,"ASSUMED_3_PERCENT");
  assert.equal(opportunityFeeModel([verifiedAccount,{...verifiedAccount,id:"other"}]).kind,"ASSUMED_3_PERCENT");
});
test("baskets fail closed for insufficient diversified evidence, overspend and short horizon",()=>{
  assert.equal(buildPortfolioOpportunityBasket({...base,evaluated:evaluated.slice(0,1)}).purchases.length,0);
  assert.equal(buildPortfolioOpportunityBasket({...base,intent:{budget:10001}}).recommendation,"NOT RATED");
  assert.equal(buildPortfolioOpportunityBasket({...base,dna:{...dna,investorDNA:{...dna.investorDNA,timeHorizon:"UNDER_1_YEAR"}}}).purchases.length,0);
  assert.equal(buildPortfolioOpportunityBasket({...base,wealth:{...wealth,safeguards:{practiceIncluded:true}}}).purchases.length,0);
  assert.equal(buildPortfolioOpportunityBasket({...base,config:{...config,limits:{...config.limits,maximumTopThreePercentage:20}}}).purchases.length,0);
});
test("cash-only real portfolio and missing dividend evidence cannot invent a plan",()=>{
  assert.equal(buildPortfolioOpportunityBasket({...base,wealth:{...wealth,holdings:[],holdingsValue:0,netWorth:10000}}).purchases.length,0);
  assert.equal(buildPortfolioOpportunityBasket({...base,evaluated:evaluated.map(r=>({...r,dividendYield:null}))}).purchases.length,0);
});
test("existing holdings review distinguishes concentration from market rating",()=>{
  const out=buildPortfolioOpportunityBasket({...base,config:{...config,limits:{...config.limits,maximumSingleHoldingPercentage:10}}});
  assert.equal(out.purchases.length,0);
  assert(out.holdingReviews.every(x=>x.review==="REVIEW REDUCTION"&&x.rating==="STRONG BUY"));
});
const admission={ownerId,token:"fixture",grant:"fixture-grant"};
const deps=()=>({requireRealAdvisoryContext:async()=>admission,loadCanonicalRealWealthMetrics:async()=>wealth,
  loadCanonicalNseQuotes:async()=>quotes,loadServerRealInvestorContext:async()=>dna,readRealRiskConfiguration:async()=>config,
  loadBrokerAccounts:async()=>[],loadPublishedFundamental:async()=>null,loadBoardScreening:async({symbol})=>screening(symbol),
  buildResearchReadyFundamentals:()=>{throw Error("not needed")},buildStockResearchReport:()=>{throw Error("not needed")}});
const request={intent:{budget:null},accessToken:"fixture",isCurrent:()=>true};
test("authenticated scan uses existing evidence for all eligible quoted equities",async()=>{
  const {result}=await runCoachPortfolioOpportunity(request,deps());
  assert.equal(result.recommendation,"REVIEW BASKET");assert.equal(result.coverage.eligible,8);
  assert.equal(result.coverage.rated,8);assert.equal(result.coverage.partial,false);
});
test("a failed publication read never triggers a broker fallback; coverage is partial",async()=>{
  let fallback=0;
  const d=deps();d.loadPublishedFundamental=async()=>{throw Error("unavailable")};d.loadBoardScreening=async()=>{fallback++;return null};
  const {result}=await runCoachPortfolioOpportunity(request,d);
  assert.equal(fallback,0);assert.equal(result.coverage.partial,true);assert.equal(result.coverage.failed,8);assert.equal(result.purchases.length,0);
});
test("authorization loss, token mismatch, cancellation and changed holding snapshot suppress results",async()=>{
  const denied=deps();denied.loadPublishedFundamental=async()=>{throw Object.assign(Error("denied"),{status:403})};
  await assert.rejects(runCoachPortfolioOpportunity(request,denied));
  await assert.rejects(runCoachPortfolioOpportunity({...request,accessToken:"other"},deps()),/REAL_STEP_UP_REQUIRED/);
  await assert.rejects(runCoachPortfolioOpportunity({...request,isCurrent:()=>false},deps()),/REQUEST_CANCELLED/);
  const changed=deps();let i=0;changed.loadCanonicalRealWealthMetrics=async()=>++i===1?wealth:{...wealth,availableCash:9999,netWorth:89999};
  await assert.rejects(runCoachPortfolioOpportunity(request,changed),/changed/);
});
