import { buildCanonicalRealWealthContext } from "./canonicalRealWealthContextService";

import {
  calculatePortfolioSummary as calculateSharedPortfolioSummary
} from "../../shared/portfolio/engine.js";

function n(value) {
  if (!["number", "string"].includes(typeof value) || String(value).trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// The canonical portfolio source has already selected market/broker evidence.
// Preserve its explicit valuation; use its quantity/price fallback only when
// the explicit market value is absent. Cost basis is never a market price.
function canonicalHoldingValue(holding) {
  const explicit = n(holding?.marketValue);
  if (explicit !== null) return explicit >= 0 ? explicit : null;
  const quantity = n(holding?.quantity);
  const price = n(holding?.marketPrice ?? holding?.price ?? holding?.lastPrice);
  if (quantity === null || quantity < 0 || price === null || price < 0 ||
      (quantity > 0 && price === 0)) return null;
  const value = quantity * price;
  return Number.isFinite(value) ? value : null;
}

export function buildCanonicalRealWealthMetrics(canonical = {}) {
  const activation = canonical?.wealthActivation || {};
  const all = canonical?.portfolioSources?.allAccounts || null;

  if (!activation?.active || !all) {
    return {
      active: false,
      sourceId: null,
      holdings: [],
      holdingsCount: 0,
      holdingsValue: null,
      investedValue: null,
      availableCash: null,
      netWorth: null,
      reconciliation: {
        equation: "REAL_NET_WORTH = REAL_HOLDINGS_VALUE + REAL_AVAILABLE_CASH",
        balanced: null,
        difference: null
      },
      safeguards: {
        practiceIncluded: false,
        selectorIndependent: true
      }
    };
  }

  if (!Array.isArray(all.holdings)) throw new Error("REAL_HOLDINGS_EVIDENCE_UNAVAILABLE");
  const holdings = all.holdings.map(holding => {
    const marketValue = canonicalHoldingValue(holding);
    if (marketValue === null) throw new Error("REAL_HOLDING_VALUATION_UNAVAILABLE");
    return { ...holding, marketValue };
  });

  const holdingsValue = n(all.holdingsValue);
  const availableCash = n(all.availableCash);
  const reportedTotal = n(all.totalValue);
  const rowTotal = holdings.reduce((sum, holding) => sum + holding.marketValue, 0);
  if (holdingsValue === null || holdingsValue < 0 || availableCash === null ||
      reportedTotal === null || !Number.isFinite(rowTotal) ||
      Math.abs(rowTotal - holdingsValue) >= 0.01) {
    throw new Error("REAL_HOLDINGS_VALUATION_MISMATCH");
  }
  const netWorth = holdingsValue + availableCash;
  const difference = reportedTotal - netWorth;
  if (!Number.isFinite(netWorth) || Math.abs(difference) >= 0.01) {
    throw new Error("REAL_NET_WORTH_VALUATION_MISMATCH");
  }

  // Retain the existing invested/cost basis calculation. Only the market
  // valuation authority changes; do not reprice the verified REAL holdings.
  const shared = calculateSharedPortfolioSummary({ holdings, cash: availableCash })?.summary || {};
  const investedValue = Number(shared?.investedValue || 0);

  return {
    active: true,
    sourceId: "ALL",
    sourceLabel: "All Accounts",
    holdings,
    holdingsCount: holdings.length,
    holdingsValue,
    investedValue,
    availableCash,
    netWorth,
    reconciliation: {
      equation: "REAL_NET_WORTH = REAL_HOLDINGS_VALUE + REAL_AVAILABLE_CASH",
      reportedTotal,
      calculatedTotal: netWorth,
      difference,
      balanced: Math.abs(difference) < 0.01
    },
    safeguards: {
      practiceIncluded: false,
      selectorIndependent: true,
      usedForGoalProgress: true,
      usedForWealthJourney: true
    }
  };
}

export async function loadCanonicalRealWealthMetrics() {
  const canonical = await buildCanonicalRealWealthContext({ broker: "ALL" });
  return buildCanonicalRealWealthMetrics(canonical);
}
