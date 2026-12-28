import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {normalizeNseMarketBoardScreeningEvidence} from "../../src/modules/fundamental-evidence/nseMarketBoardScreeningEvidence.mjs";
import {normalizeBoardScreeningResponse} from "../../../mobile/src/features/fundamentals/api/marketBoardScreeningContract.js";
import {buildSecurityDecision,evaluateBrokerResearchScreen} from "../../../mobile/src/features/coach/coachSecurityDecisionService.js";
import {runCoachSecurityDecision} from "../../../mobile/src/features/coach/coachSecurityDecisionOrchestrator.js";
import {listRiskProfiles} from "../../../mobile/src/features/risk/riskProfiles.js";
const now=Date.parse("2026-12-26T12:00:00Z");
const fixture=()=>({fetchedAt:"2026-12-26T03:00:00Z",sources:{
  bookValue:"AXYS Weekly Equities Note (27 Sep 2026)",fundamentals:"AXYS Weekly Equities Note (27 Sep 2026): trailing EPS and dividends per share, divided by the live price"},
  stocks:[{symbol:"SCOM",fundSrc:"axys",metricsAsOf:null,priceDate:"2026-12-25",stale:false,isEtf:false,eps:20,dps:5,bookValuePerShare:50,pe:99,pb:49,dy:39,price:1}]});
