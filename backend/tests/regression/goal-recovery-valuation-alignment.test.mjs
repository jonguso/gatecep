import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildPortfolioSourceCatalog, classifyWealthActivation} from "../../../mobile/src/features/portfolio-source/portfolioSourcePolicy.js";
import {calculatePortfolioSummary} from "../../../mobile/src/shared/portfolio/engine.js";
import {readRankedRecoveryContext,buildRankedRecoveryOptions,buildRankedRecoveryProjection,rankedRecoveryBackRoute} from "../../../mobile/src/features/wealth-journey/goalRecoveryRankedScenarioService.js";
import {recoveryPortfolioIdentity} from "../../../mobile/src/features/wealth-journey/goalRecoveryMarketEvidenceService.js";

// Execute the committed/candidate composition (catalog -> activation adapter ->
// investor context -> actual goal advisor -> ranked recovery route). Replace
// only the external canonical data/session boundary; never connect to live data.
const W = new URL("../../../mobile/src/features/wealth-journey/", import.meta.url);
const url = source => "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const boundary = url(`
 let snapshot, reads=0, mode="REAL", grant=1, rotate=false;
 export function setFixture(value,{product="REAL",rotateOnRead=false}={}){snapshot=value;reads=0;mode=product;grant=1;rotate=rotateOnRead;}
 export function countReads(){return reads;}
 export async function buildCanonicalRealWealthContext(){reads++;if(rotate)grant++;return structuredClone(snapshot);}
 export async function readRealGoalMode(){return mode;}
 export function rejectRealGoalSession(){throw Error("REAL_STEP_UP_REQUIRED");}
 export async function captureRealGoalSession(expected){if(mode!=="REAL"||(expected&&expected.grant!==grant))rejectRealGoalSession();return {grant};}
