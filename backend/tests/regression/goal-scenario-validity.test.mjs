import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { buildGoalDiversificationScenario } from "../../../mobile/src/features/wealth-journey/goalDiversificationScenarioService.js";
import { getScenarioInputIssue, getRecoveryInputIssue, getTrajectoryIssue, scenarioNumber } from "../../../mobile/src/features/wealth-journey/goalScenarioValidityPolicy.js";

const fixture = {
  currentValue: 855231.9, targetAmount: 1000000, targetDate: "2026-12-31",
  monthlyContribution: 15000, annualReturnPercentage: 8, defensiveTargetPercentage: 5,
  currentDefensiveValue: 0, asOfDate: "2026-09-08",
  sectors: [
    { sector: "Banking", value: 324000 }, { sector: "Telecom", value: 185000 },
    { sector: "Energy", value: 155000 }, { sector: "Insurance", value: 112000 },
    { sector: "Consumer", value: 85000 }
  ]
};

test("missing and invalid assumptions never create successful projections", () => {
  for (const patch of [
    {targetAmount: ""}, {targetAmount: null}, {targetAmount: 0}, {targetAmount: -1},
    {targetDate: ""}, {targetDate: "2027-02-30"}, {targetDate: "2026-09-08"},
    {currentValue: undefined}, {currentValue: null}, {currentValue: ""},
    {monthlyContribution: ""}, {monthlyContribution: -1},
    {annualReturnPercentage: "invalid"}, {annualReturnPercentage: -100},
    {defensiveTargetPercentage: ""}, {defensiveTargetPercentage: 101}
  ]) {
    const result = buildGoalDiversificationScenario({...fixture, ...patch});
    assert.equal(result.valid, false, JSON.stringify(patch));
    assert.equal(result.safeguards.realPortfolioChanged, false);
    assert.equal(result.safeguards.goalChanged, false);
    assert.equal(result.safeguards.tradesCreated, false);
  }
});

test("explicit zero is not missing data", () => {
  for (const value of [null, undefined, "", " ", false, NaN, Infinity]) assert.equal(scenarioNumber(value), null);
  for (const value of [0, "0"]) assert.equal(scenarioNumber(value), 0);
  const zero = {...fixture, currentValue: 0, monthlyContribution: 0, annualReturnPercentage: 0, defensiveTargetPercentage: 0};
  assert.equal(getScenarioInputIssue(zero), null);
  assert.equal(getTrajectoryIssue({targetAmount: 1000, monthsRemaining: 4, projectedValue: 0, monthlyContribution: 0, requiredMonthlyContribution: 250}), null);
  assert.ok(getTrajectoryIssue({targetAmount: 1000, monthsRemaining: 4, projectedValue: Infinity, monthlyContribution: 0, requiredMonthlyContribution: 250}));
});

test("existing valid goal and contribution allocation contract remains intact", () => {
  const result = buildGoalDiversificationScenario(fixture);
  assert.equal(result.valid, true);
  assert.ok(result.goalGap > 0);
  assert.ok(result.defensivePlan.gap > 0);
  assert.notEqual(result.goalGap, result.defensivePlan.gap);
  assert.equal(Number((result.contributionPlan.defensive + result.contributionPlan.equitySectors).toFixed(2)), result.contributionPlan.total);
  assert.ok(result.requiredMonthlyContribution > result.trajectory.monthlyContribution);
  assert.ok(result.sectorPlan.find(row => row.sector === "Banking").directedContribution < result.sectorPlan.find(row => row.sector === "Telecom").directedContribution);
  assert.equal(result.safeguards.realPortfolioChanged, false);
  assert.equal(result.safeguards.goalChanged, false);
  assert.equal(result.safeguards.tradesCreated, false);
});

test("recovery rejects incomplete or inconsistent route parameters but permits a genuine funded goal", () => {
  const valid = {targetAmount: 1000, targetDate: "2026-12-31", monthlyContribution: 0, annualReturnPercentage: 0,
    projectedValue: 800, requiredMonthlyContribution: 50, projectedShortfall: 200, asOfDate: "2026-09-08"};
  assert.equal(getRecoveryInputIssue(valid), null);
  for (const patch of [{targetAmount: null}, {targetDate: ""}, {monthlyContribution: ""},
    {projectedValue: null}, {requiredMonthlyContribution: null}, {projectedShortfall: null},
    {projectedShortfall: -200}, {projectedShortfall: 0}, {annualReturnPercentage: null}]) {
    assert.ok(getRecoveryInputIssue({...valid, ...patch}), JSON.stringify(patch));
  }
  assert.equal(getRecoveryInputIssue({...valid, projectedValue: 1100, requiredMonthlyContribution: 0, projectedShortfall: 0}), null);
});

test("both navigation boundaries are guarded; other journey stages retain their original default", () => {
  const read = path => readFileSync(new URL("../../../mobile/" + path, import.meta.url), "utf8");
  const planner = read("app/goal-scenario-planner.js"), choice = read("app/goal-recovery-choice.js"), nav = read("src/components/mobile/InvestorJourneyNavigation.js");
  assert.match(planner, /const canContinue = !loading && !error && scenario\?\.valid === true/);
  assert.match(planner, /if \(!canContinue\) return;/);
  assert.match(planner, /nextDisabled=\{!canContinue\}/);
  assert.match(planner, /\{canContinue \? <>/);
  assert.match(nav, /nextDisabled = false/);
  assert.match(nav, /disabled=\{nextDisabled\}/);
  assert.match(nav, /if \(nextDisabled\) return;/);
  assert.equal((choice.match(/if \(!recoveryAvailable\) return;/g) || []).length, 2);
  assert.match(choice, /\{recoveryAvailable \? <>/);
  assert.match(choice, /No recovery needed/);
});
