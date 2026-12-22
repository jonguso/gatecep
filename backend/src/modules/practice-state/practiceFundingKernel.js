/*
 * GateCEP owner-bound Practice funding transaction service.
 * C78CH-R8C2
 *
 * Virtual funds only. No broker, real cash, FIFO, uploads,
 * or real execution evidence.
 */

// Dependency-injected copy of the existing simulation funding rules.
export function createPracticeFundingKernel(withPracticePortfolioTransaction, clock = () => new Date()) {

const TYPES = new Set([
  "PRACTICE_DEPOSIT",
  "PRACTICE_WITHDRAWAL"
]);

function fail(code) {
  throw new Error(code);
}

function cents(value) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isSafeInteger(Math.round(value * 100))
  ) {
    fail("INVALID_PRACTICE_CASH");
  }

  return Math.round(value * 100);
}

function readHistory(raw) {
  if (raw == null) return [];

  let parsed;

  try {
    parsed = JSON.parse(raw);
  } catch {
    fail("INVALID_PRACTICE_FUNDING_HISTORY");
  }

  if (!Array.isArray(parsed)) {
    fail("INVALID_PRACTICE_FUNDING_HISTORY");
  }

  return parsed;
}

function fingerprint(type, amountCents) {
  return `${type}:${amountCents}`;
}

function fundingEvent(operationId, marker) {
  return {
    id: `practice-funding-${operationId}`,
    operationId,
    operationFingerprint: marker.fingerprint,
    type: marker.type,
    amount: marker.amount,
    previousAvailableCash: marker.previousAvailableCash,
    availableCashAfter: marker.availableCashAfter,
    source: "GATECEP_PRACTICE_FUNDS",
    isPractice: true,
    affectsRealCash: false,
    createdAt: marker.appliedAt
  };
}

function validateFundingMarker(operationId, marker) {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(operationId) ||
    !marker ||
    typeof marker !== "object" ||
    Array.isArray(marker) ||
    marker.kind !== "PRACTICE_FUNDING" ||
    !TYPES.has(marker.type) ||
    typeof marker.appliedAt !== "string" ||
    !Number.isFinite(Date.parse(marker.appliedAt))
  ) {
    fail("INVALID_PRACTICE_FUNDING_MARKER");
  }

  const amount = cents(marker.amount);
  const before = cents(marker.previousAvailableCash);
  const after = cents(marker.availableCashAfter);

  if (
    amount <= 0 ||
    marker.fingerprint !== fingerprint(marker.type, amount) ||
    (
      marker.type === "PRACTICE_DEPOSIT"
        ? before + amount !== after
        : before - amount !== after
    )
  ) {
    fail("INVALID_PRACTICE_FUNDING_MARKER");
  }
}

async function inspectAndRecoverPracticeFunding(owner) {
  return withPracticePortfolioTransaction(
    owner,
    async ({ portfolio, storage }) => {
      if (
        !portfolio ||
        portfolio.status !== "ACTIVE"
      ) {
        fail("PRACTICE_PORTFOLIO_REQUIRED");
      }

      const operations = portfolio.practiceOperations || {};
      const history = readHistory(
        await storage.getItem("practiceFundingEvents")
      );

      const repaired = [];
      const known = [...history];

      for (const [operationId, marker] of Object.entries(operations)) {
        if (marker?.kind !== "PRACTICE_FUNDING") {
          continue;
        }

        validateFundingMarker(operationId, marker);

        const event = fundingEvent(operationId, marker);

        const matches = known.filter(
          item =>
            item?.id === event.id ||
            item?.operationId === operationId
        );

        if (matches.length > 1) {
          fail("DUPLICATE_PRACTICE_FUNDING_EVIDENCE");
        }

        if (matches.length === 1) {
          if (
            JSON.stringify(matches[0]) !==
            JSON.stringify(event)
          ) {
            fail("PRACTICE_EVIDENCE_CONFLICT");
          }

          continue;
        }

        known.unshift(event);
        repaired.push(operationId);
      }

      if (repaired.length > 0) {
        await storage.setItem(
          "practiceFundingEvents",
          JSON.stringify(known)
        );
      }

      return {
        availableCash: portfolio.availableCash,
        recoveredCount: repaired.length,
        recoveredOperationIds: repaired
      };
    }
  );
}