`);
const modules=new Map();
function composed(name) {
  if(modules.has(name))return modules.get(name);
  if(["canonicalRealWealthContextService","realGoalDetailsRuntime"].includes(name))return boundary;
  const source=readFileSync(new URL(name+".js",W),"utf8").replace(/(\bfrom\s*)["']([^"']+)["']/g,(_,prefix,spec)=>{
    if(spec.startsWith("./")) {
      const target=spec.slice(2).replace(/\.js$/,"");
      return prefix+JSON.stringify(composed(target));
    }
    if(spec.startsWith("../"))return prefix+JSON.stringify(new URL(spec.endsWith(".js")?spec:spec+".js",W).href);
    throw Error("Unexpected dependency "+spec);
  });
  const result=url(source);modules.set(name,result);return result;
}
const controls=await import(boundary);
const {buildCanonicalRealWealthMetrics}=await import(composed("canonicalRealWealthMetricsService"));
const {loadCurrentGoalRecoveryOptions}=await import(composed("goalRecoveryOptionsService"));
const {loadRealCurrentInvestorWealthJourney}=await import(composed("realWealthJourneyRuntime"));
const today=new Date(), year=today.getUTCFullYear()+5;
const goal={id:"GOAL_FINANCIAL_GOAL",name:"Financial Goal",targetAmount:500000,targetDate:year+"-12-31",includeCash:true};
const holdings=[
 {symbol:"KCB",sector:"Banking",quantity:100,marketPrice:50,marketValue:5008.5,averageCost:40},
 {symbol:"SCOM",sector:"Telecom",quantity:200,lastPrice:50,averageCost:42},
 {symbol:"EABL",sector:"Manufacturing",quantity:190,marketPrice:49.72105263157895,marketValue:9447.004,averageCost:45}
];
function fixture({rows=holdings,cash=396.15,includeCash=true}={}) {
 const portfolioSources=buildPortfolioSourceCatalog({realSources:[{id:"A",type:"BROKER",holdings:rows,availableCash:cash}],practicePortfolio:{id:"GDB",holdings:[{symbol:"FAKE",quantity:99,marketValue:999999}],availableCash:10000}});
 return {portfolioSources,wealthActivation:classifyWealthActivation(portfolioSources),investor:{goals:[{...goal,includeCash}]},contributionBehavior:{monthlyContribution:5000}};
}
const load=()=>loadCurrentGoalRecoveryOptions({goalId:goal.id,includeRecoveryWealth:true});
test("compact goal and old bridge repricing reproduce rejection; actual runtime uses full goal and one snapshot",async()=>{
 const canonical=fixture();
 controls.setFixture(canonical);
 const raw=await loadRealCurrentInvestorWealthJourney();
 const rawGoal=raw.experience.journey.goalAdvice[0];
 assert.equal(rawGoal.goal.targetDate,undefined);assert.equal(rawGoal.goal.targetAmount,undefined);
 assert.equal(rawGoal.progress.goal.targetDate,goal.targetDate);
 controls.setFixture(canonical);
 const data=await load();
 assert.equal(controls.countReads(),1);
 assert.ok(data.available);
 assert.equal(data.goal.id,goal.id);
 assert.equal(data.goal.targetDate,goal.targetDate);assert.equal(data.goal.targetAmount,goal.targetAmount);
 const compact={...data,goal:rawGoal.goal};
 assert.equal(readRankedRecoveryContext(compact,data.wealth,goal.id,"RECOVERY_COMBINED").valid,false);
 const old=calculatePortfolioSummary({holdings:canonical.portfolioSources.allAccounts.holdings,cash:396.15}).summary;
 const bad={...data.wealth,netWorth:old.netWorth,holdingsValue:old.totalValue};
 assert.equal(readRankedRecoveryContext(data,bad,goal.id,"RECOVERY_COMBINED").valid,false);
 assert.equal(data.wealth.netWorth,canonical.portfolioSources.allAccounts.totalValue);
 assert.equal(data.wealth.holdingsValue,canonical.portfolioSources.allAccounts.holdingsValue);
 assert.equal(data.wealth.availableCash,396.15);
 assert.equal(data.wealth.holdings[1].marketValue,10000);
 assert.equal(data.wealth.holdingsCount,3);
 assert.equal(data.wealth.reconciliation.balanced,true);
 assert.ok(!data.wealth.holdings.some(h=>h.symbol==="FAKE"));
 assert.equal(data.progress.trajectory.currentValue,Number(data.wealth.netWorth.toFixed(2)));

 const combined=readRankedRecoveryContext(data,data.wealth,goal.id,"RECOVERY_COMBINED");
 assert.equal(combined.valid,true,JSON.stringify(combined));
 assert.equal(buildRankedRecoveryProjection(combined,combined.initial).valid,true);
 for(const option of buildRankedRecoveryOptions(data)){
  const c=readRankedRecoveryContext(data,data.wealth,goal.id,option.id);
  assert.equal(c.valid,true,JSON.stringify({id:option.id,c}));
 }
 assert.deepEqual(rankedRecoveryBackRoute(goal.id,combined.id).params,{goalId:goal.id,scenarioId:"RECOVERY_COMBINED"});
});
test("cash-excluded goals use holdings only; sub-cent amounts use identical projection precision",async()=>{
 controls.setFixture(fixture({includeCash:false}));
 const data=await load();
 assert.equal(data.progress.currentPosition.includeCash,false);
 const c=readRankedRecoveryContext(data,data.wealth,goal.id,"RECOVERY_COMBINED");
 assert.equal(c.valid,true,JSON.stringify(c));
 assert.equal(c.b.currentValue,Number(data.wealth.holdingsValue.toFixed(2)));
});
test("inconsistent totals, missing valuations and cost-only holdings fail closed",()=>{
 const canonical=fixture(),all=canonical.portfolioSources.allAccounts;
 assert.throws(()=>buildCanonicalRealWealthMetrics({...canonical,portfolioSources:{allAccounts:{...all,holdingsValue:all.holdingsValue+1}}}),/REAL_HOLDINGS_VALUATION_MISMATCH/);
 assert.throws(()=>buildCanonicalRealWealthMetrics({...canonical,portfolioSources:{allAccounts:{...all,totalValue:all.totalValue+1}}}),/REAL_NET_WORTH_VALUATION_MISMATCH/);
 assert.throws(()=>buildCanonicalRealWealthMetrics(fixture({rows:[{symbol:"KCB",quantity:100,averageCost:42}]})),/REAL_HOLDING_VALUATION_UNAVAILABLE/);
 assert.throws(()=>buildCanonicalRealWealthMetrics(fixture({rows:[{symbol:"KCB",quantity:100,marketPrice:0}]})),/REAL_HOLDING_VALUATION_UNAVAILABLE/);
 assert.throws(()=>buildCanonicalRealWealthMetrics({...canonical,portfolioSources:{allAccounts:{...all,availableCash:null}}}),/REAL_HOLDINGS_VALUATION_MISMATCH/);
});
test("verified zero cash and a cash-only REAL account remain valid",()=>{
 const wealth=buildCanonicalRealWealthMetrics(fixture({rows:[],cash:1000}));
 assert.equal(wealth.netWorth,1000);assert.equal(wealth.holdingsValue,0);assert.equal(wealth.holdingsCount,0);
 assert.equal(buildCanonicalRealWealthMetrics(fixture({cash:0})).availableCash,0);
});
test("a changed goal, actual cent change or same-total changed holding stays distinguishable",async()=>{
 controls.setFixture(fixture());const data=await load();
 assert.equal(readRankedRecoveryContext(data,{...data.wealth,netWorth:data.wealth.netWorth+.01},goal.id,"RECOVERY_COMBINED").valid,false);
 assert.equal(readRankedRecoveryContext(data,data.wealth,"WRONG","RECOVERY_COMBINED").valid,false);
 const other={...data.wealth,holdings:data.wealth.holdings.map((h,i)=>i===0?{...h,quantity:h.quantity+1}:h)};
 assert.notEqual(recoveryPortfolioIdentity(other),recoveryPortfolioIdentity(data.wealth));
});
test("recovery wealth cannot be requested in PRACTICE or after grant rotation",async()=>{
 controls.setFixture(fixture(),{product:"PRACTICE"});
 await assert.rejects(load(),/REAL_STEP_UP_REQUIRED/);assert.equal(controls.countReads(),0);
 controls.setFixture(fixture(),{rotateOnRead:true});
 await assert.rejects(load(),/REAL_STEP_UP_REQUIRED/);
});
test("ordinary recovery list retains its existing shape; ranked UI uses one snapshot and checks drilldown identity",async()=>{
 controls.setFixture(fixture());
 const ordinary=await loadCurrentGoalRecoveryOptions({goalId:goal.id});
 assert.equal(Object.hasOwn(ordinary,"wealth"),false);
 const read=p=>readFileSync(new URL("../../../mobile/"+p,import.meta.url),"utf8");
 const screen=read("app/goal-scenario-planner.js"),drill=read("src/features/wealth-journey/components/RecoverySecurityDrilldown.js");
 assert.match(screen,/loadCurrentGoalRecoveryOptions\(\{goalId,includeRecoveryWealth:true\}\)/);
 assert.doesNotMatch(screen,/loadCanonicalRealWealthMetrics/);
 assert.match(screen,/expectedPortfolioIdentity=\{context\.portfolioIdentity\}/);
 assert.match(drill,/recoveryPortfolioIdentity\(wealth\)!==expectedPortfolioIdentity/);
 assert.match(drill,/await requireRealAdvisoryContext\(expected\)/);
});
