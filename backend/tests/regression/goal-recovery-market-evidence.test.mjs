import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {planRecoveryMarketScreen,preparePublishedRecoveryResearch,buildPublishedRecoveryCandidate,screenRecoveryMarket,mergeRecoveryMarketEvidence,recoveryPortfolioIdentity} from "../../../mobile/src/features/wealth-journey/goalRecoveryMarketEvidenceService.js";
import {buildRecoveryAllocationCandidates,buildGoalPreservingDiversifiedRecoveryAllocation} from "../../../mobile/src/features/wealth-journey/goalRecoveryDiversifiedAllocationService.js";
import {buildResearchReadyFundamentals} from "../../../mobile/src/features/fundamentals/fundamentalDataEngine.js";
const now=Date.parse("2026-12-25T18:00:00Z");
const q=(symbol,price=20)=>({symbol,price,quotedAt:"2026-12-24T12:00:00Z"});
const quotes={source:"EXCHANGE_PROVIDER_TEST_FIXTURE",status:"STALE",valuationEligible:true,marketDate:"2026-12-24",quotes:[q("EQTY"),q("KCB"),q("ABSA"),q("EABL"),q("SMWF"),q("UNKNOWN")]};
const wealth={active:true,netWorth:30000,holdingsValue:30000,safeguards:{practiceIncluded:false},holdings:[
 {symbol:"EQT",sector:"Banking",quantity:100,marketValue:5000,marketPrice:50},
 {symbol:"SCOM",sector:"Telecom",quantity:100,marketValue:5000,marketPrice:50},
 {symbol:"SMWF",sector:"ETF",quantity:100,marketValue:20000,marketPrice:200}]};
const candidate=planRecoveryMarketScreen({wealth,quotes,now}).candidates.find(x=>x.security.symbol==="KCB");
const filing=symbol=>({symbol,currency:"KES",exchange:"NSE",status:"AVAILABLE",sector:symbol==="EABL"?"Manufacturing & Allied":"Banking",currentPrice:999,
 latestPeriod:{periodEnd:"2025-12-31"},periods:[{periodEnd:"2025-12-31"}],
 sources:[{name:"Approved filing fixture",type:"COMPANY_FILING",verified:true,authoritative:true}],
 publication:{approvedFilingId:"test-publication",revisionNumber:1,promotedAt:"2026-03-31T00:00:00Z"}});
// Fixture isolates the joining and gating logic. Live data/model output is never invented.
const normalize=({company})=>({...company,status:"AVAILABLE",validation:{valid:true},dataQualityScore:85,earningsPerShare:3,bookValuePerShare:40,latestPeriod:{periodEnd:"2025-12-31"}});
const report=({security:s})=>({symbol:s.symbol,sector:s.sector,currency:"KES",status:"AVAILABLE",advisoryOnly:true,safeguards:{missingDataInvented:false},
 scorecard:{thesisScore:77,convictionPercentage:82,researchQuality:81,valuationConfidence:83},coverage:{percentage:85},
 thesis:{classification:{code:"ATTRACTIVE"},narrative:"Illustrative test report only."},priceLevels:{currentPrice:s.currentPrice,buyUnder:22,fairValue:25},warnings:[]});
