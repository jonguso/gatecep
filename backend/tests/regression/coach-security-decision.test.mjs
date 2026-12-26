import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parseSecurityDecisionQuestion, buildSecurityDecision, evaluatePublishedMarketRating} from "../../../mobile/src/features/coach/coachSecurityDecisionService.js";
import {runCoachSecurityDecision} from "../../../mobile/src/features/coach/coachSecurityDecisionOrchestrator.js";
import {listRiskProfiles} from "../../../mobile/src/features/risk/riskProfiles.js";
const intent={symbol:"SCOM",action:"BUY",shares:10,budget:null};
function fixture(){
 const wealth={active:true,sourceId:"ALL",safeguards:{practiceIncluded:false},reconciliation:{balanced:true},holdingsValue:10000,availableCash:1000,
   holdings:[{symbol:"SCOM",quantity:10,marketValue:1000},{symbol:"KCB",quantity:20,marketValue:2000},{symbol:"BAT",quantity:20,marketValue:2000},{symbol:"KPLC",quantity:20,marketValue:2000},{symbol:"CIC",quantity:10,marketValue:1000},{symbol:"NMG",quantity:20,marketValue:2000}]};
 wealth.holdings.forEach((h,i)=>h.sector=["Telecom","Banking","Manufacturing & Allied","Energy","Insurance","Commercial & Services"][i]);
 const prepared={valid:true,security:{symbol:"SCOM",name:"Fixture",sector:"Telecom"},quote:{price:100,quotedAt:"2026-12-22T12:00:00Z"},publication:{periodEnd:"2026-06-30"}};
 // Synthetic contract only, not actual SCOM research or investor data.
 const report={status:"AVAILABLE",advisoryOnly:true,safeguards:{missingDataInvented:false},symbol:"SCOM",sector:"Telecom",currency:"KES",
  scorecard:{thesisScore:90,convictionPercentage:85,researchQuality:90,valuationConfidence:85},coverage:{percentage:90},
  thesis:{classification:{code:"VERY_ATTRACTIVE"},narrative:"Synthetic research fixture."},warnings:[],
  priceLevels:{currentPrice:100,strongBuyBelow:105,buyUnder:115,fairValue:130,sellOver:150}};
 const dna={authority:"SERVER_REAL_DNA",ownerId:"owner-fixture",productScope:"REAL",realDNAStatus:"READY",investorDNA:{riskProfile:"BALANCED"}};
 const config={productMode:"REAL",profileCode:"BALANCED",limits:listRiskProfiles().find(p=>p.code==="BALANCED").limits};
 return {intent:{...intent,shares:5},wealth,dna,config,prepared,report,quotes:{status:"EOD",source:"VERIFIED",marketDate:"2026-12-22"},ownerId:"owner-fixture"};
}
test("single ticker grammar, canonical alias, explicit quantities and costs; generic conversation stays unchanged",()=>{
 assert.deepEqual(parseSecurityDecisionQuestion("Should I buy SCOM?"),{symbol:"SCOM",action:"BUY",shares:null,budget:null});
 assert.equal(parseSecurityDecisionQuestion("Buy EQTY for KES 2,000")?.symbol,"EQT");
 assert.equal(parseSecurityDecisionQuestion("What if I buy 5 shares of SCOM?")?.shares,5);
 assert.equal(parseSecurityDecisionQuestion("Sell SCOM 4 shares")?.shares,4);
 for(const q of ["What is my cash balance?","Discuss my goal recovery","Should I buy SCOM or KCB?","Buy 5 shares of SCOM for KES 200","Buy unknown","Hold SCOM 2 shares"])assert.equal(parseSecurityDecisionQuestion(q),null,q);
});
test("qualified market rating plus personalized concentration forecast and no mutation",()=>{
 const f=fixture(),before=JSON.stringify(f),r=buildSecurityDecision(f);
 assert.equal(r.marketRating,"STRONG BUY");assert.equal(r.recommendation,"STRONG BUY");assert.equal(r.researchConfidence,85);
 assert.equal(r.context.current.security,10);assert.ok(Math.abs(r.context.after.security-1500/10500*100)<1e-8);
 assert.equal(r.context.current.sector,10);assert.equal(r.context.quantity,5);assert.match(r.answer,/KES 515.00/);assert.match(r.answer,/assumed charge/);
 assert.equal(JSON.stringify(f),before);
});
test("cash excluded from exposure, aggregate estimate never spends beyond modeled budget",()=>{
 const f=fixture();f.intent={...intent,shares:null,budget:515};const r=buildSecurityDecision(f);
 assert.equal(r.context.quantity,5);assert.equal(r.context.current.security,10);
 f.intent.budget=514.99;assert.equal(buildSecurityDecision(f).context.quantity,4);
 f.intent.budget=100;assert.equal(buildSecurityDecision(f).recommendation,"NOT RATED");
 f.intent={...intent,shares:10};assert.equal(buildSecurityDecision(f).recommendation,"HOLD");
});
test("unfunded and concentration-blocked purchase not rescued by strong market score",()=>{
 const f=fixture();f.config.limits.maximumSingleHoldingPercentage=12;const r=buildSecurityDecision(f);
 assert.equal(r.marketRating,"STRONG BUY");assert.equal(r.recommendation,"HOLD");assert.match(r.answer,/concentration exceeds/);
});
test("no explicit size is one-share illustration, not personalized buy instruction",()=>{
 const f=fixture();f.intent={...intent,shares:null,budget:null};const r=buildSecurityDecision(f);
 assert.equal(r.recommendation,"NOT RATED");assert.equal(r.marketRating,"STRONG BUY");assert.equal(r.context.illustrative,true);
});
test("missing or partial published evidence never turns into HOLD or zero confidence",()=>{
 for(const change of [f=>f.prepared.valid=false,f=>f.report.status="PARTIAL",f=>f.report.scorecard.researchQuality=null,f=>f.report.warnings=[{severity:"HIGH"}],f=>f.report.priceLevels.currentPrice=99]){
  const f=fixture();change(f);const r=buildSecurityDecision(f);assert.equal(r.recommendation,"NOT RATED");assert.equal(r.marketRating,null);assert.equal(r.confidence,null);
 }
});
test("wrong product, owner, missing DNA, incomplete holdings and valuation disagreement fail closed",()=>{
 for(const change of [f=>f.dna.ownerId="somebody-else",f=>f.dna.productScope="PRACTICE",f=>f.dna.realDNAStatus="MISSING",f=>f.wealth.safeguards.practiceIncluded=true,f=>f.wealth.holdings[0].marketValue=999,f=>f.config.productMode="PRACTICE",f=>f.wealth.holdings[0].symbol="UNKNOWN"]){
  const f=fixture();change(f);const r=buildSecurityDecision(f);assert.equal(r.recommendation,"NOT RATED");assert.equal(r.confidence,null);
 }
});
test("same symbol across brokers consolidates; sell requires owned quantity and reconciled price",()=>{
 const f=fixture();f.wealth.holdings.splice(0,1,{symbol:"SCOM",quantity:4,marketValue:400},{symbol:"SCOM",quantity:6,marketValue:600});
 assert.equal(buildSecurityDecision(f).context.current.security,10);
 f.intent={symbol:"SCOM",action:"SELL",shares:11,budget:null};assert.equal(buildSecurityDecision(f).recommendation,"NOT RATED");
 f.report.thesis.classification.code="UNATTRACTIVE";f.report.priceLevels={currentPrice:100,buyUnder:65,fairValue:80,sellOver:90};
 f.intent.shares=2;
 // Top-three exposure increases, blocking a simplistic recommendation to sell.
 const r=buildSecurityDecision(f);assert.equal(r.marketRating,"SELL");assert.equal(r.recommendation,"NOT RATED");assert.ok(r.context.after.security<10);
});
test("share price above justified sell limit is not automatically strong sell; contradictory research is not hold",()=>{
 const f=fixture();f.report.thesis.classification.code="UNATTRACTIVE";f.report.priceLevels={currentPrice:100,buyUnder:65,fairValue:80,sellOver:90};
 assert.equal(evaluatePublishedMarketRating(f).rating,"SELL");
 f.report.thesis.classification.code="VERY_ATTRACTIVE";assert.equal(evaluatePublishedMarketRating(f),null);
});
test("existing recovery recommendation transport preserved; direct security asks use gated runtime and analysis links",()=>{
 const root=new URL("../../../",import.meta.url);
 const ui=readFileSync(new URL("mobile/src/components/coach/FloatingCoachG.js",root),"utf8");
 const runtime=readFileSync(new URL("mobile/src/features/coach/coachSecurityDecisionRuntime.js",root),"utf8");
 assert.match(ui,/buildDecisionRecommendationRequest\(session\)/);assert.match(ui,/finishReviewedRecoveryDiscussion/);assert.match(ui,/askFloatingCoachG\(\{ accessToken, question: finalQuestion, screenContext \}\)/);
 assert.match(ui,/loadCoachSecurityDecision\(\{intent,accessToken\}\)/);assert.match(ui,/openSecurityDecisionAnalysis/);
 assert.match(runtime,/loadPublishedFundamental/);const orchestration=readFileSync(new URL("mobile/src/features/coach/coachSecurityDecisionOrchestrator.js",root),"utf8");
 assert.match(orchestration,/preparePublishedRecoveryResearch/);assert.match(orchestration,/requireRealAdvisoryContext\(admission\)/);assert.match(orchestration,/recoveryPortfolioIdentity\(current\)/);
 assert.doesNotMatch(runtime,/saveBroker|executeTrade|AsyncStorage|fetch\(/);
});

test("orchestrator never reads anything on unauthorized access",async()=>{
 let reads=0;
 await assert.rejects(runCoachSecurityDecision({intent,accessToken:"fixture"},{requireRealAdvisoryContext:async()=>{throw Error("REAL_STEP_UP_REQUIRED");},loadCanonicalRealWealthMetrics:()=>++reads}),/REAL_STEP_UP_REQUIRED/);
 assert.equal(reads,0);
});
test("missing published filing is an explicit unrated result; changed portfolio or revoked grant blocks delivery",async()=>{
 const f=fixture(),today=new Date().toISOString().slice(0,10),now=new Date().toISOString();
 const admission={token:"fixture",grant:"grant-fixture",ownerId:f.ownerId}; let calls=0,revoked=false,changed=false;
 const deps={
  requireRealAdvisoryContext:async expected=>{if(revoked||expected&&expected!==admission)throw Error("REAL_STEP_UP_REQUIRED");return admission;},
  loadCanonicalRealWealthMetrics:async()=>{calls++;return changed&&calls===2?{...f.wealth,netWorth:12001}: {...f.wealth,netWorth:11000};},
  loadServerRealInvestorContext:async()=>f.dna,readRealRiskConfiguration:async()=>f.config,
  loadCanonicalNseQuotes:async()=>({valuationEligible:true,status:"EOD",source:"VERIFIED",marketDate:today,quotes:[{symbol:"SCOM",price:100,quotedAt:now}]}),
  loadPublishedFundamental:async request=>{assert.equal(request.symbol,"SCOM");assert.equal(request.accessToken,admission.token);return null;},
  buildResearchReadyFundamentals:()=>{throw Error("unexpected normalize");},buildStockResearchReport:()=>{throw Error("unexpected research");}
 };
 const result=await runCoachSecurityDecision({intent:f.intent,accessToken:admission.token},deps);
 assert.equal(result.result.recommendation,"NOT RATED");assert.equal(result.result.confidence,null);
 calls=0;changed=true;
 await assert.rejects(runCoachSecurityDecision({intent:f.intent,accessToken:admission.token},deps),/evidence changed/);
 changed=false;calls=0;deps.loadPublishedFundamental=async()=>{revoked=true;return null;};
 await assert.rejects(runCoachSecurityDecision({intent:f.intent,accessToken:admission.token},deps),/REAL_STEP_UP_REQUIRED/);
});
test("authorized runtime joins the exact publication gate to a size-specific rating",async()=>{
 const f=fixture(),today=new Date().toISOString().slice(0,10),ts=new Date().toISOString();
 const period=new Date(Date.now()-90*86400000).toISOString().slice(0,10);
 const promoted=new Date(Date.now()-30*86400000).toISOString();
 const admission={token:"fixture",grant:"fixture-grant",ownerId:f.ownerId};
 const deps={
  requireRealAdvisoryContext:async expected=>{if(expected)assert.equal(expected,admission);return admission;},
  loadCanonicalRealWealthMetrics:async()=>({...f.wealth,netWorth:11000}),
  loadServerRealInvestorContext:async()=>f.dna,readRealRiskConfiguration:async()=>f.config,
  loadCanonicalNseQuotes:async()=>({valuationEligible:true,status:"EOD",source:"EXCHANGE_PROVIDER",marketDate:today,quotes:[{symbol:"SCOM",price:100,quotedAt:ts}]}),
  loadPublishedFundamental:async({symbol})=>({symbol,currency:"KES",exchange:"NSE",sector:"Telecom",status:"AVAILABLE",currentPrice:999,latestPeriod:{periodEnd:period},
    sources:[{name:"Approved filing fixture",type:"COMPANY_FILING",verified:true,authoritative:true}],publication:{approvedFilingId:"fixture-id",revisionNumber:1,promotedAt:promoted}}),
  buildResearchReadyFundamentals:({company})=>({...company,status:"AVAILABLE",validation:{valid:true},dataQualityScore:85,earningsPerShare:3,bookValuePerShare:40}),
  buildStockResearchReport:({security,securities})=>{assert.equal(security.currentPrice,100);assert.equal(securities.length,1);return f.report;}
 };
 const r=await runCoachSecurityDecision({intent:f.intent,accessToken:admission.token},deps);
 assert.equal(r.result.recommendation,"STRONG BUY");assert.equal(r.result.context.quantity,5);assert.equal(r.result.researchConfidence,85);
});
