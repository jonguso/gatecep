import { loadInvestorContext } from "../investor/investorContextStore";
import { loadServerRealInvestorContext, bindCanonicalRealDNA } from "../investor-dna/realDNARuntime";
import { readRealGoalMode, captureRealGoalSession, loadServerRealGoals,
  bindCanonicalRealGoals, rejectRealGoalSession } from "./realGoalDetailsRuntime";
import { loadUnifiedPortfolio } from "../../portfolio/unifiedPortfolioApi";
import { buildSyncStatus } from "../../portfolio/syncStatus";

import {
  loadCanonicalRealAvailableCash
} from "../portfolio-cash/canonicalPortfolioCashService";

import {
  PORTFOLIO_SOURCE_TYPES,
  buildPortfolioSourceCatalog,
  determineDefaultPortfolioSource,
  classifyWealthActivation
} from "../portfolio-source/portfolioSourcePolicy";

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function safeObject(value) {
  return value &&
    typeof value === "object" &&
    !Array.isArray(value)
      ? value
      : {};
}

function clean(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function n(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function adaptUnifiedPortfolioToSources(portfolio = {}) {
  const holdings = safeArray(portfolio?.holdings);
  const cashByAccount = new Map(
    safeArray(portfolio?.cashBalances).map((balance) => [
      String(balance?.broker || "").trim().toUpperCase(),
      n(balance?.cashBalance ?? balance?.availableCash) ?? 0
    ])
  );
  const groups = new Map();

  holdings.forEach((holding) => {
    const sourceType = String(
      holding?.portfolioSource ??
      holding?.source ??
      holding?.origin ??
      ""
    ).toUpperCase();

    const brokerId = clean(holding?.brokerId ?? holding?.broker);
    const brokerAccountId =
      clean(holding?.brokerAccountId ?? holding?.accountId);

    let key;
    let type;
    let name;

    if (brokerId || brokerAccountId) {
      key = brokerAccountId || brokerId || "UNKNOWN";
      type = PORTFOLIO_SOURCE_TYPES.BROKER;
      name =
        clean(holding?.brokerName ?? holding?.broker) ||
        "Broker Account";
    } else if (sourceType.includes("IMPORT")) {
      key = "IMPORTED_PORTFOLIO";
      type = PORTFOLIO_SOURCE_TYPES.IMPORTED;
      name = "Imported Portfolio";
    } else {
      key = "IMPORTED_PORTFOLIO";
      type = PORTFOLIO_SOURCE_TYPES.IMPORTED;
      name = "Imported Portfolio";
    }

    if (!groups.has(key)) {
      groups.set(key, {
        id:
          brokerAccountId ||
          (type === PORTFOLIO_SOURCE_TYPES.IMPORTED
            ? "IMPORTED_PORTFOLIO"
            : key),
        type,
        name,
        brokerId,
        brokerAccountId,
        holdings: [],
        availableCash: cashByAccount.get(String(key).toUpperCase()) ?? 0
      });
    }

    groups.get(key).holdings.push(holding);
  });

  const sources = Array.from(groups.values());

  /* Cash-only verified broker accounts must remain visible and contribute to
   * All Accounts even when they currently hold no securities. */
  safeArray(portfolio?.cashBalances).forEach((balance) => {
    const key = String(balance?.broker || "").trim().toUpperCase();
    if (!key || groups.has(key)) return;
    groups.set(key, {
      id: key,
      type: PORTFOLIO_SOURCE_TYPES.BROKER,
      name: key,
      brokerId: key,
      brokerAccountId: key,
      holdings: [],
      availableCash: n(balance?.cashBalance ?? balance?.availableCash) ?? 0
    });
  });

  const completedSources = Array.from(groups.values());

  if (!sources.length && holdings.length) {
    sources.push({
      id: "IMPORTED_PORTFOLIO",
      type: PORTFOLIO_SOURCE_TYPES.IMPORTED,
      name: "Imported Portfolio",
      holdings,
      availableCash: n(portfolio?.availableCash) ?? 0
    });
  }

  if (sources.length === 1 && sources[0].type === PORTFOLIO_SOURCE_TYPES.IMPORTED) {
    sources[0].availableCash = n(portfolio?.availableCash) ?? 0;
  }

  return completedSources;
}

export function buildInitialInvestorIdentity(investorContext = {}) {
  const dna = safeObject(investorContext?.investorDNA);
  const investor = safeObject(investorContext?.investor);

  return {
    investorDNA: dna,
    goalIntent:
      clean(
        investor?.goal ??
        dna?.goal ??
        investorContext?.profile?.goal
      ),
    investorType:
      clean(investor?.investorType ?? dna?.investorType),
    riskProfile:
      clean(investor?.riskProfile ?? dna?.riskProfile)
  };
}

export function extractCanonicalContributionBehavior(investorContext = {}) {
  const profile = safeObject(investorContext?.profile);
  const stored = safeObject(investorContext?.storedProfile);
  const constraints = {
    ...safeObject(stored?.constraints),
    ...safeObject(profile?.constraints)
  };
  const frequency = clean(
    profile?.contribution ??
    stored?.contribution ??
    constraints?.contribution
  );
  const explicitMonthly = n(
    profile?.monthlyContribution ??
    profile?.contributionAmount ??
    stored?.monthlyContribution ??
    stored?.contributionAmount
  );
  const configuredAmount = n(
    profile?.amount ??
    stored?.amount ??
    constraints?.amount
  );
  const token = String(frequency || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_");

  let monthlyContribution = explicitMonthly;
  let derivation = explicitMonthly !== null
    ? "EXPLICIT_MONTHLY_CONTRIBUTION"
    : "UNAVAILABLE";

  if (monthlyContribution === null && configuredAmount !== null) {
    if (token === "MONTHLY") {
      monthlyContribution = configuredAmount;
      derivation = "PROFILE_MONTHLY_AMOUNT";
    } else if (token === "QUARTERLY") {
      monthlyContribution = configuredAmount / 3;
      derivation = "PROFILE_QUARTERLY_AMOUNT_NORMALIZED";
    } else if (token === "ONE_TIME") {
      monthlyContribution = 0;
      derivation = "PROFILE_ONE_TIME_NOT_RECURRING";
    }
  }

  return {
    frequency: frequency || null,
    configuredAmount,
    monthlyContribution,
    averageMonthlyContribution: monthlyContribution,
    derivation,
    source: "INVESTOR_PROFILE",
    practiceUsed: false
  };
}

function normalizeTrackableGoal(goal) {
  if (!goal || typeof goal !== "object") return null;

  const name = clean(goal?.name ?? goal?.title ?? goal?.goal);
  if (!name) return null;

  const targetAmount = n(
    goal?.targetAmount ?? goal?.targetValue ?? goal?.amount
  );
  const targetDate = clean(goal?.targetDate ?? goal?.date);

  return {
    ...goal,
    id: clean(goal?.id ?? goal?.goalId),
    name,
    targetAmount,
    targetDate,
    currency: clean(goal?.currency) || "KES",
    priority: clean(goal?.priority) || "MEDIUM",
    completeness:
      targetAmount !== null && targetAmount > 0 && targetDate
        ? "PLANNABLE"
        : "PARTIAL",
    source: "INVESTOR_PROFILE"
  };
}

export function extractCanonicalTrackableGoals(investorContext = {}) {
  const profile = safeObject(investorContext?.profile);
  const stored = safeObject(investorContext?.storedProfile);
  const dna = safeObject(investorContext?.investorDNA);

  const candidates = [
    ...safeArray(profile?.goals),
    ...safeArray(stored?.goals),
    ...safeArray(dna?.goals)
  ]
    .map(normalizeTrackableGoal)
    .filter(Boolean);

  const goals = [];

  candidates.forEach((goal) => {
    const key = String(goal?.name || goal?.id || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_");
    const existingIndex = goals.findIndex((item) => item.key === key);
    const score =
      (goal?.targetAmount !== null ? 1 : 0) +
      (goal?.targetDate ? 1 : 0) +
      (goal?.id ? 1 : 0);

    if (existingIndex === -1) {
      goals.push({ key, goal, score });
    } else if (score > goals[existingIndex].score) {
      goals[existingIndex] = { key, goal, score };
    }
  });

  return goals.map((item) => item.goal);
}

export function buildPracticeSandbox(investorContext = {}) {
  const practice = safeObject(investorContext?.practicePortfolio);

  return {
    id: PORTFOLIO_SOURCE_TYPES.PRACTICE,
    type: PORTFOLIO_SOURCE_TYPES.PRACTICE,
    name: "Practice Portfolio",
    holdings: safeArray(practice?.holdings),
    availableCash: n(practice?.availableCash) ?? 0,
    totalValue: n(practice?.totalValue),
    sandboxOnly: true,
    dnaEvidence: false,
    wealthJourneyEvidence: false
  };
}

export async function buildCanonicalRealWealthContext({
  broker = "ALL"
} = {}) {
  const mode = await readRealGoalMode();
  const realSession = mode === "REAL" ? await captureRealGoalSession() : null;
  const [
    investorContext,
    unifiedPortfolio,
    syncStatus,
    canonicalRealCash,
    serverGoals
  ] =
    await Promise.all([
      realSession ? loadServerRealInvestorContext(realSession) : loadInvestorContext(),
      loadUnifiedPortfolio({ broker }),
      buildSyncStatus(),
      loadCanonicalRealAvailableCash(),
      realSession ? loadServerRealGoals(realSession) : Promise.resolve(null)
    ]);

  const identity = buildInitialInvestorIdentity(investorContext);
  const contributionBehavior =
    extractCanonicalContributionBehavior(investorContext);
  const trackableGoals = realSession
    ? serverGoals.map(goal => ({ ...normalizeTrackableGoal(goal), source: "SERVER_REAL_GOALS" }))
    : extractCanonicalTrackableGoals(investorContext);
  const practice = buildPracticeSandbox(investorContext);
  const realSources = adaptUnifiedPortfolioToSources(unifiedPortfolio);

  const catalog = buildPortfolioSourceCatalog({
    realSources,
    practicePortfolio: practice
  });

  /*
   * PC-028S:
   * Canonical real Wealth Journey always uses aggregate All-Accounts cash.
   * Individual account cash is view-scoped and must not replace aggregate
   * real wealth cash.
   */
  const backendAvailableCash = n(unifiedPortfolio?.availableCash);
  const syncedAvailableCash = backendAvailableCash ?? n(canonicalRealCash);

  if (
    catalog?.allAccounts &&
    syncedAvailableCash !== null
  ) {
    catalog.allAccounts.availableCash =
      syncedAvailableCash;

    catalog.allAccounts.totalValue =
      Number(
        catalog.allAccounts.holdingsValue ||
        0
      ) +
      syncedAvailableCash;
  }

  const activation = classifyWealthActivation(catalog);
  const defaultSourceId = determineDefaultPortfolioSource(catalog);

  if (realSession) await captureRealGoalSession(realSession);
  else if (await readRealGoalMode() === "REAL") rejectRealGoalSession();

  const investor = {
      firstName: investorContext?.identity?.firstName || null,
      lastName: investorContext?.identity?.lastName || null,
      investorDNA: identity?.investorDNA || {},
      goalIntent: identity?.goalIntent || null,
      goals: trackableGoals,
      investorType: identity?.investorType || null,
      riskProfile: identity?.riskProfile || null
  };
  if (realSession) {
    bindCanonicalRealGoals(investor, realSession, trackableGoals);
    bindCanonicalRealDNA(investor, realSession, investorContext);
  }
  return {
    generatedAt: new Date().toISOString(),
    investor,

    contributionBehavior,

    portfolioSources: catalog,
    defaultPortfolioSourceId: defaultSourceId,
    wealthActivation: activation,
    syncStatus,

    safeguards: {
      practiceIncludedInAllAccounts: false,
      practiceUsedForDNA: false,
      practiceUsedForWealthJourney: false,
      initialDNAReplacedByUpload: false,
      actualDataReconcilesAgainstInitialDNA: true
    }
  };
}