function screen(f=fixture(),symbol="SCOM",clock=now){
 const b=normalizeNseMarketBoardScreeningEvidence(f,{now:clock});
 return normalizeBoardScreeningResponse({ok:true,status:b.status,symbol,snapshotFetchedAt:b.snapshotFetchedAt,screening:b.rows.find(r=>r.symbol===symbol),safeguards:b.safeguards},symbol);
}
const evaluate=(s=screen(),price=100,clock=now)=>evaluateBrokerResearchScreen({screening:s,security:{symbol:"SCOM",sector:"Telecom"},price,marketDate:"2026-12-25",now:clock});
function inputs(){
 const wealth={active:true,sourceId:"ALL",safeguards:{practiceIncluded:false},reconciliation:{balanced:true},holdingsValue:10000,availableCash:1000,netWorth:11000,
   holdings:[{symbol:"SCOM",quantity:10,marketValue:1000},{symbol:"KCB",quantity:20,marketValue:2000},{symbol:"BAT",quantity:20,marketValue:2000},{symbol:"KPLC",quantity:20,marketValue:2000},{symbol:"CIC",quantity:10,marketValue:1000},{symbol:"NMG",quantity:20,marketValue:2000}]};
 wealth.holdings.forEach((h,i)=>h.sector=["Telecom","Banking","Manufacturing & Allied","Energy","Insurance","Commercial & Services"][i]);
 return {intent:{symbol:"SCOM",action:"BUY",shares:null,budget:515},prepared:{valid:false,reason:"PUBLICATION_NOT_FOUND"},researchStatus:"PUBLICATION_NOT_FOUND",report:null,
   quotes:{valuationEligible:true,status:"EOD",source:"VERIFIED",marketDate:"2026-12-25",quotes:[{symbol:"SCOM",price:100,quotedAt:"2026-12-25T12:00:00Z"}]},wealth,ownerId:"owner-fixture",now,
   dna:{authority:"SERVER_REAL_DNA",ownerId:"owner-fixture",productScope:"REAL",realDNAStatus:"READY",investorDNA:{riskProfile:"BALANCED"}},
   config:{productMode:"REAL",profileCode:"BALANCED",limits:{...listRiskProfiles().find(p=>p.code==="BALANCED").limits}},screening:screen()};
}
test("existing AXYS note, separate dated board reference, no invented filing or input period",()=>{
 const b=normalizeNseMarketBoardScreeningEvidence(fixture(),{now}),s=screen();
 assert.equal(b.safeguards.ratingEligible,false);assert.equal(b.safeguards.approvedFiling,false);
 assert.equal(s.source,"AIB-AXYS");assert.equal(s.sourceNoteDate,"2026-09-27");assert.equal(s.metricsAsOf,null);
 assert.deepEqual(s.brokerResearch.benchmark,{ifb:12.45,asOf:"2026-10-22",origin:"BOARD_DATED_REFERENCE",equityRiskPremium:5.5});
});
test("snapshot benchmark overrides dated reference, explicit invalid and future values fail closed",()=>{
 const f=fixture();f.riskFree={ifb:16,asOf:"25 Dec 2026"};assert.equal(evaluate(screen(f)).rating,"HOLD");
 for(const invalid of [null,{ifb:0,asOf:"2026-12-25"},{ifb:"12",asOf:"2026-12-25"},{ifb:12,asOf:"2026-12-27"},{ifb:12,asOf:"2026-02-30"},{ifb:12,asOf:"2026-01-01"}]){
  f.riskFree=invalid;assert.equal(evaluate(screen(f)),null);
 }
});
test("canonical price recomputes ratios, not board price or ratios; limited not fabricated numeric confidence",()=>{
 const r=evaluate();assert.equal(r.rating,"STRONG BUY");assert.equal(r.confidence,null);assert.equal(r.confidenceLevel,"LIMITED");
 assert.equal(r.brokerResearch.pe,5);assert.equal(r.brokerResearch.pb,2);assert.equal(r.brokerResearch.dividendYield,5);assert.equal(r.brokerResearch.earningsYield,20);
 assert.equal(r.brokerResearch.financialPeriodVerified,false);
 assert.equal(evaluate(screen(),150).rating,"HOLD");assert.equal(evaluate(screen(),200).rating,"SELL");
});
test("vendor or missing note no rating; valid alias and duplicate exclusion",()=>{
 const f=fixture();f.stocks[0].fundSrc="vendor";assert.equal(evaluate(screen(f)),null);
 const g=fixture();delete g.sources;assert.equal(evaluate(screen(g)),null);
 const h=fixture();h.stocks[0].symbol="EQTY";const s=screen(h,"EQT");
 assert.equal(s.symbol,"EQT");h.stocks.push({...h.stocks[0],symbol:"EQT"});assert.equal(screen(h,"EQT"),null);
});
test("missing DPS stays missing, zero remains zero; missing/nonpositive EPS or BVPS never rated",()=>{
 const f=fixture();f.stocks[0].dps=null;assert.equal(evaluate(screen(f)).brokerResearch.dividendYield,null);
 f.stocks[0].dps=0;assert.equal(evaluate(screen(f)).brokerResearch.dividendYield,0);
 for(const key of ["eps","bookValuePerShare"])for(const val of [null,0,-1,"20"]){
  const g=fixture();g.stocks[0][key]=val;assert.equal(evaluate(screen(g)),null);
 }
});
test("unknown input date can be disclosed, explicit invalid/future/old input date and stale benchmark blocked",()=>{
 for(const date of ["invalid","2027-01-01","2024-01-01","2026-12-26"]){const f=fixture();f.stocks[0].metricsAsOf=date;assert.equal(evaluate(screen(f)),null);}
 const f=fixture();f.stocks[0].metricsAsOf="2025-12-31";assert.equal(evaluate(screen(f)).confidenceLevel,"LIMITED");
 const s=screen();s.brokerResearch.benchmark.asOf="2026-01-01";assert.equal(evaluate(s),null);
});
test("strong broker screen uses whole shares, 3% allowance, invested-only before and after",()=>{
 const f=inputs(),before=JSON.stringify(f),r=buildSecurityDecision(f);
 assert.equal(r.recommendation,"STRONG BUY");assert.equal(r.marketRating,"STRONG BUY");assert.equal(r.researchConfidenceLevel,"LIMITED");assert.equal(r.confidence,null);
 assert.equal(r.context.quantity,5);assert.equal(r.context.modeledCost,515);assert.equal(r.context.current.security,10);
 assert.ok(Math.abs(r.context.after.security-1500/10500*100)<1e-8);assert.match(r.evidence.join(" "),/AIB-AXYS.*2026-09-27.*unverified/);
 assert.doesNotMatch(r.evidence.join(" "),/Published filing period/);
 assert.equal(JSON.stringify(f),before);
});
test("concentration, insufficient cash, no size and PRACTICE cannot be overridden by market screen",()=>{
 let f=inputs();f.config.limits.maximumSingleHoldingPercentage=12;assert.equal(buildSecurityDecision(f).recommendation,"HOLD");
 f=inputs();f.wealth.availableCash=100;assert.equal(buildSecurityDecision(f).recommendation,"HOLD");
 f=inputs();f.intent.budget=null;assert.equal(buildSecurityDecision(f).recommendation,"NOT RATED");
 f=inputs();f.dna.productScope="PRACTICE";assert.equal(buildSecurityDecision(f).recommendation,"NOT RATED");
 f=inputs();f.wealth.safeguards.practiceIncluded=true;assert.equal(buildSecurityDecision(f).recommendation,"NOT RATED");
});
test("hold owned positive security, no unsupported strong sell or missing quote substitution",()=>{
 let f=inputs();f.intent={symbol:"SCOM",action:"HOLD",shares:null,budget:null};assert.equal(buildSecurityDecision(f).recommendation,"HOLD");
 f=inputs();f.screening.metrics.earningsPerShare=3;assert.equal(buildSecurityDecision(f).marketRating,"SELL");assert.equal(buildSecurityDecision(f).recommendation,"HOLD");
 for(const mutate of [x=>x.quotes.valuationEligible=false,x=>x.quotes.source="synthetic",x=>x.quotes.quotes.push({...x.quotes.quotes[0]}),x=>x.quotes.marketDate="2026-12-01"]){
  f=inputs();mutate(f);assert.equal(buildSecurityDecision(f).marketRating,null);
 }
});
test("invalid existing publication never bypassed by broker screen",()=>{
 for(const status of ["INVALID_PUBLICATION","PARTIAL","UNAVAILABLE",null]){
  const f=inputs();f.researchStatus=status;assert.equal(buildSecurityDecision(f).marketRating,null);
 }
 const f=inputs();f.prepared.valid=true;assert.equal(buildSecurityDecision(f).marketRating,null);
});
test("authorized orchestrator joins broker research only after publication absent, revoked grants block delivery",async()=>{
 const f=inputs(),clock=Date.now(),today=new Date(clock).toISOString().slice(0,10),ts=new Date(clock).toISOString();
 const snapshot=fixture();snapshot.fetchedAt=ts;snapshot.sources={bookValue:"AXYS Weekly Equities Note (1 Jan 2020)",fundamentals:"AXYS Weekly Equities Note (1 Jan 2020): test"};
 // Use dynamically dated synthetic notes and reference, because operator runs this test later.
 const date=new Date(clock),months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
 const label="AXYS Weekly Equities Note ("+date.getUTCDate()+" "+months[date.getUTCMonth()]+" "+date.getUTCFullYear()+")";
 snapshot.sources={bookValue:label,fundamentals:label+": test"};snapshot.riskFree={ifb:12.45,asOf:today};
 const admission={token:"fixture",grant:"grant-fixture",ownerId:f.ownerId};let revoked=false,reads=0;
 const deps={requireRealAdvisoryContext:async()=>{if(revoked)throw Error("REAL_STEP_UP_REQUIRED");return admission;},
  loadCanonicalRealWealthMetrics:async()=>f.wealth,loadServerRealInvestorContext:async()=>f.dna,readRealRiskConfiguration:async()=>f.config,
  loadCanonicalNseQuotes:async()=>({...f.quotes,marketDate:today,quotes:[{symbol:"SCOM",price:100,quotedAt:ts}]}),
  loadPublishedFundamental:async()=>null,buildResearchReadyFundamentals:()=>{throw Error("unexpected");},buildStockResearchReport:()=>{throw Error("unexpected");},
  loadBoardScreening:async({accessToken,symbol})=>{reads++;assert.equal(accessToken,admission.token);return screen(snapshot,symbol,clock);}};
 const r=await runCoachSecurityDecision({intent:f.intent,accessToken:admission.token},deps);
 assert.equal(reads,1);assert.equal(r.result.recommendation,"STRONG BUY");assert.match(r.result.answer,/limited confidence; not an approved filing/);
 deps.loadBoardScreening=async()=>{revoked=true;return screen(snapshot,"SCOM",clock);};
 await assert.rejects(runCoachSecurityDecision({intent:f.intent,accessToken:admission.token},deps),/REAL_STEP_UP_REQUIRED/);
});
test("UI labels qualitative research separately, same authorized analysis links and API no-store preserved",()=>{
 const root=new URL("../../../",import.meta.url);
 const ui=readFileSync(new URL("mobile/src/components/coach/FloatingCoachG.js",root),"utf8"),api=readFileSync(new URL("mobile/src/features/fundamentals/api/marketBoardScreeningApi.js",root),"utf8");
 assert.match(ui,/Limited research confidence/);assert.match(ui,/Market screen: /);assert.match(ui,/openSecurityDecisionAnalysis/);
 assert.match(api,/cache:"no-store"/);assert.match(api,/Authorization:/);assert.match(api,/normalizeBoardScreeningResponse\(await response.json\(\),symbol\)/);
});

