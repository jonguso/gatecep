import {
  calculateAuthorizedPortfolioHealthFromInputs
} from "./portfolioHealthScoreService";

import {
  calculateAttributionScore,
  calculateOverallScore as calculateOverallPerformanceScore,
  getPerformanceGrade
} from "../performance/performanceAdvisorService";

import {
  calculatePortfolioStressFromInputs
} from "../risk/stressTestingService";

import {
  calculateConcentrationScore,
  calculateStressScore,
  calculateOverallRiskScore,
  getRiskGrade
} from "../risk/riskAdvisorService";

import {
  calculatePortfolioConcentrationFromInputs
} from "../risk/concentrationAnalysisService";

import {
  calculatePortfolioDiversificationFromInputs
} from "../risk/diversificationScoreService";

import {
  readRealRiskConfiguration
} from "../risk/realRiskConfiguration.uat01r8p31h1";

import { getStoredAccessToken } from "../auth/storage/authStorage";
import {
  readRealGrant,
  getRealGrantExpiry
} from "../auth/realGrantSession.uat01j3";
import {
  readProductMode
} from "../auth/realProductModeSession.uat01k1";
import {
  getRealPortfolio,
  RealReadAuthorizationError
} from "../portfolio/api/realReadOnlyApi.uat01j3";

import {
  loadCanonicalNseQuotes,
  overlayCanonicalNseQuotes
} from "../../services/markets/canonicalNseQuoteService";

