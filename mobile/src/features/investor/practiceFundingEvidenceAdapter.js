/*
 * GateCEP Practice Funding Evidence Adapter
 *
 * C77O — Isolated implementation.
 *
 * No real cash, broker orders, or canonical
 * investor transaction history access.
 *
 * Storage and identity are injected.
 *
 * Per-owner serialization protects operations
 * within this adapter instance only.
 *
 * Cross-runtime atomicity is not guaranteed.
 */

const queues = new Map();

function canonicalOwner(value) {
  const owner = String(value ?? "")
    .trim()
    .toLowerCase();

  if (
    !owner ||
    owner === "guest" ||
    owner === "null" ||
    owner === "undefined" ||
    /[:\x00-\x1f\x7f]/.test(owner)
  ) {
    throw new Error(
      "INVALID_PRACTICE_EVIDENCE_OWNER"
    );
  }

  return owner;
}

function requiredString(value, name) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(name);
  }

  return value.trim();
}

function serialize(owner, work) {
  const previous =
    queues.get(owner) || Promise.resolve();

  const task = previous
    .catch(() => {})
    .then(work);

  const settled = task.catch(() => {});

  queues.set(owner, settled);

  settled.finally(() => {
    if (queues.get(owner) === settled) {
      queues.delete(owner);
    }
  });

  return task;
}

function assertFundingEvidence(evidence) {
  if (
    !evidence ||
    typeof evidence !== "object" ||
    Array.isArray(evidence)
  ) {
    throw new Error(
      "INVALID_PRACTICE_FUNDING_EVIDENCE"
    );
  }

  if (
    evidence.type !== "PRACTICE_DEPOSIT" &&
    evidence.type !== "PRACTICE_WITHDRAWAL"
  ) {
    throw new Error(
      "INVALID_PRACTICE_FUNDING_TYPE"
    );
  }

  for (const field of [
    "amount",
    "previousAvailableCash",
    "availableCashAfter"
  ]) {
    if (
      typeof evidence[field] !== "number" ||
      !Number.isFinite(evidence[field])
    ) {
      throw new Error(
        `INVALID_PRACTICE_FUNDING_${field}`
      );
    }
  }

  if (evidence.amount <= 0) {
    throw new Error(
      "INVALID_PRACTICE_FUNDING_AMOUNT"
    );
  }

  const expected =
    evidence.type === "PRACTICE_DEPOSIT"
      ? evidence.previousAvailableCash +
        evidence.amount
      : evidence.previousAvailableCash -
        evidence.amount;

  if (
    Math.round(expected * 100) !==
    Math.round(evidence.availableCashAfter * 100)
  ) {
    throw new Error(
      "PRACTICE_FUNDING_BALANCE_MISMATCH"
    );
  }

  if (evidence.availableCashAfter < 0) {
    throw new Error(
      "NEGATIVE_PRACTICE_FUNDING_BALANCE"
    );
  }
}

export function createPracticeFundingEvidenceAdapter({
  getAuthenticatedOwner,
  getItem,
  setItem
} = {}) {
  if (
    typeof getAuthenticatedOwner !== "function" ||
    typeof getItem !== "function" ||
    typeof setItem !== "function"
  ) {
    throw new Error(
      "INVALID_PRACTICE_EVIDENCE_DEPENDENCIES"
    );
  }

  async function assertOwner(owner) {
    const active = canonicalOwner(
      await getAuthenticatedOwner()
    );

    if (active !== owner) {
      throw new Error(
        "PRACTICE_OWNER_CHANGED"
      );
    }
  }

  return {
    async writeEvidence(
      ownerValue,
      marker,
      evidence
    ) {
      const owner =
        canonicalOwner(ownerValue);

      const operationId =
        requiredString(
          marker?.operationId,
          "INVALID_PRACTICE_OPERATION_ID"
        );

      if (
        !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(
          operationId
        )
      ) {
        throw new Error(
          "INVALID_PRACTICE_OPERATION_ID"
        );
      }

      const fingerprint =
        requiredString(
          marker?.fingerprint,
          "INVALID_PRACTICE_FINGERPRINT"
        );

      const appliedAt =
        requiredString(
          marker?.appliedAt,
          "INVALID_PRACTICE_APPLIED_AT"
        );

      assertFundingEvidence(evidence);

      await assertOwner(owner);

      return serialize(owner, async () => {
        await assertOwner(owner);

        const key =
          `gatecep:${owner}:practiceFundingEvents`;

        const raw = await getItem(key);

        let history = [];

        if (raw !== null && raw !== undefined) {
          try {
            history = JSON.parse(raw);
          } catch {
            throw new Error(
              "INVALID_PRACTICE_FUNDING_HISTORY"
            );
          }

          if (!Array.isArray(history)) {
            throw new Error(
              "INVALID_PRACTICE_FUNDING_HISTORY"
            );
          }
        }

        const id =
          `practice-funding-${operationId}`;

        const matches = history.filter(
          item => item?.id === id ||
            item?.operationId === operationId
        );

        if (matches.length > 1) {
          throw new Error(
            "DUPLICATE_PRACTICE_FUNDING_EVIDENCE"
          );
        }

        if (matches.length === 1) {
          const existing = matches[0];

          if (
            existing.id !== id ||
            existing.operationId !== operationId ||
            existing.operationFingerprint !==
              fingerprint ||
            existing.type !== evidence.type ||
            existing.amount !== evidence.amount ||
            existing.previousAvailableCash !==
              evidence.previousAvailableCash ||
            existing.availableCashAfter !==
              evidence.availableCashAfter ||
            existing.createdAt !== appliedAt ||
            existing.source !==
              "GATECEP_PRACTICE_FUNDS" ||
            existing.isPractice !== true ||
            existing.affectsRealCash !== false
          ) {
            throw new Error(
              "PRACTICE_EVIDENCE_CONFLICT"
            );
          }

          await assertOwner(owner);

          return {
            alreadyWritten: true,
            event: existing
          };
        }

        const event = {
          id,
          type: evidence.type,
          amount: evidence.amount,
          previousAvailableCash:
            evidence.previousAvailableCash,
          availableCashAfter:
            evidence.availableCashAfter,
          source: "GATECEP_PRACTICE_FUNDS",
          isPractice: true,
          affectsRealCash: false,
          createdAt: appliedAt,
          operationId,
          operationFingerprint: fingerprint
        };

        await assertOwner(owner);

        await setItem(
          key,
          JSON.stringify([
            event,
            ...history
          ])
        );

        await assertOwner(owner);

        return {
          alreadyWritten: false,
          event
        };
      });
    }
  };
}
