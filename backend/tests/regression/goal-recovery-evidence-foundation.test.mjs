import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculateGoalRequiredTrajectory, buildGoalCurrentPosition } from "../../../mobile/src/features/wealth-journey/goalProgressIntelligenceEngine.js";
import { buildGoalDiversificationScenario } from "../../../mobile/src/features/wealth-journey/goalDiversificationScenarioService.js";
import { initialRecoveryProposal, readRecoveryOptionContext, buildRecoveryOptionRoute, buildRecoveryOptionProjection } from "../../../mobile/src/features/wealth-journey/goalRecoveryOptionScenarioService.js";

const read = name => readFileSync(new URL("../../../mobile/" + name, import.meta.url), "utf8");
const moduleUrl = source => "data:text/javascript;base64," + Buffer.from(source).toString("base64");
function replaceOnce(s, from, to) {
  assert.equal(s.split(from).length, 2);
  return s.replace(from, to);
}
async function adapterFor(all) {
  let source = read("src/features/wealth-journey/realWealthActivationAdapter.js");
  source = replaceOnce(source, '"./canonicalRealWealthContextService"', JSON.stringify(moduleUrl(
    "export async function buildCanonicalRealWealthContext(){return " + JSON.stringify({ wealthActivation:{active:true},portfolioSources:{allAccounts:all},investor:{goals:[{id:"A"}]}}) + ";}")));
  source = replaceOnce(source, '"../portfolio-source/portfolioSourcePolicy"', JSON.stringify(moduleUrl('export const PORTFOLIO_SOURCE_TYPES={ALL:"ALL"};')));
  return (await import(moduleUrl(source))).loadActivatedWealthJourneyContext();
}
const goal={targetAmount:500000,targetDate:"2031-12-31"};
const asOfDate="2026-12-25";
const trajectory=(currentPosition, monthlyContribution=5000, annualReturnPercentage=8)=>calculateGoalRequiredTrajectory({
  goal, currentPosition, contributionBehavior:{monthlyContribution},planningAssumptions:{annualReturnPercentage},asOfDate
});

test("canonical adapter counts cash once and reproduces the reported projection difference", async () => {
  const wealth=await adapterFor({holdingsValue:24455.5,availableCash:396.15,totalValue:24851.65,holdings:[]});
  const input=wealth.advisorInput;
  const position=buildGoalCurrentPosition(input);
  assert.equal(position.investedValue,24455.5);
  assert.equal(position.currentGoalValue,24851.65);
  const old=buildGoalCurrentPosition({...input,portfolio:{...input.portfolio,currentValue:24851.65}});
  assert.equal(trajectory(old).projectedValue,401820.55);
  assert.equal(trajectory(position).projectedValue,401238.48);
  assert.equal(trajectory(position).projectedGap,-98761.52);
  assert.equal(buildGoalCurrentPosition({...input,goal:{includeCash:false}}).currentGoalValue,24455.5);
});

test("monthly default closes the modeled gap, while one cent less does not",()=>{
  const evidence={currentValue:24851.65,currentDefensiveValue:0,sectors:[{sector:"Banking",value:12000},{sector:"Telecom",value:12455.5}]};
  const input={...evidence,...goal,monthlyContribution:5000,annualReturnPercentage:8,defensiveTargetPercentage:5,asOfDate};
  const b=buildGoalDiversificationScenario(input);
  assert.equal(b.requiredMonthlyContribution,6353.93);
  const origin={scenario:"goal-aware",goalName:"Financial Goal",targetAmount:"500000",targetDate:goal.targetDate,monthlyContribution:"5000",annualReturn:"8",defensiveTarget:"5",projectedValue:String(b.trajectory.projectedValue),goalGap:String(b.goalGap),requiredMonthlyContribution:String(b.requiredMonthlyContribution),sectorTargetsJson:"{}",scenarioAsOfDate:asOfDate,scenarioCurrentValue:String(evidence.currentValue)};
  const context=readRecoveryOptionContext(buildRecoveryOptionRoute(origin,"MONTHLY").params);
  const proposal=initialRecoveryProposal(context,evidence);
  assert.equal(proposal.monthlyContribution,6353.93);
  const lower=buildRecoveryOptionProjection(context,evidence,{...proposal,monthlyContribution:6353.92});
  assert.equal(lower.goalGap,0.30);
  const fixed=buildRecoveryOptionProjection(context,evidence,proposal);
  assert.equal(fixed.goalGap,0);
  assert.equal(fixed.safeguards.realPortfolioChanged,false);
  assert.equal(fixed.safeguards.tradesCreated,false);
});