function finite(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function money(value) {
  return Math.round(value * 100) / 100;
}

function requireRealSession(accessToken) {
  if (readProductMode(accessToken) !== "REAL") {
    throw new RealReadAuthorizationError(
      "Select REAL and reauthenticate before accessing REAL analytics."
    );
  }

  const grant = readRealGrant(accessToken);
  const expiry = getRealGrantExpiry(accessToken);

  if (!grant || !Number.isFinite(expiry) || expiry <= Date.now()) {
    throw new RealReadAuthorizationError();
  }

  return { grant, expiry };
}


function buildAuthorizedRiskAllocation({
  holdings,
  holdingsValue,
  cash
}) {
  if (
    !Array.isArray(holdings) ||
    !Number.isFinite(holdingsValue) ||
    holdingsValue <= 0 ||
    (!Number.isFinite(cash) || cash < 0)
  ) {
    return null;
  }

  
  const totalValue =
    money(holdingsValue + cash);

  if (
    !Number.isFinite(totalValue) ||
    totalValue <= 0
  ) {
    return null;
  }

  const bySymbol = new Map();

  for (const holding of holdings) {
    const symbol = String(
      holding.symbol || ""
    ).trim().toUpperCase();

    const marketValue = holding.marketValue;

    const quantity = holding.quantity;

    const sector = String(
      holding.sector || "Unknown"
    ).trim() || "Unknown";

    if (
      !symbol ||
      !Number.isFinite(marketValue) ||
      marketValue < 0 ||
      !Number.isFinite(quantity) ||
      quantity < 0
    ) {
      return null;
    }

    if (marketValue === 0 && quantity === 0) {
      continue;
    }

    const existing = bySymbol.get(symbol);

    if (existing) {
      existing.marketValue += marketValue;
      existing.quantity += quantity;

      if (
        existing.sector.toUpperCase() === "UNKNOWN"
      ) {
        existing.sector = sector;
      } else if (
        sector.toUpperCase() !== "UNKNOWN" &&
        existing.sector.toUpperCase() !==
          sector.toUpperCase()
      ) {
        return null;
      }
    } else {
      bySymbol.set(symbol, {
        symbol,
        name: holding.name || symbol,
        sector,
        quantity,
        marketValue
      });
    }
  }

  const consolidated = Array.from(
    bySymbol.values()
  ).map(holding => ({
    ...holding,

    marketPrice:
      holding.quantity > 0
        ? holding.marketValue / holding.quantity
        : null,

    allocationPercentage:
      holding.marketValue / totalValue * 100,

    equityAllocationPercentage:
      holding.marketValue / holdingsValue * 100
  }));

  const consolidatedValue = consolidated.reduce(
    (sum, holding) => sum + holding.marketValue,
    0
  );

  if (
    Math.abs(consolidatedValue - holdingsValue) > 0.02
  ) {
    return null;
  }

  const bySector = new Map();

  for (const holding of consolidated) {
    const key = holding.sector.toUpperCase();

    const existing = bySector.get(key);

    if (existing) {
      existing.marketValue += holding.marketValue;
      existing.holdingsCount += 1;
      existing.symbols.push(holding.symbol);
    } else {
      bySector.set(key, {
        sector: holding.sector,
        marketValue: holding.marketValue,
        holdingsCount: 1,
        symbols: [holding.symbol]
      });
    }
  }

  const sectors = Array.from(
    bySector.values()
  ).map(sector => ({
    ...sector,

    value: sector.marketValue,

    percentage:
      sector.marketValue / totalValue * 100,

    equityPercentage:
      sector.marketValue / holdingsValue * 100,

    allocationPercentage:
      sector.marketValue / totalValue * 100
  }));

  return {
    status: "READY",

    productMode: "REAL",

    portfolio: {
      currency: "KES",
      holdingsValue,
      availableCash: cash,
      netWorth: money(holdingsValue + cash),
      totalValue,
      holdingsCount: consolidated.length,
      sectorCount: sectors.length
    },

    holdings: consolidated,

    sectors,

    sectorAllocation: sectors
  };
}

 
function buildAuthorizedCurrentPerformance({
  holdings,
  holdingsValue,
  investedValue
}) {
  if (
    !Array.isArray(holdings) ||
    !holdings.length ||
    !Number.isFinite(holdingsValue) ||
    holdingsValue < 0 ||
    !Number.isFinite(investedValue) ||
    investedValue <= 0
  ) {
    return null;
  }

  const bySymbol = new Map();

  for (const holding of holdings) {
    const symbol = String(
      holding.symbol || ""
    ).trim().toUpperCase();

    if (
      !symbol ||
      !Number.isFinite(holding.quantity) ||
      holding.quantity < 0 ||
      !Number.isFinite(holding.marketValue) ||
      holding.marketValue < 0 ||
      !Number.isFinite(holding.investedValue) ||
      holding.investedValue < 0
    ) {
      return null;
    }

    if (holding.quantity === 0) {
      if (
        holding.marketValue !== 0 ||
        holding.investedValue !== 0
      ) {
        return null;
      }

      continue;
    }

    if (
      holding.investedValue <= 0 ||
      holding.marketValue <= 0
    ) {
      return null;
    }

    const existing = bySymbol.get(symbol);

    if (existing) {
      existing.quantity += holding.quantity;

      existing.marketValue +=
        holding.marketValue;

      existing.investedValue +=
        holding.investedValue;
    } else {
      bySymbol.set(symbol, {
        symbol,
        name: holding.name || symbol,
        quantity: holding.quantity,
        marketValue: holding.marketValue,
        investedValue: holding.investedValue
      });
    }
  }

  const consolidated = Array.from(
    bySymbol.values()
  ).map(holding => {
    const gainLoss = money(
      holding.marketValue -
      holding.investedValue
    );

    return {
      ...holding,

      marketValue: money(
        holding.marketValue
      ),

      investedValue: money(
        holding.investedValue
      ),

      gainLoss,

      returnPercentage:
        holding.investedValue > 0
          ? gainLoss /
            holding.investedValue * 100
          : null
    };
  });

  if (!consolidated.length) {
    return null;
  }

  const consolidatedMarketValue =
    consolidated.reduce(
      (sum, holding) =>
        sum + holding.marketValue,
      0
    );

  const consolidatedInvestedValue =
    consolidated.reduce(
      (sum, holding) =>
        sum + holding.investedValue,
      0
    );

  if (
    Math.abs(
      consolidatedMarketValue - holdingsValue
    ) > 0.02 ||
    Math.abs(
      consolidatedInvestedValue - investedValue
    ) > 0.02
  ) {
    return null;
  }

  const unrealizedGainLoss = money(
    holdingsValue - investedValue
  );

  const unrealizedReturnPercentage =
    unrealizedGainLoss /
    investedValue * 100;

  const positiveHoldings =
    consolidated.filter(
      holding => holding.gainLoss > 0
    ).length;

  const negativeHoldings =
    consolidated.filter(
      holding => holding.gainLoss < 0
    ).length;

  const flatHoldings =
    consolidated.filter(
      holding => holding.gainLoss === 0
    ).length;

  const ranked = [...consolidated].sort(
    (first, second) =>
      second.gainLoss - first.gainLoss
  );

  return {
    status: "PARTIAL",

    evidence:
      "AUTHORIZED_REAL_CURRENT_HOLDINGS",

    scope:
      "CURRENT_UNREALIZED_ONLY",

    portfolio: {
      currency: "KES",
      holdingsValue,
      investedValue,
      unrealizedGainLoss,
      unrealizedReturnPercentage,

      realizedGainLoss: null,

      timeWeightedReturnPercentage: null,

      moneyWeightedReturnPercentage: null,

      sinceInceptionReturnPercentage: null
    },

    holdings: consolidated,

    contributors: {
      positiveHoldings,
      negativeHoldings,
      flatHoldings,

      bestHolding:
        ranked.find(
          holding => holding.gainLoss > 0
        ) ?? null,

      worstHolding:
        [...ranked].reverse().find(
          holding => holding.gainLoss < 0
        ) ?? null
    },

    historicalPerformanceStatus:
      "NOT_AVAILABLE",

    realizedPerformanceStatus:
      "NOT_AVAILABLE",

    benchmarkStatus:
      "NOT_AVAILABLE"
  };
}

export async function loadAuthorizedRealAnalytics() {
  const accessToken = await getStoredAccessToken();
  const initial = requireRealSession(accessToken);

  const portfolio = await getRealPortfolio({
    broker: "ALL"
  });

  const quoteSnapshot = await loadCanonicalNseQuotes()
    .catch(() => ({
      status: "UNAVAILABLE",
      source: null,
      generatedAt: null,
      quotes: []
    }));

  const currentToken = await getStoredAccessToken();
  const current = requireRealSession(currentToken);

  if (
    currentToken !== accessToken ||
    current.grant !== initial.grant ||
    current.expiry !== initial.expiry
  ) {
    throw new RealReadAuthorizationError(
      "REAL session changed while loading analytics."
    );
  }

  if (!Array.isArray(portfolio?.holdings)) {
    throw new Error("Verified REAL holdings are unavailable.");
  }

  const cash = finite(
    portfolio?.availableCash ??
    portfolio?.summary?.availableCash
  );

  if (cash === null) {
    throw new Error("Verified REAL cash is unavailable.");
  }

  const valuation = overlayCanonicalNseQuotes(
    portfolio.holdings,
    quoteSnapshot
  );

  if (!Array.isArray(valuation?.holdings)) {
    throw new Error("Canonical REAL valuation is unavailable.");
  }

  const holdings = valuation.holdings.map((holding) => {
    const quantity = finite(holding?.quantity);
    const price = finite(
      holding?.marketPrice ??
      holding?.price ??
      holding?.lastPrice
    );

    const marketValue = finite(
      holding?.marketValue ?? holding?.value
    ) ?? (
      quantity !== null && price !== null
        ? quantity * price
        : null
    );

    const investedValue = finite(
      holding?.investedValue ??
      holding?.costValue ??
      holding?.costBasis
    ) ?? (
      quantity !== null &&
      finite(holding?.averageCost ?? holding?.averagePrice) !== null
        ? quantity * finite(holding?.averageCost ?? holding?.averagePrice)
        : null
    );

    return {
      symbol: holding?.symbol || "",
      name: holding?.name || holding?.companyName || "",
      sector: holding?.sector || "Unknown",
      broker: holding?.broker ?? null,
      quantity,
      marketPrice: price,
      marketValue,
      investedValue,
      marketPriceStatus:
        holding?.marketPriceStatus ?? "BROKER_VALUATION",
      marketPriceSource:
        holding?.marketPriceSource ?? null,
      marketPriceUpdatedAt:
        holding?.marketPriceUpdatedAt ?? null,
      gainLoss:
        marketValue !== null && investedValue !== null
          ? money(marketValue - investedValue)
          : null,
      returnPercentage:
        marketValue !== null &&
        investedValue !== null &&
        investedValue > 0
          ? ((marketValue - investedValue) / investedValue) * 100
          : null,
      riskStatus: null,
      contributionPercentage: null
    };
  });

  if (holdings.some((holding) => holding.marketValue === null)) {
    throw new Error("Verified REAL holding valuation is incomplete.");
  }

  const holdingsValue = money(
    holdings.reduce((sum, holding) => sum + holding.marketValue, 0)
  );

  const investedComplete = holdings.every(
    (holding) => holding.investedValue !== null
  );

  const investedValue = investedComplete
    ? money(holdings.reduce(
        (sum, holding) => sum + holding.investedValue,
        0
      ))
    : null;

  const netWorth = money(holdingsValue + cash);

  const normalizedHoldings = holdings.map((holding) => ({
    ...holding,
    allocationPercentage:
      holdingsValue > 0
        ? (holding.marketValue / holdingsValue) * 100
        : null
  }));

  const quotedCount = normalizedHoldings.filter(
    holding =>
      holding.marketPriceStatus === "EOD" ||
      holding.marketPriceStatus === "STALE"
  ).length;

  const staleCount = normalizedHoldings.filter(
    holding => holding.marketPriceStatus === "STALE"
  ).length;

  const marketPriceCoverage = {
    updated: quotedCount,
    total: normalizedHoldings.length,
    brokerValuationCount:
      normalizedHoldings.length - quotedCount,
    staleCount,
    status:
      quotedCount > 0
        ? staleCount > 0
          ? "STALE"
          : "EOD"
        : normalizedHoldings.length > 0
          ? "BROKER_VALUATION"
          : "UNAVAILABLE",
    source:
      quotedCount > 0
        ? quoteSnapshot?.source ?? null
        : normalizedHoldings.length > 0
          ? "BROKER_VALUATION"
          : null,
    marketDate:
      quotedCount > 0
        ? quoteSnapshot?.marketDate ?? null
        : null,
    updatedAt:
      quotedCount > 0
        ? quoteSnapshot?.generatedAt ?? null
        : null
  };

  
  const riskConfiguration =
    await readRealRiskConfiguration();

  const scoringToken =
    await getStoredAccessToken();

  const scoringSession =
    requireRealSession(scoringToken);

  if (
    scoringToken !== accessToken ||
    scoringSession.grant !== initial.grant ||
    scoringSession.expiry !== initial.expiry
  ) {
    throw new RealReadAuthorizationError(
      "REAL session changed while calculating analytics."
    );
  }

  const riskAllocation =
    buildAuthorizedRiskAllocation({
      holdings: normalizedHoldings,
      holdingsValue,
      cash
    });

  let concentration = null;
  let diversification = null;

  if (riskAllocation) {
    const candidateConcentration =
      calculatePortfolioConcentrationFromInputs({
        allocation: riskAllocation,
        configuration: riskConfiguration
      });

    if (
      candidateConcentration &&
      candidateConcentration.status !== "NOT_READY"
    ) {
      const candidateDiversification =
        calculatePortfolioDiversificationFromInputs(
          candidateConcentration
        );

      if (
        candidateDiversification &&
        candidateDiversification.status !== "NOT_READY" &&
        Number.isFinite(candidateDiversification.score) &&
        candidateDiversification.score >= 0 &&
        candidateDiversification.score <= 100
      ) {
        concentration = candidateConcentration;
        diversification = candidateDiversification;
      }
    }
  }


  let stressTests = null;
  let riskAssessment = null;

  if (
    riskAllocation &&
    concentration &&
    diversification &&
    Number.isFinite(diversification.score)
  ) {
    const candidateStress =
      calculatePortfolioStressFromInputs({
        allocation: riskAllocation,
        configuration: riskConfiguration,
        concentration
      });

    const validConcentration =
      Number.isFinite(
        concentration?.summary?.breached
      ) &&
      Number.isFinite(
        concentration?.summary?.warnings
      ) &&
      Number.isFinite(
        concentration?.concentration
          ?.largestHolding?.limit
          ?.usagePercentage
      ) &&
      Number.isFinite(
        concentration?.concentration
          ?.topThreeLimit?.usagePercentage
      ) &&
      Number.isFinite(
        concentration?.sectorConcentration
          ?.largestSector?.limit
          ?.usagePercentage
      );

    const validStress =
      candidateStress &&
      candidateStress.status !== "NOT_READY" &&
      Number.isFinite(
        candidateStress?.summary
          ?.largestLossPercentage
      ) &&
      candidateStress.summary
        .largestLossPercentage >= 0;

    if (validStress) {
      stressTests = candidateStress;
    }

    if (validConcentration && validStress) {
      const diversificationScore =
        diversification.score;

      const concentrationScore =
        calculateConcentrationScore(
          concentration
        );

      const stressScore =
        calculateStressScore(
          candidateStress
        );

      // No independently verified historical
      // risk series is connected at this stage.
      const historicalRiskScore = null;

      const validScore = value =>
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 100;

      if (
        [
          diversificationScore,
          concentrationScore,
          stressScore
        ].every(validScore)
      ) {
        const overallScore =
          calculateOverallRiskScore({
            diversificationScore,
            concentrationScore,
            stressScore,
            historicalRiskScore
          });

        if (validScore(overallScore)) {
          riskAssessment = {
            status: "PARTIAL",

            evidence:
              "AUTHORIZED_REAL_PORTFOLIO",

            score: overallScore,

            grade: getRiskGrade(overallScore),

            components: {
              diversification:
                diversificationScore,

              concentration:
                concentrationScore,

              stressResilience:
                stressScore,

              historicalRisk:
                historicalRiskScore
            },

            historicalRiskStatus:
              "NOT_AVAILABLE",

            stressScenarioStatus:
              "HYPOTHETICAL"
          };
        }
      }
    }
  }

  
  const currentPerformance =
    buildAuthorizedCurrentPerformance({
      holdings: normalizedHoldings,
      holdingsValue,
      investedValue
    });

  let performanceAssessment = null;

  if (currentPerformance) {
    const attribution = {
      status: "PARTIAL",

      contributors:
        currentPerformance.contributors,

      portfolio: {
        returnPercentage:
          currentPerformance.portfolio
            .unrealizedReturnPercentage
      }
    };

    const attributionScore =
      calculateAttributionScore(attribution);

    const validScore = value =>
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 100;

    if (validScore(attributionScore)) {
      const components = {
        returnScore: null,
        consistencyScore: null,
        benchmarkScore: null,
        attributionScore,
        trendScore: null
      };

      const score =
        calculateOverallPerformanceScore(
          components
        );

      if (validScore(score)) {
        performanceAssessment = {
          status: "PARTIAL",

          evidence:
            "AUTHORIZED_REAL_CURRENT_HOLDINGS",

          scope:
            "CURRENT_UNREALIZED_ATTRIBUTION_ONLY",

          score,

          grade:
            getPerformanceGrade(score),

          components,

          availableWeightPercentage: 15,

          unavailableWeightPercentage: 85,

          historicalPerformanceStatus:
            "NOT_AVAILABLE",

          realizedPerformanceStatus:
            "NOT_AVAILABLE",

          benchmarkStatus:
            "NOT_AVAILABLE"
        };
      }
    }
  }

  
  const healthAssessment =
    calculateAuthorizedPortfolioHealthFromInputs({
      portfolio: {
        currency: "KES",
        totalValue: netWorth,
        holdingsValue,
        availableCash: money(cash)
      },

      riskAssessment,

      performanceAssessment
    });

  const finalToken =
    await getStoredAccessToken();

  const finalSession =
    requireRealSession(finalToken);

  if (
    finalToken !== accessToken ||
    finalSession.grant !== initial.grant ||
    finalSession.expiry !== initial.expiry
  ) {
    throw new RealReadAuthorizationError(
      "REAL session changed while calculating risk."
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    marketPriceCoverage,
    status: "PARTIAL",
    message:
      "Verified REAL portfolio figures are available. " +
      "Additional analytics require independently verified evidence.",
    portfolio: {
      currency: "KES",
      totalValue: netWorth,
      netWorth,
      holdingsValue,
      investedValue,
      investedAmount: investedValue,
      availableCash: money(cash),
      holdingsCount: holdings.length,
      totalGainLoss:
        investedValue !== null
          ? money(holdingsValue - investedValue)
          : null
    },
    holdings: normalizedHoldings,

    riskAllocation,

    concentration,

    diversification,

    stressTests,

    riskAssessment,

    currentPerformance,

    performanceAssessment,

    healthAssessment,
    scores: {
      diversification:
        diversification?.score ?? null,

      overall: null,
      risk: riskAssessment?.score ?? null,
      performance: performanceAssessment?.score ?? null,
      rebalancing: null,
      grade: null
    },
    statuses: {
      diversification:
        diversification
          ? "AVAILABLE"
          : "NOT_AVAILABLE",

      risk: riskAssessment
        ? "PARTIAL"
        : "NOT_AVAILABLE",
      performance: performanceAssessment
        ? "PARTIAL"
        : "NOT_AVAILABLE",
      rebalancing: "NOT_AVAILABLE",
      reconciliation: "NOT_AVAILABLE",
      dividends: "NOT_AVAILABLE"
    },
    alerts: [],
    priorities: [],
    summary: { priorities: null },
    broker: null,
    dividends: null,
    rebalancing: null
  };
}