async function applyPracticeFunding({
  owner,
  operationId,
  type,
  amount
}) {
  if (
    typeof operationId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(
      operationId
    )
  ) {
    fail("INVALID_PRACTICE_OPERATION_ID");
  }

  if (!TYPES.has(type)) {
    fail("INVALID_PRACTICE_FUNDING_TYPE");
  }

  const amountCents = cents(amount);

  if (amountCents <= 0) {
    fail("INVALID_PRACTICE_FUNDING_AMOUNT");
  }

  const fixedFingerprint =
    fingerprint(type, amountCents);

  return withPracticePortfolioTransaction(
    owner,
    async ({ portfolio, storage, savePortfolio }) => {
      if (
        !portfolio ||
        portfolio.status !== "ACTIVE"
      ) {
        fail("PRACTICE_PORTFOLIO_REQUIRED");
      }

      const operations =
        portfolio.practiceOperations || {};

      const existing =
        Object.prototype.hasOwnProperty.call(
          operations,
          operationId
        )
          ? operations[operationId]
          : null;

      const history = readHistory(
        await storage.getItem(
          "practiceFundingEvents"
        )
      );

      let marker;

      if (existing) {
        if (
          existing.kind !== "PRACTICE_FUNDING" ||
          existing.fingerprint !== fixedFingerprint
        ) {
          fail("PRACTICE_OPERATION_CONFLICT");
        }

        marker = existing;
      } else {
        const before = cents(
          portfolio.availableCash
        );

        if (
          type === "PRACTICE_WITHDRAWAL" &&
          amountCents > before
        ) {
          fail("INSUFFICIENT_PRACTICE_CASH");
        }

        const after =
          type === "PRACTICE_DEPOSIT"
            ? before + amountCents
            : before - amountCents;

        if (!Number.isSafeInteger(after)) {
          fail("INVALID_PRACTICE_CASH");
        }

        const revision =
          portfolio.practiceRevision ?? 0;

        if (
          !Number.isSafeInteger(revision) ||
          revision < 0 ||
          revision >= Number.MAX_SAFE_INTEGER
        ) {
          fail("INVALID_PRACTICE_REVISION");
        }

        marker = {
          kind: "PRACTICE_FUNDING",
          fingerprint: fixedFingerprint,
          type,
          amount: amountCents / 100,
          previousAvailableCash: before / 100,
          availableCashAfter: after / 100,
          appliedAt: clock().toISOString()
        };

        await savePortfolio({
          ...portfolio,
          availableCash: after / 100,
          lastActivityType: type,
          lastPracticeFundingAt: marker.appliedAt,
          practiceRevision: revision + 1,
          practiceOperations: {
            ...operations,
            [operationId]: marker
          }
        });
      }

      const id =
        `practice-funding-${operationId}`;

      const matches = history.filter(
        item =>
          item?.id === id ||
          item?.operationId === operationId
      );

      if (matches.length > 1) {
        fail("DUPLICATE_PRACTICE_FUNDING_EVIDENCE");
      }

      const event = {
        id,
        operationId,
        operationFingerprint:
          marker.fingerprint,
        type: marker.type,
        amount: marker.amount,
        previousAvailableCash:
          marker.previousAvailableCash,
        availableCashAfter:
          marker.availableCashAfter,
        source: "GATECEP_PRACTICE_FUNDS",
        isPractice: true,
        affectsRealCash: false,
        createdAt: marker.appliedAt
      };

      if (matches.length === 1) {
        if (
          JSON.stringify(matches[0]) !==
          JSON.stringify(event)
        ) {
          fail("PRACTICE_EVIDENCE_CONFLICT");
        }
      } else {
        await storage.setItem(
          "practiceFundingEvents",
          JSON.stringify([
            event,
            ...history
          ])
        );
      }

      return {
        operationId,
        availableCash:
          marker.availableCashAfter,
        alreadyApplied: Boolean(existing),
        event
      };
    }
  );
}

return Object.freeze({ inspectAndRecoverPracticeFunding, applyPracticeFunding });
}
