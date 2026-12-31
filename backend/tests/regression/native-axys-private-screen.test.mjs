import test from "node:test";
import assert from "node:assert/strict";
import {createNativeAxysPrivateScreen,privateAxysScreeningAllowed,PRIVATE_AXYS_METHOD,PRIVATE_AXYS_BASIS} from "../../../mobile/src/features/coach/nativeAxysPrivateScreen.js";
import {evaluateBrokerResearchScreen,buildSecurityDecision} from "../../../mobile/src/features/coach/coachSecurityDecisionService.js";
import {evaluateOpportunityEvidence,buildPortfolioOpportunityBasket,opportunityQuoteCandidates,parsePortfolioOpportunityQuestion} from "../../../mobile/src/features/coach/coachPortfolioOpportunityService.js";
import {RISK_PROFILES} from "../../../mobile/src/features/risk/riskProfiles.js";
import {findCurrentNseSecurity} from "../../../mobile/src/utils/nseSecurityMaster.js";

const now=Date.parse("2026-12-31T12:00:00Z"), marketDate="2026-12-30";
const quoteTime="2026-12-30T12:15:18Z", sha="7f3a0d3d9a70701eb9d97d594fb08fde37d00adaadf925719417b974dd7a654f";
const row=(symbol,metrics={earningsPerShare:25,bookValuePerShare:80,dividendPerShare:5})=>({
 symbol,scope:"PRIVATE_POC",source:"AIB-AXYS",sourceNoteDate:"2026-12-29",sourceSha256:sha,
 earningsBasis:"TRAILING_REPORTED",metricsAsOf:null,financialPeriodEnd:null,financialPeriodVerified:false,
 approvedFiling:false,ratingEligible:false,valuationEligible:false,reportPrice:1,metrics
});
const native=(symbol,metrics)=>createNativeAxysPrivateScreen(row(symbol,metrics),{enabled:true,symbol});
const rate=(screening,price=100,security={symbol:"EQT",sector:"Banking"},overrides={})=>evaluateBrokerResearchScreen({screening,security,price,marketDate,now,...overrides});
const gate={enabled:true,pocEnabled:true,apiUrl:"http://127.0.0.1:4000",webOrigin:"http://127.0.0.1:8081"};
test("opt-in requires both local flags and exact loopback origins",()=>{
 assert(privateAxysScreeningAllowed(gate));
 for(const o of [{enabled:false},{pocEnabled:false},{apiUrl:"https://gatecep.example"},{webOrigin:"https://gatecep.example"},{webOrigin:"http://localhost:8081"},{apiUrl:"http://127.0.0.1:4001"}])assert(!privateAxysScreeningAllowed({...gate,...o}));
});
test("native report uses verified quote, never the report price, and the separate exact dated H22 benchmark",()=>{
 const s=native("EQT",{earningsPerShare:24.00,bookValuePerShare:90.00,dividendPerShare:5.00});
 const r=rate(s,100.5);
 assert.equal(r.rating,"STRONG BUY");assert.equal(r.confidence,null);assert.equal(r.confidenceLevel,"LIMITED");
 assert.equal(r.brokerResearch.method,PRIVATE_AXYS_METHOD);
 assert.equal(r.brokerResearch.pe,100.5/24.00);assert.equal(r.brokerResearch.pb,100.5/90.00);
 assert.equal(r.brokerResearch.earningsYield,100*24.00/100.5);
 assert.deepEqual(r.brokerResearch.benchmark,{ifb:12.45,asOf:"2026-10-22",origin:"H22_DATED_REFERENCE",equityRiskPremium:5.5});
 assert.equal(r.brokerResearch.financialPeriodVerified,false);
 assert.equal(r.brokerResearch.metricsAsOf,null);
});
test("unchanged H22 thresholds, including boundary and missing dividend",()=>{
 for(const [earningsPerShare,rating] of [[17.95,"STRONG BUY"],[12.45,"HOLD"],[12.44,"SELL"]]){
  const r=rate(native("EQT",{earningsPerShare,bookValuePerShare:80,dividendPerShare:null}));
  assert.equal(r.rating,rating);assert.equal(r.brokerResearch.dividendYield,null);
 }
});
test("raw, unadmitted, wrong report, malformed fields, stale/future and ETF evidence never rates",()=>{
 const r=row("EQT"),s=native("EQT");
 assert.equal(rate(r),null);assert.equal(rate({...s}),null);
 assert.equal(createNativeAxysPrivateScreen(r,{enabled:false,symbol:"EQT"}),null);
 for(const mutation of [{sourceSha256:"x"},{sourceNoteDate:"2026-12-28"},{approvedFiling:true},{valuationEligible:true},{financialPeriodEnd:"2026-12-31"},{ratingEligible:true},{symbol:"SCOM"},{metrics:{earningsPerShare:"25",bookValuePerShare:80,dividendPerShare:5}}])
 assert.equal(createNativeAxysPrivateScreen({...r,...mutation},{enabled:true,symbol:"EQT"}),null);
 for(const metrics of [{earningsPerShare:0,bookValuePerShare:80,dividendPerShare:5},{earningsPerShare:25,bookValuePerShare:-1,dividendPerShare:5},{earningsPerShare:0.5,bookValuePerShare:80,dividendPerShare:5}])assert.equal(rate(native("EQT",metrics)),null);
 assert.equal(rate(s,100,{symbol:"EQT",sector:"Banking"},{marketDate:"2026-12-28"}),null);
 assert.equal(rate(s,100,{symbol:"EQT",sector:"Banking"},{now:Date.parse("2027-01-07")}),null);
 assert.equal(rate(s,100,{symbol:"EQT",sector:"Banking"},{now:Date.parse("2026-12-28")}),null);
 assert.equal(rate(s,100,{symbol:"EQT",sector:"ETF"}),null);
 assert.equal(rate(s,0),null);
});
const ownerId="fixture-owner";
const symbols=["EQT","SCOM","KEGN","BRIT","EABL","KQ","CTUM","CGEN"];
const holdings=symbols.map(symbol=>({symbol,sector:findCurrentNseSecurity(symbol).sector,quantity:100,marketValue:10000}));
const wealth={active:true,sourceId:"ALL",safeguards:{practiceIncluded:false},reconciliation:{balanced:true},holdings,holdingsValue:80000,availableCash:10000,netWorth:90000};
const dna={authority:"SERVER_REAL_DNA",ownerId,productScope:"REAL",realDNAStatus:"READY",investorDNA:{userId:ownerId,productScope:"REAL",confirmationSource:"INVESTOR_QUESTIONNAIRE",goal:"WEALTH_GROWTH",riskProfile:"GROWTH",timeHorizon:"5_PLUS_YEARS"}};
const config={productMode:"REAL",profileCode:"GROWTH",limits:{...RISK_PROFILES.GROWTH.limits}};
const quotes={valuationEligible:true,status:"EOD",source:"VERIFIED_NSE_EOD",marketDate,quotes:symbols.map(symbol=>({symbol,price:100,quotedAt:quoteTime}))};
const common={wealth,dna,config,ownerId,quotes,now};
const single={...common,intent:{symbol:"EQT",action:"BUY",shares:null,budget:515},prepared:{valid:false},researchStatus:"PUBLICATION_NOT_FOUND",screening:native("EQT")};
test("single security still requires explicit absent publication, canonical price and REAL risk/cash",()=>{
 assert.equal(buildSecurityDecision(single).marketRating,"STRONG BUY");
 for(const status of ["INVALID_PUBLICATION","UNAVAILABLE","PARTIAL",null])assert.equal(buildSecurityDecision({...single,researchStatus:status}).marketRating,null);
 assert.equal(buildSecurityDecision({...single,prepared:{valid:true}}).marketRating,null);
 assert.equal(buildSecurityDecision({...single,quotes:{...quotes,valuationEligible:false}}).marketRating,null);
 assert.equal(buildSecurityDecision({...single,quotes:{...quotes,marketDate:"2026-12-01"}}).marketRating,null);
 assert.equal(buildSecurityDecision({...single,dna:{...dna,productScope:"PRACTICE"}}).recommendation,"NOT RATED");
 assert.notEqual(buildSecurityDecision({...single,wealth:{...wealth,availableCash:0}}).recommendation,"STRONG BUY");
});
const candidates=opportunityQuoteCandidates(quotes,now);
const evaluated=candidates.map(candidate=>evaluateOpportunityEvidence({candidate,screening:native(candidate.security.symbol),publicationAbsent:true,quotes,now}));
const basket={...common,intent:{budget:null},evaluated,accounts:[],coverage:{eligible:8,reviewed:8,rated:8,partial:false}};
test("native basis remains distinct, requires absent publication and builds a diversified FICTIONAL basket",()=>{
 assert(evaluated.every(r=>r.basis===PRIVATE_AXYS_BASIS&&r.privateScreen===true&&r.confidence===null));
 assert.equal(evaluateOpportunityEvidence({candidate:candidates[0],screening:native(candidates[0].security.symbol),publicationAbsent:false,quotes,now}),null);
 const before=JSON.stringify(basket),result=buildPortfolioOpportunityBasket(basket);
 assert.equal(result.recommendation,"REVIEW BASKET");assert(result.purchases.length>=2);
 assert(new Set(result.purchases.map(r=>r.sector)).size>=2);
 assert(result.estimatedCost<=wealth.availableCash&&result.advisoryOnly);
 assert(result.purchases.every(r=>r.basis===PRIVATE_AXYS_BASIS&&r.confidence===null&&Number.isInteger(r.quantity)));
 assert.match(result.answer,/PRIVATE POC/);assert.match(result.evidence.join(" "),/H22 IFB reference 12.45% dated 2026-10-22/);
 assert.equal(JSON.stringify(basket),before);
});
test("no basket on too little cash, one sector, or PRACTICE; budget phrase handled",()=>{
 assert.equal(buildPortfolioOpportunityBasket({...basket,intent:{budget:20000}}).recommendation,"NOT RATED");
 assert.equal(buildPortfolioOpportunityBasket({...basket,intent:{budget:1}}).recommendation,"NO BASKET");
 assert.equal(buildPortfolioOpportunityBasket({...basket,evaluated:evaluated.slice(0,1)}).recommendation,"NO BASKET");
 assert.equal(buildPortfolioOpportunityBasket({...basket,dna:{...dna,productScope:"PRACTICE"}}).recommendation,"NOT RATED");
 assert.deepEqual(parsePortfolioOpportunityQuestion("Find investment opportunities for KES 20000"),{budget:20000});
});
import {runCoachSecurityDecision} from "../../../mobile/src/features/coach/coachSecurityDecisionOrchestrator.js";
import {runCoachPortfolioOpportunity} from "../../../mobile/src/features/coach/coachPortfolioOpportunityOrchestrator.js";
function authorities(){
 const admission={token:"test-token",ownerId,grant:"test-grant"};
 let revoked=false,reads=0;
 return {admission,get reads(){return reads;},revoke(){revoked=true;},
  requireRealAdvisoryContext:async()=>{if(revoked)throw Error("REAL_STEP_UP_REQUIRED");return admission;},
  loadCanonicalRealWealthMetrics:async()=>wealth,loadServerRealInvestorContext:async()=>dna,
  readRealRiskConfiguration:async()=>config,loadCanonicalNseQuotes:async()=>quotes,
  loadPublishedFundamental:async()=>null,loadBoardScreening:async({symbol})=>{reads++;return native(symbol);},
  loadPrivateAxysResearch:async({symbol})=>row(symbol),loadBrokerAccounts:async()=>[],
  buildResearchReadyFundamentals:()=>{throw Error("Unexpected publication");},buildStockResearchReport:()=>{throw Error("Unexpected publication");}};
}
test("auth-bound native single-security orchestrator labels private screen and protects grant",async t=>{
 t.mock.method(Date,"now",()=>now);
 const deps=authorities(),input={intent:single.intent,accessToken:deps.admission.token};
 const r=await runCoachSecurityDecision(input,deps);
 assert.equal(r.result.marketRating,"STRONG BUY");assert.match(r.result.answer,/PRIVATE POC/);
 assert.match(r.result.evidence.at(-1),/Used only for the private hypothetical screen/);
 deps.loadBoardScreening=async({symbol})=>{deps.revoke();return native(symbol);};
 await assert.rejects(runCoachSecurityDecision(input,deps),/REAL_STEP_UP_REQUIRED/);
});
test("authenticated native opportunity scan completes with independent publication gate and no mutation",async t=>{
 t.mock.method(Date,"now",()=>now);
 const deps=authorities(),input={intent:{budget:10000},accessToken:deps.admission.token};
 const r=await runCoachPortfolioOpportunity(input,deps);
 assert.equal(r.result.recommendation,"REVIEW BASKET");assert.equal(r.result.coverage.rated,8);
 assert.equal(deps.reads,8);
 assert(r.result.purchases.every(x=>x.basis===PRIVATE_AXYS_BASIS));
 deps.loadPublishedFundamental=async()=>{throw Error("publication read failed");};
 const blocked=await runCoachPortfolioOpportunity(input,deps);
 assert.equal(blocked.result.coverage.rated,0);assert.equal(blocked.result.coverage.failed,8);
 assert.equal(deps.reads,8);assert.equal(blocked.result.purchases.length,0);
});
