import test from "node:test";
import assert from "node:assert/strict";
import { buildGoalDiversificationScenario } from "../../../mobile/src/features/wealth-journey/goalDiversificationScenarioService.js";
import { buildRecoveryOptionRoute, recoveryOriginParams, readRecoveryOptionContext, initialRecoveryProposal, buildRecoveryOptionProjection, verifyRecoveryBaseline, recoveryDateAfterMonths } from "../../../mobile/src/features/wealth-journey/goalRecoveryOptionScenarioService.js";

function fixture({ annualReturn = 8, currentValue = 25118.15, monthlyContribution = 5000 } = {}) {
  const evidence = { currentValue, currentDefensiveValue: 0, sectors: [{ sector: "Banking", value: 18000 }, { sector: "Energy", value: 7000 }] };
  const input = { targetAmount: 500000, targetDate: "2031-12-31", monthlyContribution, annualReturnPercentage: annualReturn, defensiveTargetPercentage: 5, asOfDate: "2026-12-25" };
  const baseline = buildGoalDiversificationScenario({ ...evidence, ...input });
  assert.equal(baseline.valid, true);
  const origin = { scenario: "goal-aware", goalName: "Financial Goal", targetAmount: String(input.targetAmount), targetDate: input.targetDate, monthlyContribution: String(monthlyContribution), annualReturn: String(annualReturn), defensiveTarget: "5", projectedValue: String(baseline.trajectory.projectedValue), goalGap: String(baseline.goalGap), requiredMonthlyContribution: String(baseline.requiredMonthlyContribution), sectorTargetsJson: "{}", scenarioAsOfDate: input.asOfDate, scenarioCurrentValue: String(baseline.trajectory.currentValue) };
  return { evidence, origin, baseline, context(option) { return readRecoveryOptionContext(buildRecoveryOptionRoute(origin, option).params); } };
}

test("three options route directly to shared goal simulator and preserve exact origin", () => {
  const f = fixture();
  for (const option of ["MONTHLY", "TIMELINE", "BALANCED"]) {
    const route = buildRecoveryOptionRoute({ ...f.origin, injected: "ignored" }, option);
    assert.equal(route.pathname, "/goal-scenario-planner");
    assert.equal(route.params.recoveryOption, option);
    assert.deepEqual(recoveryOriginParams(route.params), recoveryOriginParams(f.origin));
    assert.equal(Object.hasOwn(route.params, "injected"), false);
  }
  assert.equal(buildRecoveryOptionRoute(f.origin, "TRADE"), null);
});
test("monthly option preserves date and target, defaults to displayed required amount", () => {
  const f = fixture(), c = f.context("MONTHLY"), p = initialRecoveryProposal(c, f.evidence);
  assert.equal(p.valid, true); assert.equal(p.targetDate, f.origin.targetDate); assert.equal(p.monthlyContribution, f.baseline.requiredMonthlyContribution);
  const result = buildRecoveryOptionProjection(c, f.evidence, { ...p, targetDate: "2099-12-31" });
  assert.equal(result.valid, true); assert.equal(result.trajectory.monthsRemaining, f.baseline.trajectory.monthsRemaining);
  assert.equal(result.trajectory.targetAmount, 500000); assert.ok(result.goalGap < f.baseline.goalGap);
  assert.equal(result.safeguards.advisoryOnly, true); assert.equal(result.safeguards.realPortfolioChanged, false); assert.equal(result.safeguards.tradesCreated, false);
});
test("timeline option keeps contribution and finds first whole-month date reaching target", () => {
  const f = fixture(), c = f.context("TIMELINE"), p = initialRecoveryProposal(c, f.evidence);
  assert.equal(p.valid, true); assert.ok(p.targetDate > f.origin.targetDate); assert.equal(p.monthlyContribution, 5000);
  const result = buildRecoveryOptionProjection(c, f.evidence, { ...p, monthlyContribution: 900000 });
  assert.equal(result.trajectory.monthlyContribution, 5000); assert.equal(result.goalGap, 0);
  const months = result.trajectory.monthsRemaining - f.baseline.trajectory.monthsRemaining;
  const prev = recoveryDateAfterMonths(f.origin.targetDate, months - 1);
  if (months > 1) assert.ok(buildRecoveryOptionProjection(c, f.evidence, { targetDate: prev }).goalGap > 0);
});
test("balanced simulation uses a smaller illustrative increase and later date", () => {
  const f = fixture(), c = f.context("BALANCED"), p = initialRecoveryProposal(c, f.evidence);
  assert.equal(p.valid, true); assert.ok(p.monthlyContribution > 5000 && p.monthlyContribution < f.baseline.requiredMonthlyContribution);
  assert.ok(p.targetDate > f.origin.targetDate); assert.ok(p.targetDate < initialRecoveryProposal(f.context("TIMELINE"), f.evidence).targetDate);
  const result = buildRecoveryOptionProjection(c, f.evidence, p); assert.equal(result.valid, true); assert.equal(result.goalGap, 0);
  assert.equal(result.safeguards.goalChanged, false); assert.equal(result.safeguards.contributionChanged, false);
});
test("changed or missing portfolio evidence fails closed", () => {
  const f = fixture(), c = f.context("MONTHLY");
  assert.equal(verifyRecoveryBaseline(c, { ...f.evidence, currentValue: f.evidence.currentValue + 100 }).valid, false);
  assert.equal(verifyRecoveryBaseline(c, { ...f.evidence, currentValue: null }).valid, false);
});
test("missing, malformed or inconsistent origin is rejected", () => {
  const f = fixture();
  for (const changes of [{ scenarioAsOfDate: "" }, { scenarioCurrentValue: "" }, { goalGap: "1" }, { sectorTargetsJson: "[]" }, { targetDate: "2031-02-30" }, { recoveryOption: "TRADE" }]) {
    assert.equal(readRecoveryOptionContext({ ...f.origin, recoveryOption: "MONTHLY", ...changes }).valid, false);
  }
});
test("edited recovery inputs respect the selected option", () => {
  const f = fixture();
  assert.equal(buildRecoveryOptionProjection(f.context("MONTHLY"), f.evidence, { monthlyContribution: 5000 }).valid, false);
  assert.equal(buildRecoveryOptionProjection(f.context("TIMELINE"), f.evidence, { targetDate: f.origin.targetDate }).valid, false);
  assert.equal(buildRecoveryOptionProjection(f.context("BALANCED"), f.evidence, { monthlyContribution: f.baseline.requiredMonthlyContribution, targetDate: "2032-12-31" }).valid, false);
});
test("unreachable timeline reports no solution rather than manufacturing success", () => {
  const f = fixture({ annualReturn: 0, currentValue: 100, monthlyContribution: 0 });
  const c = f.context("TIMELINE"), p = initialRecoveryProposal(c, f.evidence);
  assert.equal(p.valid, true); assert.match(p.notice, /No date closes the gap/);
  assert.ok(buildRecoveryOptionProjection(c, f.evidence, p).goalGap > 0);
});
test("month-end dates are clamped without rollover", () => {
  assert.equal(recoveryDateAfterMonths("2031-01-31", 1), "2031-02-28");
  assert.equal(recoveryDateAfterMonths("2032-01-31", 1), "2032-02-29");
  assert.equal(recoveryDateAfterMonths("2031-02-30", 1), null);
});
