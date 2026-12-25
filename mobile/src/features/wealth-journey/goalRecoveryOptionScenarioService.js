import { buildGoalDiversificationScenario } from "./goalDiversificationScenarioService.js";
import { getRecoveryInputIssue, scenarioNumber } from "./goalScenarioValidityPolicy.js";

// Route parameters are temporary planning inputs, never persisted account authority.
const OPTIONS = new Set(["MONTHLY", "TIMELINE", "BALANCED"]);
const ORIGIN_KEYS = ["scenario", "goalName", "targetAmount", "targetDate", "monthlyContribution",
  "annualReturn", "defensiveTarget", "projectedValue", "goalGap", "requiredMonthlyContribution",
  "defensiveGap", "largestSector", "largestCurrent", "largestSimulated", "sectorTargetsJson",
  "scenarioAsOfDate", "scenarioCurrentValue"];
const scalar = value => Array.isArray(value) ? value[0] : value;
const text = value => typeof scalar(value) === "string" || typeof scalar(value) === "number" ? String(scalar(value)) : "";
const close = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 0.011;
const validDay = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};

export function recoveryOriginParams(params = {}) {
  return Object.fromEntries(ORIGIN_KEYS.map(key => [key, text(params[key])]));
}

export function buildRecoveryOptionRoute(params, option) {
  if (!OPTIONS.has(option)) return null;
  return { pathname: "/goal-scenario-planner", params: { ...recoveryOriginParams(params), recoveryOption: option } };
}

export function readRecoveryOptionContext(params = {}) {
  const origin = recoveryOriginParams(params);
  const option = text(params.recoveryOption);
  const baseline = { targetAmount: scenarioNumber(origin.targetAmount), targetDate: origin.targetDate.slice(0, 10),
    monthlyContribution: scenarioNumber(origin.monthlyContribution), annualReturnPercentage: scenarioNumber(origin.annualReturn),
    defensiveTargetPercentage: scenarioNumber(origin.defensiveTarget), projectedValue: scenarioNumber(origin.projectedValue),
    requiredMonthlyContribution: scenarioNumber(origin.requiredMonthlyContribution), projectedShortfall: scenarioNumber(origin.goalGap),
    currentValue: scenarioNumber(origin.scenarioCurrentValue), asOfDate: origin.scenarioAsOfDate };
  let sectorTargets;
  try {
    const parsed = JSON.parse(origin.sectorTargetsJson || "{}");
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object" || Object.values(parsed).some(value =>
      typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value)))) throw new Error("Invalid targets");
    sectorTargets = parsed;
  } catch { return { valid: false, origin, option, message: "The originating sector assumptions are unavailable. Recalculate the scenario." }; }
  const issue = getRecoveryInputIssue(baseline);
  if (!OPTIONS.has(option) || issue || !validDay(baseline.asOfDate) || !validDay(baseline.targetDate) ||
      baseline.currentValue === null || baseline.currentValue < 0 || baseline.projectedShortfall <= 0 ||
      baseline.defensiveTargetPercentage === null || baseline.defensiveTargetPercentage < 0 || baseline.defensiveTargetPercentage > 100) {
    return { valid: false, origin, option, message: issue || "The originating recovery scenario is incomplete. Recalculate it before continuing." };
  }
  return { valid: true, origin, option, baseline, sectorTargets, goalName: origin.goalName || "Financial Goal" };
}

export function recoveryDateAfterMonths(value, months) {
  if (!validDay(value) || !Number.isInteger(months) || months < 0) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) return null;
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date.toISOString().slice(0, 10);
}

function project(context, evidence, monthlyContribution, targetDate) {
  const b = context.baseline;
  return buildGoalDiversificationScenario({ ...evidence, targetAmount: b.targetAmount, targetDate,
    monthlyContribution, annualReturnPercentage: b.annualReturnPercentage,
    defensiveTargetPercentage: b.defensiveTargetPercentage, asOfDate: b.asOfDate,
    sectors: (evidence.sectors || []).map(row => ({ ...row, targetPercentage: Object.hasOwn(context.sectorTargets, row.sector) ? context.sectorTargets[row.sector] : undefined })) });
}