test("exact required cents remain exact at zero return; positive fractional cents round upward",()=>{
  const f=(targetAmount)=>calculateGoalRequiredTrajectory({goal:{targetAmount,targetDate:"2027-12-25"},currentPosition:{currentGoalValue:0},contributionBehavior:{monthlyContribution:0},planningAssumptions:{annualReturnPercentage:0},asOfDate});
  assert.equal(f(1200).requiredMonthlyContribution,100);
  assert.equal(f(1200.01).requiredMonthlyContribution,100.01);
  assert.equal(f(0).requiredMonthlyContribution,0);
});

const fixtureGoal=(id,name)=>({goal:{id,name},recovery:{recoveryNeeded:true,scenarios:[{id:"S"}]}});
async function optionsFor(items) {
  const source=replaceOnce(read("src/features/wealth-journey/goalRecoveryOptionsService.js"), '"./realWealthJourneyRuntime"',JSON.stringify(moduleUrl("export async function loadRealCurrentInvestorWealthJourney(){return "+JSON.stringify({experience:{journey:{goalAdvice:items,topPriorityGoal:items[0]}}})+";}")));
  return (await import(moduleUrl(source))).loadCurrentGoalRecoveryOptions;
}

test("explicit goal identifiers cannot fall back to another goal",async()=>{
  const load=await optionsFor([fixtureGoal("A","Financial Goal"),fixtureGoal("B","Education")]);
  assert.equal((await load({goalId:"B"})).goal.id,"B");
  assert.equal((await load({goalName:"Education"})).goal.id,"B");
  await assert.rejects(load({goalId:"missing",goalName:"Education"}),/unavailable or ambiguous/);
  await assert.rejects(load({goalName:"unknown"}),/unavailable or ambiguous/);
  assert.equal((await load()).goal.id,"A");
});

test("ambiguous goal names are not silently resolved to the first goal",async()=>{
  const load=await optionsFor([fixtureGoal("A","Financial Goal"),fixtureGoal("B","Financial Goal")]);
  await assert.rejects(load({goalName:"Financial Goal"}),/unavailable or ambiguous/);
  assert.equal((await load({goalId:"B",goalName:"Financial Goal"})).goal.id,"B");
});

test("allocation error path cannot claim insufficient eligibility after a request failed",()=>{
  const source=read("app/goal-recovery-allocation.js");
  assert.doesNotMatch(source,/loadCoachGTopInvestmentOpportunities\(\)\.catch/);
  assert.match(source,/loadRecoverySecurityEvidence\(admission.context\)/);
  assert.match(source,/evidence.status !== "AVAILABLE"/);
  assert.match(source,/setOpportunities\(evidence.buyCandidates\)/);
  assert.match(source,/This does not establish that no eligible securities exist/);
  assert.match(source,/!loading && !error && allocation\?\.status === "AVAILABLE"/);
  // Existing scope and concentration policy not widened in this candidate.
  assert.match(source,/sectorLimitPercent: 40,\s*minimumDistinctSectors: 2,\s*maximumSecurities: 4/);
});
test("priority card suppresses only the CTA duplicated for the same goal",()=>{
  const source=read("app/wealth-journey.js");
  assert.match(source,/goal\?\.id === experience\.coachGPrompt\.goalId/);
  assert.match(source,/goal\?\.nextAction\?\.action === "REVIEW_RECOVERY_OPTIONS"/);
  assert.match(source,/goal\.recovery\.scenarios\.length > 0/);
  assert.match(source,/prompt\?\.route === "\/goal-recovery-options" && !hasGoalRecoveryAction/);
});
