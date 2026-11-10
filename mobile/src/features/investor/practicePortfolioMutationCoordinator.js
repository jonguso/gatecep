/*
 * GateCEP Practice Portfolio Mutation Coordinator
 *
 * Standalone implementation.
 *
 * No production storage dependency.
 * No business-writer integration.
 *
 * Storage operations are injected by the caller.
 */

import { serializePracticeMutation } from "./practiceSharedMutationQueue.js";



function clonePracticePortfolio(value) {
  // Practice portfolios are persisted as JSON.
  // Reject values that cannot be represented safely.
  const seen = new WeakSet();

  function validate(item) {
    if (
      item === null ||
      typeof item === "string" ||
      typeof item === "boolean"
    ) {
      return;
    }

    if (typeof item === "number") {
      if (!Number.isFinite(item)) {
        throw new Error(
          "INVALID_PRACTICE_SNAPSHOT_NUMBER"
        );
      }
      return;
    }

    if (
      !item ||
      typeof item !== "object" ||
      (
        !Array.isArray(item) &&
        Object.getPrototypeOf(item) !==
          Object.prototype &&
        Object.getPrototypeOf(item) !== null
      )
    ) {
      throw new Error(
        "INVALID_PRACTICE_SNAPSHOT_TYPE"
      );
    }

    if (seen.has(item)) {
      throw new Error(
        "INVALID_PRACTICE_SNAPSHOT_CYCLE"
      );
    }

    seen.add(item);

    for (const key of Reflect.ownKeys(item)) {
      if (
        typeof key !== "string" ||
        key === "__proto__" ||
        key === "constructor" ||
        key === "prototype"
      ) {
        throw new Error(
          "INVALID_PRACTICE_SNAPSHOT_PROPERTY"
        );
      }

      const descriptor =
        Object.getOwnPropertyDescriptor(item, key);

      const arrayItem = Array.isArray(item);

      const isArrayLength =
        arrayItem &&
        key === "length" &&
        descriptor?.enumerable === false &&
        descriptor?.configurable === false &&
        descriptor?.writable === true &&
        Object.prototype.hasOwnProperty.call(
          descriptor,
          "value"
        ) &&
        Number.isSafeInteger(descriptor.value) &&
        descriptor.value >= 0;

      const isArrayIndex =
        arrayItem &&
        /^(0|[1-9][0-9]*)$/.test(key) &&
        Number(key) < item.length &&
        descriptor?.enumerable === true;

      if (
        !descriptor ||
        (
          arrayItem &&
          !isArrayLength &&
          !isArrayIndex
        ) ||
        (
          !descriptor.enumerable &&
          !isArrayLength
        ) ||
        !Object.prototype.hasOwnProperty.call(
          descriptor,
          "value"
        )
      ) {
        throw new Error(
          "INVALID_PRACTICE_SNAPSHOT_PROPERTY"
        );
      }

      if (isArrayLength) {
        const ownKeys = Reflect.ownKeys(item);

        if (
          ownKeys.length !==
          descriptor.value + 1
        ) {
          throw new Error(
            "INVALID_PRACTICE_SNAPSHOT_SPARSE_ARRAY"
          );
        }
      }

      validate(descriptor.value);
    }

    seen.delete(item);
  }

  validate(value);

  return JSON.parse(JSON.stringify(value));
}

const ALLOWED_PATCH_FIELDS = new Set([
  "availableCash"
]);

const PROTECTED_FIELDS = new Set([
  "practiceSettlements",
  "practiceOperations",
  "practiceRevision"
]);

function canonicalOwner(value) {
  const owner = String(value ?? "")
    .trim()
    .toLowerCase();

  if (!/^[a-z0-9_-]+$/.test(owner)) {
    throw new Error("INVALID_PRACTICE_OWNER");
  }

  return owner;
}

function canonicalOperationId(value) {
  const operationId = String(value ?? "").trim();

  if (!operationId) {
    throw new Error("INVALID_PRACTICE_OPERATION_ID");
  }

  return operationId;
}

