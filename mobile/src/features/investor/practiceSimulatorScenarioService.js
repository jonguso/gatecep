
/*
 * GateCEP R92B — Practice Simulator Scenario Service.
 *
 * Practice-only planning data.
 * No real broker, funding, holdings mutation or OMS access.
 * In-process admission and serialization only.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  canonicalPracticeOwner,
  createPracticeOwnerBoundStorage
} from "./practiceOwnerBoundStorage";

import {
  admitPracticeMutation
} from "./practiceAdmissionRuntime";

import {
  serializePracticeMutation
} from "./practiceSharedMutationQueue";

const PORTFOLIO_KEY = "practicePortfolio";
const SCENARIO_KEY = "practiceSimulatorScenarios";

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function storageFor(owner) {
  return createPracticeOwnerBoundStorage({
    owner,
    readExactKey: key => AsyncStorage.getItem(key),
    writeExactKey: (key, value) =>
      AsyncStorage.setItem(key, value),
    removeExactKey: key => AsyncStorage.removeItem(key)
  });
}

function parsePortfolio(raw) {
  if (raw == null) {
    fail("PRACTICE_PORTFOLIO_NOT_FOUND");
  }

  let portfolio;

  try {
    portfolio = JSON.parse(raw);
  } catch {
    fail("PRACTICE_PORTFOLIO_INVALID_JSON");
  }

  if (
    !portfolio ||
    typeof portfolio !== "object" ||
    Array.isArray(portfolio) ||
    portfolio.type !== "GATECEP_PRACTICE_PORTFOLIO" ||
    portfolio.status !== "ACTIVE" ||
    !Array.isArray(portfolio.holdings) ||
    typeof portfolio.availableCash !== "number" ||
    !Number.isFinite(portfolio.availableCash) ||
    portfolio.availableCash < 0
  ) {
    fail("PRACTICE_PORTFOLIO_INVALID");
  }

  let portfolioValue = 0;

  for (const holding of portfolio.holdings) {
    if (
      !holding ||
      typeof holding !== "object" ||
      Array.isArray(holding)
    ) {
      fail("PRACTICE_HOLDING_INVALID");
    }

    const rawValue =
      holding.marketValue ?? holding.value ?? 0;

    if (
      typeof rawValue !== "number" ||
      !Number.isFinite(rawValue) ||
      rawValue < 0
    ) {
      fail("PRACTICE_HOLDING_VALUE_INVALID");
    }

    portfolioValue += rawValue;
  }

  if (!Number.isFinite(portfolioValue)) {
    fail("PRACTICE_PORTFOLIO_VALUE_INVALID");
  }

  return {
    holdings: portfolio.holdings,
    cash: portfolio.availableCash,
    portfolioValue,
    startingValue:
      portfolioValue + portfolio.availableCash
  };
}

function parseScenarios(raw) {
  if (raw == null) return [];

  let parsed;

  try {
    parsed = JSON.parse(raw);
  } catch {
    fail("PRACTICE_SCENARIOS_INVALID_JSON");
  }

  if (!Array.isArray(parsed)) {
    fail("PRACTICE_SCENARIOS_INVALID");
  }

  return parsed;
}

function validateScenario(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    typeof value.scenario !== "string" ||
    !value.scenario.trim() ||
    value.scenario.length > 120
  ) {
    fail("PRACTICE_SCENARIO_INVALID");
  }

  const fields = [
    "months",
    "monthly",
    "growthRate",
    "startingValue",
    "projectedTotal",
    "totalContributions",
    "gainLoss"
  ];

  for (const field of fields) {
    if (
      typeof value[field] !== "number" ||
      !Number.isFinite(value[field])
    ) {
      fail("PRACTICE_SCENARIO_INVALID");
    }
  }

  if (
    !Number.isInteger(value.months) ||
    value.months < 1 ||
    value.months > 600 ||
    value.monthly < 0 ||
    value.startingValue < 0 ||
    value.projectedTotal < 0 ||
    value.totalContributions < 0
  ) {
    fail("PRACTICE_SCENARIO_INVALID");
  }

  return Object.fromEntries([
    ["scenario", value.scenario],
    ...fields.map(field => [field, value[field]])
  ]);
}

export function readPracticeSimulatorPortfolio(ownerValue) {
  const owner = canonicalPracticeOwner(ownerValue);

  return admitPracticeMutation(owner, async () => {
    const storage = storageFor(owner);
    const raw = await storage.getItem(PORTFOLIO_KEY);
    const portfolio = parsePortfolio(raw);

    return {
      ...portfolio,
      ownerId: owner,
      portfolioFingerprint: raw
    };
  });
}

export function savePracticeSimulatorScenario(
  ownerValue,
  scenario,
  expectedPortfolioFingerprint
) {
  const owner = canonicalPracticeOwner(ownerValue);
  const validated = validateScenario(scenario);

  if (
    typeof expectedPortfolioFingerprint !== "string" ||
    !expectedPortfolioFingerprint
  ) {
    fail("PRACTICE_PORTFOLIO_SNAPSHOT_REQUIRED");
  }

  return admitPracticeMutation(
    owner,
    () => serializePracticeMutation(owner, async () => {
      const storage = storageFor(owner);

      const currentPortfolioRaw =
        await storage.getItem(PORTFOLIO_KEY);

      const currentPortfolio =
        parsePortfolio(currentPortfolioRaw);

      if (
        currentPortfolioRaw !==
        expectedPortfolioFingerprint ||
        currentPortfolio.startingValue !==
        validated.startingValue
      ) {
        fail("PRACTICE_PORTFOLIO_SNAPSHOT_CHANGED");
      }

      const existing = parseScenarios(
        await storage.getItem(SCENARIO_KEY)
      );

      const next = [{
        ...validated,
        ownerId: owner,
        isPractice: true,
        savedAt: new Date().toISOString()
      }, ...existing];

      await storage.setItem(
        SCENARIO_KEY,
        JSON.stringify(next)
      );

      return next[0];
    })
  );
}
