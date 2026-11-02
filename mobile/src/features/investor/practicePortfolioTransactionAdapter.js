/*
 * GateCEP — C78CH-R6T
 *
 * Isolated practice portfolio transaction adapter.
 *
 * No business writer is automatically connected.
 * No legacy migration or guest fallback.
 * No real broker storage access.
 *
 * The supplied transaction capability is already
 * admitted, owner-bound, and serialized.
 */

import {
  withPracticeTransactionStorage
} from "./practiceTransactionStorage";

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function isRecord(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function parsePortfolio(raw) {
  if (raw === null) {
    fail("PRACTICE_PORTFOLIO_NOT_FOUND");
  }

  let portfolio;

  try {
    portfolio = JSON.parse(raw);
  } catch {
    fail("PRACTICE_PORTFOLIO_INVALID_JSON");
  }

  if (
    !isRecord(portfolio) ||
    !Array.isArray(portfolio.holdings) ||
    typeof portfolio.availableCash !== "number" ||
    !Number.isFinite(portfolio.availableCash) ||
    portfolio.availableCash < 0
  ) {
    fail("PRACTICE_PORTFOLIO_INVALID");
  }

  if (
    portfolio.practiceSettlements !== undefined &&
    !isRecord(portfolio.practiceSettlements)
  ) {
    fail("PRACTICE_SETTLEMENT_MARKERS_INVALID");
  }

  if (
    portfolio.practiceOperations !== undefined &&
    !isRecord(portfolio.practiceOperations)
  ) {
    fail("PRACTICE_OPERATION_MARKERS_INVALID");
  }

  return portfolio;
}



function validateJsonValue(value, seen = new Set()) {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      fail("PRACTICE_NONFINITE_VALUE");
    }
    return;
  }

  if (typeof value !== "object") {
    fail("PRACTICE_NON_JSON_VALUE");
  }

  if (seen.has(value)) {
    fail("PRACTICE_CIRCULAR_VALUE");
  }

  if (!Array.isArray(value)) {
    const prototype = Object.getPrototypeOf(value);

    if (
      prototype !== null &&
      (
        Object.getPrototypeOf(prototype) !== null ||
        Object.prototype.toString.call(value) !==
          "[object Object]"
      )
    ) {
      fail("PRACTICE_NON_PLAIN_OBJECT");
    }
  }

  seen.add(value);

  for (const property of Reflect.ownKeys(value)) {
    if (typeof property === "symbol") {
      fail("PRACTICE_UNSAFE_PROPERTY");
    }

    if (
      property === "__proto__" ||
      property === "constructor" ||
      property === "prototype"
    ) {
      fail("PRACTICE_UNSAFE_PROPERTY");
    }

    if (Array.isArray(value) && property === "length") {
      continue;
    }

    const descriptor =
      Object.getOwnPropertyDescriptor(value, property);

    if (
      !descriptor ||
      !descriptor.enumerable ||
      !Object.prototype.hasOwnProperty.call(
        descriptor,
        "value"
      )
    ) {
      fail("PRACTICE_UNSAFE_PROPERTY_DESCRIPTOR");
    }

    validateJsonValue(descriptor.value, seen);
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(value, i)) {
        fail("PRACTICE_SPARSE_ARRAY");
      }
    }
  }

  seen.delete(value);
}

function equalJsonValue(left, right) {
  if (left === right) {
    return true;
  }

  if (
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object"
  ) {
    return false;
  }

  if (Array.isArray(left) !== Array.isArray(right)) {
    return false;
  }

  if (Array.isArray(left)) {
    return (
      left.length === right.length &&
      left.every(
        (item, index) =>
          equalJsonValue(item, right[index])
      )
    );
  }

  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every(
    key =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      equalJsonValue(left[key], right[key])
  );
}

function validateHoldings(portfolio) {
  for (const holding of portfolio.holdings) {
    if (!isRecord(holding)) {
      fail("PRACTICE_HOLDING_INVALID");
    }

    for (const field of ["quantity", "qty"]) {
      if (
        Object.prototype.hasOwnProperty.call(holding, field) &&
        (
          typeof holding[field] !== "number" ||
          !Number.isFinite(holding[field]) ||
          holding[field] < 0
        )
      ) {
        fail("PRACTICE_HOLDING_QUANTITY_INVALID");
      }
    }
  }
}

function preserveMarkers(previous, next, field) {
  const existing = previous[field];

  if (existing === undefined) {
    return;
  }

  if (!isRecord(next[field])) {
    fail("PRACTICE_EVIDENCE_MARKERS_REMOVED");
  }

  for (const key of Object.keys(existing)) {
    if (
      !Object.prototype.hasOwnProperty.call(next[field], key) ||
      !equalJsonValue(
        next[field][key],
        existing[key]
      )
    ) {
      fail("PRACTICE_EVIDENCE_MARKERS_CHANGED");
    }
  }
}

function validatePortfolioTransition(previous, next) {
  validateHoldings(next);

  preserveMarkers(
    previous,
    next,
    "practiceSettlements"
  );

  preserveMarkers(
    previous,
    next,
    "practiceOperations"
  );

  if (
    Object.prototype.hasOwnProperty.call(
      previous,
      "practiceRevision"
    )
  ) {
    if (
      typeof previous.practiceRevision !== "number" ||
      !Number.isSafeInteger(previous.practiceRevision) ||
      previous.practiceRevision < 0 ||
      typeof next.practiceRevision !== "number" ||
      !Number.isSafeInteger(next.practiceRevision) ||
      next.practiceRevision < previous.practiceRevision
    ) {
      fail("PRACTICE_REVISION_ROLLBACK");
    }
  }
}

function assertSafePortfolio(portfolio) {
  if (!isRecord(portfolio)) {
    fail("PRACTICE_PORTFOLIO_INVALID");
  }

  validateJsonValue(portfolio);

  const encoded = JSON.stringify(portfolio);

  const parsed = parsePortfolio(encoded);

  validateHoldings(parsed);

  return parsed;
}

export function withPracticePortfolioTransaction(
  owner,
  work
) {
  if (typeof work !== "function") {
    fail("PRACTICE_WORK_REQUIRED");
  }

  return withPracticeTransactionStorage(
    owner,
    async storage => {
      const current = parsePortfolio(
        await storage.getItem("practicePortfolio")
      );

      const original = JSON.stringify(current);

      let saved = false;

      const capability = Object.freeze({
        owner: storage.owner,

        get portfolio() {
          return JSON.parse(original);
        },

        storage,

        async savePortfolio(nextPortfolio) {
          if (saved) {
            fail("PRACTICE_PORTFOLIO_ALREADY_SAVED");
          }

          const next =
            assertSafePortfolio(nextPortfolio);

          validatePortfolioTransition(
            JSON.parse(original),
            next
          );

          saved = true;

          await storage.setItem(
            "practicePortfolio",
            JSON.stringify(next)
          );

          return next;
        }
      });

      return work(capability);
    }
  );
}