function assertPatch(patch) {
  if (
    !patch ||
    typeof patch !== "object" ||
    Array.isArray(patch)
  ) {
    throw new Error("INVALID_PRACTICE_MUTATION_PATCH");
  }

  for (const field of Object.keys(patch)) {
    if (field === "availableCash") {
      const cash = patch.availableCash;

      if (
        typeof cash !== "number" ||
        !Number.isFinite(cash) ||
        cash < 0 ||
        Math.abs(
          Math.round(cash * 100) -
          cash * 100
        ) > 0.000001
      ) {
        throw new Error(
          "INVALID_PRACTICE_AVAILABLE_CASH"
        );
      }
    }
    if (PROTECTED_FIELDS.has(field)) {
      throw new Error(
        `PROTECTED_PORTFOLIO_FIELD:${field}`
      );
    }

    if (!ALLOWED_PATCH_FIELDS.has(field)) {
      throw new Error(
        `UNAUTHORIZED_PRACTICE_PATCH_FIELD:${field}`
      );
    }
  }
}



export function createPracticePortfolioMutationCoordinator({
  getActiveOwner,
  readPortfolio,
  writePortfolio,
  writeEvidence
} = {}) {
  if (
    typeof getActiveOwner !== "function" ||
    typeof readPortfolio !== "function" ||
    typeof writePortfolio !== "function"
  ) {
    throw new Error(
      "INVALID_PRACTICE_COORDINATOR_DEPENDENCIES"
    );
  }

  function assertOwner(owner) {
    if (
      canonicalOwner(getActiveOwner()) !== owner
    ) {
      throw new Error("PRACTICE_OWNER_CHANGED");
    }
  }

  async function finalizeEvidence(
    owner,
    marker,
    evidence
  ) {
    if (!evidence) {
      return;
    }

    if (typeof writeEvidence !== "function") {
      throw new Error(
        "PRACTICE_EVIDENCE_WRITER_REQUIRED"
      );
    }

    assertOwner(owner);

    await writeEvidence(
      owner,
      marker,
      evidence
    );

    assertOwner(owner);
  }

  return {
    execute({
      owner,
      operationId,
      fingerprint,
      calculate,
      evidence
    } = {}) {
      const fixedOwner =
        canonicalOwner(owner);

      const fixedOperationId =
        canonicalOperationId(operationId);

      if (
        typeof fingerprint !== "string" ||
        !fingerprint.trim() ||
        typeof calculate !== "function"
      ) {
        throw new Error(
          "INVALID_PRACTICE_OPERATION"
        );
      }

      return serializePracticeMutation(
        fixedOwner,
        async () => {
          assertOwner(fixedOwner);

          const current =
            await readPortfolio(fixedOwner);

          assertOwner(fixedOwner);

          if (
            !current ||
            typeof current !== "object" ||
            Array.isArray(current)
          ) {
            throw new Error(
              "PRACTICE_PORTFOLIO_NOT_FOUND"
            );
          }

          const operations =
            current.practiceOperations || {};

          const existing =
            Object.prototype.hasOwnProperty.call(
              operations,
              fixedOperationId
            )
              ? operations[fixedOperationId]
              : undefined;

          if (existing) {
            if (
              existing.fingerprint !==
              fingerprint
            ) {
              throw new Error(
                "PRACTICE_OPERATION_CONFLICT"
              );
            }

            await finalizeEvidence(
              fixedOwner,
              existing,
              evidence
            );

            return {
              alreadyApplied: true,
              operation: existing,
              portfolio: current
            };
          }

          // The calculation receives a detached snapshot.
          // It cannot mutate the source portfolio.
          const patch =
            await calculate(
              clonePracticePortfolio(current)
            );

          assertOwner(fixedOwner);

          assertPatch(patch);

          const revision =
            Number(
              current.practiceRevision || 0
            ) + 1;

          if (
            !Number.isSafeInteger(revision) ||
            revision < 1
          ) {
            throw new Error(
              "INVALID_PRACTICE_REVISION"
            );
          }

          const marker = {
            operationId: fixedOperationId,
            fingerprint,
            revision,
            appliedAt:
              new Date().toISOString()
          };

          const updated = {
            ...current,
            ...patch,
            practiceRevision: revision,
            practiceOperations: {
              ...operations,
              [fixedOperationId]: marker
            }
          };

          assertOwner(fixedOwner);

          await writePortfolio(
            fixedOwner,
            updated
          );

          // A completed write may still be followed
          // by an account-switch error.
          assertOwner(fixedOwner);

          await finalizeEvidence(
            fixedOwner,
            marker,
            evidence
          );

          return {
            alreadyApplied: false,
            operation: marker,
            portfolio: updated
          };
        }
      );
    }
  };
}
