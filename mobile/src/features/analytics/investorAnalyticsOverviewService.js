// Presentation-only projection of already authorized REAL analytics.
// Missing evidence must never be represented as an assessed zero.
const count = value => Number.isInteger(value) && value >= 0;
const score = value => Number.isFinite(value) && value >= 0 && value <= 100;
const amount = value => Number.isFinite(value);
const nonnegative = value => amount(value) && value >= 0;

export function summarizeConcentrationEvidence(concentration) {
  const unavailable = { available: false, breached: null, warnings: null, alerts: [] };
  if (!["WITHIN_LIMITS", "WARNING", "LIMIT_BREACH"].includes(concentration?.status)) return unavailable;
  const summary = concentration.summary;
  const alerts = concentration.alerts;
  if (!count(summary?.breached) || !count(summary?.warnings) || !count(summary?.totalChecks) || summary.totalChecks === 0 || !count(summary?.withinLimit) || summary.totalChecks !== summary.breached + summary.warnings + summary.withinLimit || !Array.isArray(alerts)) return unavailable;
  const valid = alerts.every(alert => typeof alert?.id === "string" && alert.id.length &&
    typeof alert.message === "string" && alert.message.trim().length &&
    ["BREACHED", "WARNING"].includes(alert.status));
  if (!valid || new Set(alerts.map(a => a.id)).size !== alerts.length) return unavailable;
  if (alerts.filter(a => a.status === "BREACHED").length !== summary.breached ||
      alerts.filter(a => a.status === "WARNING").length !== summary.warnings ||
      concentration.status !== (summary.breached ? "LIMIT_BREACH" : summary.warnings ? "WARNING" : "WITHIN_LIMITS")) return unavailable;
  return {
    available: true, breached: summary.breached, warnings: summary.warnings,
    alerts: [...alerts].sort((a,b) => Number(b.status === "BREACHED") - Number(a.status === "BREACHED"))
  };
}

export function summarizeHealthEvidence(health) {
  const unavailable = { available: false, partialScore: null, coverage: null, components: [] };
  if (health?.evidence !== "AUTHORIZED_REAL_PORTFOLIO" || health?.scope !== "AVAILABLE_COMPONENTS_ONLY" ||
      !Array.isArray(health.components) || !health.components.length ||
      !health.components.every(c => typeof c?.code === "string" && typeof c.label === "string")) return unavailable;
  const components = health.components.map(c => ({
    code: c.code, label: c.label, score: c.available === true && score(c.score) ? c.score : null,
    message: typeof c.message === "string" ? c.message : null
  }));
  return {
    available: health.status === "PARTIAL" && score(health.partialScore) && components.some(c => c.score !== null),
    partialScore: health.status === "PARTIAL" && score(health.partialScore) && components.some(c => c.score !== null) ? health.partialScore : null,
    coverage: score(health.weighting?.evidenceCoveragePercentage) ? health.weighting.evidenceCoveragePercentage : null,
    components
  };
}

export function summarizeCurrentContributors(performance) {
  if (performance?.evidence !== "AUTHORIZED_REAL_CURRENT_HOLDINGS" ||
      performance?.scope !== "CURRENT_UNREALIZED_ONLY" || performance?.status !== "PARTIAL" ||
      !Array.isArray(performance.holdings) || !performance.holdings.length) return null;
  if (!performance.holdings.every(h => typeof h.symbol === "string" && h.symbol.trim() &&
      amount(h.gainLoss) && nonnegative(h.marketValue) && nonnegative(h.investedValue))) return null;
  const rows = [...performance.holdings].sort((a,b) => b.gainLoss - a.gainLoss);
  return {
    positive: rows.filter(h => h.gainLoss > 0).length,
    negative: rows.filter(h => h.gainLoss < 0).length,
    flat: rows.filter(h => h.gainLoss === 0).length,
    best: rows.find(h => h.gainLoss > 0) ?? null,
    worst: [...rows].reverse().find(h => h.gainLoss < 0) ?? null
  };
}

export function summarizeWorstModeledStress(stress) {
  if (stress?.status === "NOT_READY" || !Array.isArray(stress?.scenarios) || !stress.scenarios.length ||
      !stress.scenarios.every(s => typeof s?.label === "string" && s.label.trim() &&
        nonnegative(s.lossAmount) && nonnegative(s.lossPercentage))) return null;
  const worst = stress.scenarios.reduce((a,b) => b.lossAmount > a.lossAmount ? b : a);
  return { label: worst.label, lossAmount: worst.lossAmount, lossPercentage: worst.lossPercentage };
}