export function verifyRecoveryBaseline(context, evidence) {
  if (!context.valid) return { valid: false, message: context.message };
  const b = context.baseline;
  const current = scenarioNumber(evidence?.currentValue);
  if (current === null || current < 0) return { valid: false, message: "Current portfolio evidence is unavailable." };
  const result = project(context, evidence, b.monthlyContribution, b.targetDate);
  if (!result.valid || !close(result.trajectory.currentValue, b.currentValue) ||
      !close(result.trajectory.projectedValue, b.projectedValue) || !close(result.goalGap, b.projectedShortfall) ||
      !close(result.requiredMonthlyContribution, b.requiredMonthlyContribution)) {
    return { valid: false, message: "The current portfolio or projection no longer matches the originating scenario. Return to the simulator and recalculate." };
  }
  return { valid: true, result };
}

// Explicit bounded comparison under the original assumptions (not a promise of returns).
export const MAX_RECOVERY_EXTENSION_MONTHS = 600;
function findRecoveryDate(context, evidence, monthlyContribution) {
  for (let months = 1; months <= MAX_RECOVERY_EXTENSION_MONTHS; months++) {
    const date = recoveryDateAfterMonths(context.baseline.targetDate, months);
    if (!date) break;
    const candidate = project(context, evidence, monthlyContribution, date);
    if (candidate.valid && candidate.goalGap === 0) return { date, months };
  }
  return null;
}

export function initialRecoveryProposal(context, evidence) {
  const verified = verifyRecoveryBaseline(context, evidence);
  if (!verified.valid) return verified;
  const b = context.baseline;
  if (context.option === "MONTHLY") {
    if (b.requiredMonthlyContribution <= b.monthlyContribution) return { valid: false, message: "The rounded monthly requirement does not establish an increase. Recalculate the originating scenario." };
    return { valid: true, monthlyContribution: b.requiredMonthlyContribution, targetDate: b.targetDate };
  }
  let monthly = b.monthlyContribution;
  if (context.option === "BALANCED") {
    // Half the displayed increase is an illustrative, editable starting point.
    monthly = Math.round((b.monthlyContribution + b.requiredMonthlyContribution) * 50) / 100;
    if (!(monthly > b.monthlyContribution && monthly < b.requiredMonthlyContribution)) {
      return { valid: false, message: "No distinct smaller monthly increase can be calculated at cent precision. Compare the other options." };
    }
  }
  const match = findRecoveryDate(context, evidence, monthly);
  const timelineOnly = context.option === "BALANCED" && match ? findRecoveryDate(context, evidence, b.monthlyContribution) : null;
  const notice = !match ? "No date closes the gap within the 600-month comparison range under these assumptions. You may compare an alternative date; the remaining gap will remain visible." :
    timelineOnly && match.months >= timelineOnly.months ? "This starting combination does not shorten the timeline-only extension at monthly precision. Adjust the assumptions to compare alternatives." : null;
  return { valid: true, monthlyContribution: monthly, targetDate: match?.date || recoveryDateAfterMonths(b.targetDate, 1), notice };
}

export function buildRecoveryOptionProjection(context, evidence, edits = {}) {
  if (!context.valid) return { valid: false, message: context.message };
  const b = context.baseline;
  const monthly = context.option === "TIMELINE" ? b.monthlyContribution : scenarioNumber(edits.monthlyContribution);
  const date = context.option === "MONTHLY" ? b.targetDate : text(edits.targetDate);
  if (monthly === null || (context.option !== "TIMELINE" && monthly <= b.monthlyContribution)) return { valid: false, message: "Enter a monthly contribution greater than the originating amount." };
  if (context.option === "BALANCED" && monthly >= b.requiredMonthlyContribution) return { valid: false, message: "Use a monthly contribution below the original monthly-only requirement, then compare a later date." };
  if (!validDay(date) || (context.option !== "MONTHLY" && date <= b.targetDate)) return { valid: false, message: "Enter a valid target date later than the originating date." };
  return project(context, evidence, monthly, date);
}