test("concise decision preserves full scenario detail and existing rating and confidence",()=>{
 let f=inputs(),r=buildSecurityDecision(f);
 assert.equal(r.recommendation,"STRONG BUY");assert.equal(r.researchConfidenceLevel,"LIMITED");
 assert.equal(r.confidence,null);assert.match(r.decisionSummary,/within the checked concentration limits/);
 assert.match(r.answer,/5 whole shares/);assert.match(r.answer,/3% assumed charge/);
 assert.ok(r.answer.includes(r.decisionSummary));assert.ok(r.answer.length>r.decisionSummary.length);
 f=inputs();f.config.limits.maximumSingleHoldingPercentage=12;r=buildSecurityDecision(f);
 assert.equal(r.recommendation,"HOLD");assert.match(r.decisionSummary,/exceeds a risk limit/);
 f.intent={symbol:"SCOM",action:"HOLD",shares:null,budget:null};f.config.limits.maximumSingleHoldingPercentage=5;r=buildSecurityDecision(f);
 assert.equal(r.recommendation,"REDUCE");assert.match(r.decisionSummary,/concentration exceeds/);assert.match(r.answer,/SCOM is/);
 f=inputs();f.screening=null;r=buildSecurityDecision(f);assert.equal(r.recommendation,"NOT RATED");assert.match(r.decisionSummary,/No buy\/sell recommendation/);
 const ui=readFileSync(new URL("../../../mobile/src/components/coach/FloatingCoachG.js",import.meta.url),"utf8");
 assert.match(ui,/View decision details/);assert.match(ui,/expandedAnswer===answer/);
 assert.match(ui,/answer.answer/);assert.match(ui,/answer.evidence/);
 assert.match(ui,/Not an approved filing/);assert.match(ui,/Portfolio risk/);
});
