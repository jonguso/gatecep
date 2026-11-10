/*
 * GateCEP — C78CH-R8E1C
 *
 * Durable owner-bound pending Practice funding intent.
 *
 * No real broker access.
 * No cash mutation.
 * No upload or FIFO integration.
 */

import {
  withPracticeTransactionStorage
} from "./practiceTransactionStorage";

const KEY = "practicePendingFundingIntent";

const TYPES = new Set([
  "PRACTICE_DEPOSIT",
  "PRACTICE_WITHDRAWAL"
]);

function fail(code) {
  throw new Error(code);
}

function validate(intent) {
  if (
    !intent ||
    typeof intent !== "object" ||
    Array.isArray(intent) ||
    typeof intent.operationId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(
      intent.operationId
    ) ||
    !TYPES.has(intent.type) ||
    typeof intent.amount !== "number" ||
    !Number.isFinite(intent.amount) ||
    intent.amount <= 0 ||
    Math.round(intent.amount * 100) <= 0 ||
    !Number.isSafeInteger(
      Math.round(intent.amount * 100)
    ) ||
    Math.abs(
      intent.amount * 100 -
      Math.round(intent.amount * 100)
    ) > 1e-7
  ) {
    fail("INVALID_PRACTICE_PENDING_FUNDING_INTENT");
  }

  return {
    operationId: intent.operationId,
    type: intent.type,
    amount: Math.round(intent.amount * 100) / 100
  };
}

function parse(raw) {
  if (raw === null) return null;

  let value;

  try {
    value = JSON.parse(raw);
  } catch {
    fail("INVALID_PRACTICE_PENDING_FUNDING_JSON");
  }

  return validate(value);
}

function same(left, right) {
  return (
    left.operationId === right.operationId &&
    left.type === right.type &&
    left.amount === right.amount
  );
}

export function readPendingPracticeFundingIntent(owner) {
  return withPracticeTransactionStorage(
    owner,
    async storage =>
      parse(await storage.getItem(KEY))
  );
}

export function reservePendingPracticeFundingIntent(
  owner,
  requested
) {
  const intent = validate(requested);

  return withPracticeTransactionStorage(
    owner,
    async storage => {
      const existing = parse(
        await storage.getItem(KEY)
      );

      if (existing) {
        if (!same(existing, intent)) {
          fail("PRACTICE_PENDING_FUNDING_CONFLICT");
        }

        return {
          ...existing,
          alreadyReserved: true
        };
      }

      await storage.setItem(
        KEY,
        JSON.stringify(intent)
      );

      return {
        ...intent,
        alreadyReserved: false
      };
    }
  );
}

export function clearPendingPracticeFundingIntent(
  owner,
  expected
) {
  const intent = validate(expected);

  return withPracticeTransactionStorage(
    owner,
    async storage => {
      const existing = parse(
        await storage.getItem(KEY)
      );

      if (!existing) {
        return {
          cleared: false
        };
      }

      if (!same(existing, intent)) {
        fail("PRACTICE_PENDING_FUNDING_CONFLICT");
      }

      await storage.removeItem(KEY);

      return {
        cleared: true
      };
    }
  );
}
