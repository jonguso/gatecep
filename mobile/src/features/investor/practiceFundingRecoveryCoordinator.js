/*
 * GateCEP — C78CH-R8E1F2
 *
 * Owner-bound Practice funding recovery coordinator.
 *
 * Virtual Practice funds only.
 * No real broker cash, uploads, FIFO or execution.
 *
 * Storage transactions are deliberately sequential.
 * Never nest withPracticeTransactionStorage calls.
 */

import {
  readPendingPracticeFundingIntent,
  reservePendingPracticeFundingIntent,
  clearPendingPracticeFundingIntent
} from "./practicePendingFundingIntentService";

import {
  inspectAndRecoverPracticeFunding,
  applyPracticeFunding
} from "./practiceFundingTransactionService";

import {
  withPracticeTransactionStorage
} from "./practiceTransactionStorage";

function fail(code) {
  throw new Error(code);
}

function cents(value) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isSafeInteger(Math.round(value * 100)) ||
    Math.abs(
      value * 100 - Math.round(value * 100)
    ) > 1e-7
  ) {
    fail("INVALID_PRACTICE_FUNDING_AMOUNT");
  }

  return Math.round(value * 100);
}

function fingerprint(intent) {
  return `${intent.type}:${cents(intent.amount)}`;
}

function expectedEvent(operationId, marker) {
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

async function verifyCompletedIntent(owner, intent) {
  return withPracticeTransactionStorage(
    owner,
    async storage => {
      const rawPortfolio =
        await storage.getItem("practicePortfolio");

      const rawHistory =
        await storage.getItem("practiceFundingEvents");

      if (rawPortfolio === null) {
        fail("PRACTICE_PORTFOLIO_REQUIRED");
      }

      let portfolio;
      let history;

      try {
        portfolio = JSON.parse(rawPortfolio);
        history =
          rawHistory === null
            ? []
            : JSON.parse(rawHistory);
      } catch {
        fail("INVALID_PRACTICE_FUNDING_EVIDENCE");
      }

      if (
        !portfolio ||
        portfolio.status !== "ACTIVE" ||
        !Array.isArray(history)
      ) {
        fail("INVALID_PRACTICE_FUNDING_EVIDENCE");
      }

      const marker =
        portfolio.practiceOperations?.[intent.operationId];

      if (!marker) {
        return null;
      }

      if (
        marker.kind !== "PRACTICE_FUNDING" ||
        marker.type !== intent.type ||
        marker.fingerprint !== fingerprint(intent) ||
        cents(marker.amount) !== cents(intent.amount)
      ) {
        fail("PRACTICE_OPERATION_CONFLICT");
      }

      const event = expectedEvent(
        intent.operationId,
        marker
      );

      const matches = history.filter(
        item =>
          item?.id === event.id ||
          item?.operationId === intent.operationId
      );

      if (matches.length !== 1) {
        fail("PRACTICE_FUNDING_EVIDENCE_INCOMPLETE");
      }

      if (
        JSON.stringify(matches[0]) !==
        JSON.stringify(event)
      ) {
        fail("PRACTICE_EVIDENCE_CONFLICT");
      }

      return {
        operationId: intent.operationId,
        availableCash: marker.availableCashAfter,
        event
      };
    }
  );
}

export async function recoverPendingPracticeFunding(owner) {
  const pending =
    await readPendingPracticeFundingIntent(owner);

  const recovery =
    await inspectAndRecoverPracticeFunding(owner);

  if (!pending) {
    return {
      pending: false,
      availableCash: recovery.availableCash,
      recoveredCount: recovery.recoveredCount
    };
  }

  const completed =
    await verifyCompletedIntent(owner, pending);

  if (!completed) {
    return {
      pending: true,
      requiresRetry: true,
      intent: pending,
      availableCash: recovery.availableCash
    };
  }

  await clearPendingPracticeFundingIntent(
    owner,
    pending
  );

  return {
    pending: false,
    recovered: true,
    ...completed
  };
}

export async function submitPracticeFundingWithRecovery({
  owner,
  operationId,
  type,
  amount
}) {
  const existing =
    await readPendingPracticeFundingIntent(owner);

  if (existing) {
    fail("PRACTICE_PENDING_FUNDING_REQUIRES_RECOVERY");
  }

  const intent =
    await reservePendingPracticeFundingIntent(
      owner,
      { operationId, type, amount }
    );

  if (intent.alreadyReserved === true) {
    fail("PRACTICE_PENDING_FUNDING_ALREADY_RESERVED");
  }

  await inspectAndRecoverPracticeFunding(owner);

  const result = await applyPracticeFunding({
    owner,
    operationId: intent.operationId,
    type: intent.type,
    amount: intent.amount
  });

  const completed =
    await verifyCompletedIntent(owner, intent);

  if (!completed) {
    fail("PRACTICE_FUNDING_COMPLETION_NOT_VERIFIED");
  }

  await clearPendingPracticeFundingIntent(
    owner,
    intent
  );

  return {
    ...result,
    verified: true
  };
}

export async function retryPendingPracticeFunding(owner) {
  const pending =
    await readPendingPracticeFundingIntent(owner);

  if (!pending) {
    fail("PRACTICE_PENDING_FUNDING_NOT_FOUND");
  }

  await inspectAndRecoverPracticeFunding(owner);

  const completedBeforeRetry =
    await verifyCompletedIntent(owner, pending);

  if (completedBeforeRetry) {
    await clearPendingPracticeFundingIntent(
      owner,
      pending
    );

    return {
      ...completedBeforeRetry,
      alreadyApplied: true,
      verified: true
    };
  }

  const result = await applyPracticeFunding({
    owner,
    operationId: pending.operationId,
    type: pending.type,
    amount: pending.amount
  });

  const completed =
    await verifyCompletedIntent(owner, pending);

  if (!completed) {
    fail("PRACTICE_FUNDING_COMPLETION_NOT_VERIFIED");
  }

  await clearPendingPracticeFundingIntent(
    owner,
    pending
  );

  return {
    ...result,
    verified: true
  };
}
