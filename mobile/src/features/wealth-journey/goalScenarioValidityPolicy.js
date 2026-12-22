// Goal Recovery is advisory. Missing inputs are not financial zeroes.
export function scenarioNumber(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function day(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:T.+)?$/.exec(value.trim());
  if (!match) return null;
  const time = Date.parse(match[1] + "T00:00:00.000Z");
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== match[1]) return null;
  if (value.trim() !== match[1] && !Number.isFinite(Date.parse(value))) return null;
  return time;
}

const nonnegative = value => scenarioNumber(value) !== null && scenarioNumber(value) >= 0;
const positive = value => scenarioNumber(value) !== null && scenarioNumber(value) > 0;

function goalIssue({ targetAmount, targetDate, monthlyContribution, annualReturnPercentage, asOfDate = new Date().toISOString().slice(0, 10) }) {
  if (!positive(targetAmount)) return "Enter a target amount greater than zero.";
  const target = day(targetDate), today = day(asOfDate);
  if (target === null || today === null || target <= today) return "Enter a valid future target date (YYYY-MM-DD).";
  if (!nonnegative(monthlyContribution)) return "Enter a monthly contribution of zero or more.";
  const annual = scenarioNumber(annualReturnPercentage);
  if (annual === null || annual <= -100) return "Enter a valid annual return greater than -100%.";
  return null;
}

export function getScenarioInputIssue(input = {}) {
  const issue = goalIssue(input);
  if (issue) return issue;
  if (scenarioNumber(input.currentValue) === null) return "The current portfolio value is unavailable.";
  const defensive = scenarioNumber(input.defensiveTargetPercentage);
  if (defensive === null || defensive < 0 || defensive > 100) return "Enter a defensive allocation between 0% and 100%.";
  return null;
}

export function getTrajectoryIssue(trajectory = {}) {
  if (!positive(trajectory.targetAmount) ||
      !positive(trajectory.monthsRemaining) ||
      !nonnegative(trajectory.projectedValue) ||
      !nonnegative(trajectory.requiredMonthlyContribution) ||
      !nonnegative(trajectory.monthlyContribution) ||
      !Number.isFinite(trajectory.monthlyContribution * trajectory.monthsRemaining)) {
    return "A reliable goal projection could not be calculated.";
  }
  return null;
}

export function getRecoveryInputIssue(input = {}) {
  const issue = goalIssue(input);
  if (issue) return issue;
  if (!nonnegative(input.projectedValue) ||
      !nonnegative(input.requiredMonthlyContribution) ||
      !nonnegative(input.projectedShortfall)) {
    return "A valid projection, required contribution and shortfall are needed.";
  }
  const gap = Math.max(0, Number(input.targetAmount) - Number(input.projectedValue));
  if (Math.abs(gap - Number(input.projectedShortfall)) > 0.011) {
    return "The projected shortfall does not match this scenario. Recalculate it.";
  }
  return null;
}
