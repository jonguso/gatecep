/*
 * GateCEP R8P31F
 *
 * Pure calculations over an already-authorized REAL
 * analytics result.
 *
 * This module does not grant REAL access, read storage,
 * mutate portfolios, or access Practice services.
 */

function finite(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function money(value) {
  return Math.round(value * 100) / 100;
}

function percentage(value) {
  return Math.round(value * 10000) / 100;
}

export function calculateVerifiedRealRisk(analytics) {
  if (!analytics || !Array.isArray(analytics.holdings)) {
    throw new Error("REAL_RISK_EVIDENCE_REQUIRED");
  }

  const portfolio = analytics.portfolio || {};

  const holdingsValue = finite(portfolio.holdingsValue);
  const cash = finite(portfolio.availableCash);
  const netWorth = finite(portfolio.netWorth);

  if (
    holdingsValue === null ||
    cash === null ||
    netWorth === null ||
    holdingsValue < 0 ||
    cash < 0 ||
    Math.abs(netWorth - holdingsValue - cash) > 0.02
  ) {
    throw new Error("REAL_RISK_PORTFOLIO_INVALID");
  }

  const holdings = analytics.holdings.map((holding) => {
    const value = finite(holding?.marketValue);
    const symbol = String(holding?.symbol || "").trim();

    if (!symbol || value === null || value < 0) {
      throw new Error("REAL_RISK_HOLDING_INVALID");
    }

    return {
      symbol,
      name: String(holding?.name || symbol),
      sector: String(holding?.sector || "Unknown"),
      marketValue: value,
      allocationPercentage:
        holdingsValue > 0
          ? percentage(value / holdingsValue)
          : null
    };
  });

  const calculatedValue = holdings.reduce(
    (sum, holding) => sum + holding.marketValue,
    0
  );

  if (Math.abs(calculatedValue - holdingsValue) > 0.02) {
    throw new Error("REAL_RISK_VALUATION_MISMATCH");
  }

  const ranked = [...holdings].sort(
    (a, b) => b.marketValue - a.marketValue
  );

  const sectorMap = new Map();

  for (const holding of ranked) {
    sectorMap.set(
      holding.sector,
      (sectorMap.get(holding.sector) || 0) +
        holding.marketValue
    );
  }

  const sectors = [...sectorMap.entries()]
    .map(([sector, value]) => ({
      sector,
      value: money(value),
      percentage:
        holdingsValue > 0
          ? percentage(value / holdingsValue)
          : null,
      holdingsCount: holdings.filter(
        holding => holding.sector === sector
      ).length
    }))
    .sort((a, b) => b.value - a.value);

  const weight = value =>
    holdingsValue > 0 ? value / holdingsValue : 0;

  const holdingHhi = ranked.reduce(
    (sum, holding) =>
      sum + weight(holding.marketValue) ** 2,
    0
  );

  const sectorHhi = sectors.reduce(
    (sum, sector) =>
      sum + weight(sector.value) ** 2,
    0
  );

  const topPercentage = count =>
    holdingsValue > 0
      ? percentage(
          ranked.slice(0, count).reduce(
            (sum, holding) => sum + holding.marketValue,
            0
          ) / holdingsValue
        )
      : null;

  const marketShocks = [10, 20, 30].map(decline => {
    const lossAmount = money(
      holdingsValue * decline / 100
    );

    return {
      id: `REAL-MARKET-${decline}`,
      scenarioType: "MARKET_SHOCK",
      label: `${decline}% hypothetical equity decline`,
      assumedDeclinePercentage: decline,
      lossAmount,
      lossPercentage:
        netWorth > 0
          ? percentage(lossAmount / netWorth)
          : null,
      stressedPortfolioValue: money(
        netWorth - lossAmount
      ),
      hypothetical: true
    };
  });

  return {
    status: "PARTIAL",
    evidence: "VERIFIED_REAL_PORTFOLIO",
    portfolio: {
      currency: "KES",
      totalValue: netWorth,
      holdingsValue,
      availableCash: cash,
      holdingsCount: holdings.length,
      sectorCount: sectors.length
    },
    holdings: ranked,
    sectors,
    concentration: {
      largestHolding: ranked[0] || null,
      largestHoldingPercentage: topPercentage(1),
      topThreePercentage: topPercentage(3),
      topFivePercentage: topPercentage(5),
      topTenPercentage: topPercentage(10),
      hhi: holdingHhi,
      effectiveHoldings:
        holdingHhi > 0 ? 1 / holdingHhi : null
    },
    sectorConcentration: {
      largestSector: sectors[0] || null,
      largestSectorPercentage:
        sectors[0]?.percentage ?? null,
      hhi: sectorHhi,
      effectiveSectors:
        sectorHhi > 0 ? 1 / sectorHhi : null
    },
    stress: {
      status: "HYPOTHETICAL",
      scenarios: marketShocks
    },
    historicalRisk: {
      status: "NOT_AVAILABLE",
      annualizedVolatilityPercentage: null,
      maximumDrawdownPercentage: null,
      sharpeRatio: null,
      valueAtRiskPercentage: null
    },
    scores: {
      overall: null,
      diversification: null,
      concentration: null,
      stressResilience: null,
      historicalRisk: null
    }
  };
}
