// Structured decision context is investor-supplied scenario information only.
// It never supplies account identity, authorization, actual balances or execution authority.
const actions = new Set(["BUY", "SELL", "REDUCE", "ADD", "INCREASE", "HOLD", "REBALANCE", "EXPLORE", "REVIEW"]);
const recoveryOptions = new Set(["MONTHLY", "TIMELINE", "BALANCED", ""]);
const allowedKeys = new Set(["kind", "action", "security", "priority", "recoveryOption", "reason", "outcome", "tradeOff", "correction", "contextTruncated"]);
export function readCoachDecisionContext(value) {
  if (value === undefined) return { valid: true, context: null };
  if (!value || typeof value !== "object" || Array.isArray(value) || value.kind !== "CONFIRMED_DECISION" ||
      Object.keys(value).some(key => !allowedKeys.has(key)) || !actions.has(value.action) || !recoveryOptions.has(value.recoveryOption) || typeof value.contextTruncated !== "boolean") return { valid: false };
  for (const [key, max] of [["security", 24], ["priority", 64], ["reason", 160], ["outcome", 160], ["tradeOff", 160], ["correction", 160]]) {
    if (typeof value[key] !== "string" || value[key].length > max) return { valid: false };
  }
  return { valid: true, context: { ...value } };
}
export function buildCoachDecisionAdvisory({ context, holdings, cashData, largestSector }) {
  const rawCash = cashData?.summary?.totalCash;
  const cash = (typeof rawCash === "number" || (typeof rawCash === "string" && rawCash.trim())) && Number.isFinite(Number(rawCash)) ? Number(rawCash) : null;
  const sector = largestSector?.name || largestSector?.sector || null;
  const evidence = ["Investor-confirmed scenario context (hypothetical)", "Portfolio source: authenticated backend"];
  if (context.contextTruncated) evidence.push("Decision context was bounded for this request.");
  if (context.security) evidence.push(`Security selected for simulation (not execution evidence): ${context.security}`);
  if (Array.isArray(holdings)) evidence.push(`REAL holdings: ${holdings.length}`);
  if (cash !== null) evidence.push(`Broker cash: KES ${cash.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  if (sector) evidence.push(`Largest verified sector: ${sector}`);
  const concern = [context.reason, context.outcome, context.tradeOff, context.correction].join(" ").toLowerCase();
  const liquidity = /cash|liquid|emergency|afford|income|contribution/.test(concern);
  const recovery = context.priority === "GOAL_RECOVERY" || Boolean(context.recoveryOption);
  let answer;
  if (recovery) {
    const options = {
      MONTHLY: "Compare the revised monthly contribution and remaining projected gap while retaining the originating target and date.",
      TIMELINE: "Compare the revised target date and remaining projected gap while retaining the originating target and monthly contribution.",
      BALANCED: "Compare the combination of a contribution increase and later target date with the originating scenario."
    };
    answer = `${options[context.recoveryOption] || "Review the goal recovery simulation and its projected remaining gap."} The simulator supplies the calculations under its stated assumptions; Coach G will not invent a projection or treat scenario funding as deposited broker cash.`;
  } else if (["SELL", "REDUCE"].includes(context.action)) {
    answer = "Review the hypothetical sale's projected liquidity, charges and concentration effects in the existing decision preview. Compare any released cash with the investor's intended purpose before deciding.";
  } else if (["BUY", "ADD", "INCREASE"].includes(context.action)) {
    answer = "Review the hypothetical purchase's projected cash requirement, charges, portfolio weight and sector exposure in the existing decision preview before deciding.";
  } else {
    answer = "Compare the hypothetical scenario with the authenticated portfolio evidence, diversification and goal assumptions before deciding. Missing evidence should remain explicitly unavailable.";
  }
  if (liquidity) answer += " The stated liquidity concern should be considered when reviewing the scenario.";
  answer += " This is read-only guidance; the saved goal, contribution, portfolios and broker orders remain unchanged.";
  return { answer, recommendation: recovery ? "REVIEW GOAL SCENARIO" : "REVIEW ADVISORY SCENARIO", confidence: null, evidence };
}
