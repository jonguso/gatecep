/*
 * GateCEP Practice Portfolio Write Boundary
 *
 * C78A — standalone implementation.
 *
 * This module does not connect to application storage
 * or modify existing business writers.
 *
 * Guarantees are limited to cooperating callers
 * within the same JavaScript runtime.
 */

import { serializePracticeMutation } from "./practiceSharedMutationQueue.js";



const PROTECTED_FIELDS = new Set([
  "practiceOperations",
  "practiceSettlements",
  "practiceRevision"
]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function canonicalOwner(value) {
  if (typeof value !== "string") {
    fail("PRACTICE_OWNER_REQUIRED");
  }

  const owner = value.trim().toLowerCase();

  if (
    !owner ||
    !/^[a-z0-9_-]+$/.test(owner) ||
    owner === "guest"
  ) {
    fail("PRACTICE_OWNER_REQUIRED");
  }

  return owner;
}

function isRecord(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function assertJsonSafe(value, seen = new Set()) {
  if (value === null) {
    return;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      fail("PRACTICE_INVALID_STATE");
    }
    return;
  }

  if (
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return;
  }

  if (typeof value !== "object") {
    fail("PRACTICE_INVALID_STATE");
  }

  if (seen.has(value)) {
    fail("PRACTICE_INVALID_STATE");
  }

  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    Object.getPrototypeOf(value) !== null
  ) {
    fail("PRACTICE_INVALID_STATE");
  }

  seen.add(value);

  const descriptors =
    Object.getOwnPropertyDescriptors(value);

  if (Object.getOwnPropertySymbols(value).length) {
    fail("PRACTICE_INVALID_STATE");
  }

  if (Array.isArray(value)) {
    for (const name of Object.keys(descriptors)) {
      if (name === "length") {
        continue;
      }

      if (
        !/^(0|[1-9][0-9]*)$/.test(name) ||
        Number(name) >= value.length
      ) {
        fail("PRACTICE_INVALID_STATE");
      }
    }

    for (let index = 0; index < value.length; index++) {
      if (
        !Object.prototype.hasOwnProperty.call(
          descriptors,
          String(index)
        )
      ) {
        fail("PRACTICE_INVALID_STATE");
      }
    }
  }

  for (const [name, descriptor] of Object.entries(descriptors)) {
    if (Array.isArray(value) && name === "length") {
      continue;
    }

    if (
      !Object.prototype.hasOwnProperty.call(
        descriptor,
        "value"
      )
    ) {
      fail("PRACTICE_INVALID_STATE");
    }

    if (!descriptor.enumerable) {
      fail("PRACTICE_INVALID_STATE");
    }

    assertJsonSafe(descriptor.value, seen);
  }

  seen.delete(value);
}

function clone(value) {
  assertJsonSafe(value);

  let serialized;

  try {
    serialized = JSON.stringify(value);
  } catch {
    fail("PRACTICE_INVALID_STATE");
  }

  if (typeof serialized !== "string") {
    fail("PRACTICE_INVALID_STATE");
  }

  try {
    return JSON.parse(serialized);
  } catch {
    fail("PRACTICE_INVALID_STATE");
  }
}



function assertPortfolio(portfolio) {
  if (!isRecord(portfolio)) {
    fail("PRACTICE_PORTFOLIO_REQUIRED");
  }

  if (
    !Array.isArray(portfolio.holdings) ||
    !Number.isFinite(portfolio.availableCash) ||
    portfolio.availableCash < 0
  ) {
    fail("PRACTICE_INVALID_PORTFOLIO");
  }

  const revision = portfolio.practiceRevision;

  if (
    revision !== undefined &&
    (
      !Number.isSafeInteger(revision) ||
      revision < 0
    )
  ) {
    fail("PRACTICE_INVALID_REVISION");
  }

  for (const field of [
    "practiceOperations",
    "practiceSettlements"
  ]) {
    if (
      portfolio[field] !== undefined &&
      !isRecord(portfolio[field])
    ) {
      fail("PRACTICE_INVALID_MARKERS");
    }
  }
}

export function createPracticePortfolioWriteBoundary({
  getActiveOwner,
  readPortfolio,
  writePortfolio
} = {}) {
  if (
    typeof getActiveOwner !== "function" ||
    typeof readPortfolio !== "function" ||
    typeof writePortfolio !== "function"
  ) {
    fail("PRACTICE_BOUNDARY_DEPENDENCIES_REQUIRED");
  }

  function assertOwner(owner) {
    if (
      canonicalOwner(getActiveOwner()) !== owner
    ) {
      fail("PRACTICE_OWNER_CHANGED");
    }
  }

  async function mutate({
    owner: ownerValue,
    expectedRevision,
    calculate
  } = {}) {
    const owner = canonicalOwner(ownerValue);

    if (typeof calculate !== "function") {
      fail("PRACTICE_CALCULATE_REQUIRED");
    }

    if (
      expectedRevision !== undefined &&
      (
        !Number.isSafeInteger(expectedRevision) ||
        expectedRevision < 0
      )
    ) {
      fail("PRACTICE_INVALID_REVISION");
    }

    return serializePracticeMutation(owner, async () => {
      assertOwner(owner);

      const current = clone(
        await readPortfolio(owner)
      );

      assertOwner(owner);
      assertPortfolio(current);

      const revision =
        current.practiceRevision ?? 0;

      if (
        expectedRevision !== undefined &&
        expectedRevision !== revision
      ) {
        fail("PRACTICE_REVISION_CONFLICT");
      }

      const patch = await calculate(
        clone(current)
      );

      assertOwner(owner);

      if (!isRecord(patch)) {
        fail("PRACTICE_INVALID_PATCH");
      }

      for (const field of Object.keys(patch)) {
        if (PROTECTED_FIELDS.has(field)) {
          fail("PRACTICE_PROTECTED_FIELD_MUTATION");
        }
      }

      const next = {
        ...current,
        ...clone(patch),
        practiceRevision: revision + 1
      };

      assertPortfolio(next);
      assertOwner(owner);

      await writePortfolio(owner, clone(next));

      /*
       * Detect a session change after persistence.
       * This cannot roll back an already completed write.
       */
      assertOwner(owner);

      return clone(next);
    });
  }

  return { mutate };
}