const prep=(p=filing("KCB"),extra={})=>preparePublishedRecoveryResearch({candidate,published:p,quotes,now,normalizeFundamentals:normalize,...extra});
test("market universe joins current listed identity with verified prices and excludes held aliases and unsupported instruments",()=>{
 const plan=planRecoveryMarketScreen({wealth,quotes,now});
 assert.deepEqual(plan.candidates.map(x=>x.security.symbol),["ABSA","EABL","KCB"]);
 assert.equal(planRecoveryMarketScreen({wealth,quotes:{...quotes,quotes:[q("GLD")]},now}).excludedInstrumentCount,1);
 assert.deepEqual(planRecoveryMarketScreen({wealth,quotes,now,sector:"Banking"}).candidates.map(x=>x.security.symbol),["ABSA","KCB"]);
 const duplicate=planRecoveryMarketScreen({wealth,quotes:{...quotes,quotes:[q("KCB"),q("KCB")]},now});assert.equal(duplicate.candidates.length,0);
 assert.equal(planRecoveryMarketScreen({wealth,quotes:{...quotes,source:"DEMO"},now}).status,"UNAVAILABLE");
 assert.equal(planRecoveryMarketScreen({wealth,quotes:{...quotes,marketDate:"2026-11-01"},now}).status,"UNAVAILABLE");
});
test("approved filing metadata, verified source, period, currency and symbol are mandatory",()=>{
 const p=filing("KCB");
 for (const invalid of [{...p,publication:null},{...p,publication:{...p.publication,revisionNumber:0}},{...p,sources:[{...p.sources[0],verified:false}]},
 {...p,currency:"USD"},{...p,symbol:"ABSA"},{...p,periods:[{periodEnd:"2020-01-01"}],latestPeriod:null},{...p,sector:"Telecom"}]){
  assert.equal(prep(invalid).valid,false);
 }
 const prepared=prep();assert.equal(prepared.valid,true);assert.equal(prepared.security.currentPrice,20);assert.equal(prepared.security.quantity,0);assert.equal(prepared.publication.periodEnd,"2025-12-31");
});
test("new equity recommendation requires actual model evidence, not a market quote or favorable headline alone",()=>{
 const p=prep(),r=report({security:p.security});
 const row=buildPublishedRecoveryCandidate({prepared:p,report:r,quotes});
 assert.equal(row.symbol,"KCB");assert.equal(row.evidenceScope,"PUBLISHED_NSE_RESEARCH");assert.equal(row.quantityHeld,0);assert.equal(row.action,"BUY");
 for(const invalid of [{...r,status:"PARTIAL"},{...r,thesis:{...r.thesis,classification:{code:"UNATTRACTIVE"}}},{...r,warnings:[{severity:"HIGH"}]},
 {...r,priceLevels:{...r.priceLevels,buyUnder:19}},{...r,priceLevels:{...r.priceLevels,currentPrice:99}},
 {...r,scorecard:{...r.scorecard,valuationConfidence:20}},{...r,coverage:{percentage:60}},{...r,safeguards:{missingDataInvented:true}}]){
  assert.equal(buildPublishedRecoveryCandidate({prepared:p,report:invalid,quotes}),null);
 }
});
test("missing, partial and failed market reads are distinguished and do not erase verified holding evidence",async()=>{
 const scan=await screenRecoveryMarket({wealth,quotes,now,assertCurrent:async()=>{},normalizeFundamentals:normalize,buildReport:report,readPublished:async symbol=>{
  if(symbol==="ABSA")return null;if(symbol==="EABL")throw Error("network");return filing(symbol);
 }});
 assert.equal(scan.status,"PARTIAL");assert.equal(scan.missingCount,1);assert.equal(scan.failedCount,1);assert.equal(scan.rows.length,1);
 const base={status:"AVAILABLE",rows:[{symbol:"EQT",action:"HOLD",evidenceScope:"VERIFIED_REAL_HOLDING"}]};
 const merged=mergeRecoveryMarketEvidence(base,scan);assert.equal(merged.rows.length,2);assert.equal(merged.marketScreen.eligibleNewCount,1);
 assert.deepEqual(merged.buyCandidates.map(x=>x.symbol),["KCB"]);
});
test("expired REAL admission and unauthorized publication abort screening instead of returning late results",async()=>{
 let live=true,reads=0;
 await assert.rejects(screenRecoveryMarket({wealth,quotes,now,assertCurrent:async()=>{if(!live)throw Error("Expired");},normalizeFundamentals:normalize,buildReport:report,readPublished:async symbol=>{reads++;live=false;return filing(symbol);}}),/Expired/);
 assert.ok(reads<=4);
 await assert.rejects(screenRecoveryMarket({wealth,quotes,now,assertCurrent:async()=>{},normalizeFundamentals:normalize,buildReport:report,readPublished:async()=>{throw Object.assign(Error("not allowed"),{status:403});}}),/authorization failed/);
});
test("portfolio fingerprint ties screening to the same authenticated positions",()=>{
 const a=recoveryPortfolioIdentity(wealth);
 assert.ok(a);assert.equal(a,recoveryPortfolioIdentity({...wealth,holdings:[...wealth.holdings].reverse()}));
 assert.notEqual(a,recoveryPortfolioIdentity({...wealth,holdings:[{...wealth.holdings[0],quantity:101},...wealth.holdings.slice(1)]}));
 assert.equal(recoveryPortfolioIdentity({...wealth,safeguards:{practiceIncluded:true}}),null);
});
test("a diversified basket uses bounded slices rather than charging the full lump sum to each sector",()=>{
 const opportunities=[{symbol:"KCB",sector:"Banking",price:20,action:"BUY",score:80,confidence:"HIGH"},{symbol:"EABL",sector:"Manufacturing & Allied",price:100,action:"BUY",score:80,confidence:"HIGH"}];
 const input={holdings:wealth.holdings,opportunities,recoveryAmount:67000,sectorLimitPercent:40,targetSectorWeights:{"Banking":30,"Manufacturing & Allied":30}};
 assert.equal(buildRecoveryAllocationCandidates(input).eligible.length,0);
 const basket=buildGoalPreservingDiversifiedRecoveryAllocation(input);
 assert.equal(basket.status,"AVAILABLE");assert.equal(basket.allocation.length,2);
 assert.ok(basket.allocation.every(x=>x.projectedSectorWeight<40&&x.approximateQuantity>0));
 assert.ok(basket.allocatedAmount<=67000&&basket.unallocatedAmount>0);
 assert.equal(buildGoalPreservingDiversifiedRecoveryAllocation({...input,opportunities:[opportunities[0]]}).status,"INSUFFICIENT_DIVERSIFIED_EVIDENCE");
});
test("two affordable sectors must remain after whole-share calculation",()=>{
 const input={holdings:wealth.holdings,opportunities:[{symbol:"KCB",sector:"Banking",price:90,action:"BUY",score:80,confidence:"HIGH"},{symbol:"EABL",sector:"Manufacturing & Allied",price:90,action:"BUY",score:80,confidence:"HIGH"}],recoveryAmount:100};
 assert.notEqual(buildGoalPreservingDiversifiedRecoveryAllocation(input).status,"AVAILABLE");
});
test("the real normalization engine replaces filing price-derived metrics with the verified scenario quote",()=>{
 const current=new Date(),dateStr=current.toISOString(),periodEnd=new Date(current.getTime()-30*86400000).toISOString().slice(0,10),
 earlier=new Date(current.getTime()-395*86400000).toISOString().slice(0,10);
 const statement=(periodEnd,fiscalYear)=>({periodEnd,fiscalYear,periodType:"ANNUAL",currency:"KES",sharesOutstanding:1000000,revenue:10000000,netIncome:3000000,totalAssets:60000000,totalLiabilities:20000000,totalEquity:40000000,earningsPerShare:3,bookValuePerShare:40,freeCashFlow:2000000,dividendPerShare:1});
 const sample=buildResearchReadyFundamentals({company:{...filing("KCB"),currentPrice:20,periods:[statement(earlier,2024),statement(periodEnd,2025)],priceUpdatedAt:dateStr,financialDataUpdatedAt:periodEnd}});
 assert.equal(sample.currentPrice,20);assert.equal(sample.peRatio,6.666667);assert.equal(sample.bookValuePerShare,40);
});
test("runtime reuses authenticated read and actual research services; does not seed fundamentals",()=>{
 const read=f=>readFileSync(new URL("../../../mobile/"+f,import.meta.url),"utf8");
 const runtime=read("src/features/wealth-journey/goalRecoverySecurityEvidenceRuntime.js"),drill=read("src/features/wealth-journey/components/RecoverySecurityDrilldown.js");
 assert.match(runtime,/loadPublishedFundamental\(\{accessToken:admission.token,symbol,signal:/);assert.match(runtime,/buildReport:buildStockResearchReport/);assert.match(runtime,/normalizeFundamentals:buildResearchReadyFundamentals/);
 assert.doesNotMatch(runtime,/initializeFundamentalRepository|saveFundamental|buildBrokerActionPlan/);
 assert.match(drill,/sector:sectorRow\?\.sector/);assert.match(drill,/Market screen incomplete or unavailable/);
});
