import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceTextModule, SyntheticModule } from "node:vm";

const source = readFileSync(
  new URL(
    "../src/features/investor/practiceFundingRecoveryCoordinator.js",
    import.meta.url
  ),
  "utf8"
);

const owner = "investor_a";
const intent = {
  operationId: "fund_same_id_race",
  type: "PRACTICE_DEPOSIT",
  amount: 25
};

let pending = null;
let cash = 100;
let marker = null;
let event = null;
let applications = 0;
let reads = 0;
let reservations = 0;
let clears = 0;

let releaseReads;
const readBarrier = new Promise(resolve => {
  releaseReads = resolve;
});

function requireOwner(value) {
  assert.equal(value, owner);
}

async function readPending(value) {
  requireOwner(value);
  reads++;

  // Force both initial reads to observe no pending intent.
  if (reads <= 2) {
    if (reads === 2) releaseReads();
    await readBarrier;
    return null;
  }

  return pending ? { ...pending } : null;
}

async function reserve(value, requested) {
  requireOwner(value);
  reservations++;

  if (pending) {
    if (
      JSON.stringify(pending) !==
      JSON.stringify(requested)
    ) {
      throw new Error("PRACTICE_PENDING_FUNDING_CONFLICT");
    }
    return { ...pending, alreadyReserved: true };
  }

  pending = { ...requested };
  return { ...pending, alreadyReserved: false };
}

async function clear(value, expected) {
  requireOwner(value);
  clears++;

  if (!pending) return { cleared: false };

  assert.deepEqual(pending, {
    operationId: expected.operationId,
    type: expected.type,
    amount: expected.amount
  });

  pending = null;
  return { cleared: true };
}

async function inspect(value) {
  requireOwner(value);
  return {
    availableCash: cash,
    recoveredCount: 0,
    recoveredOperationIds: []
  };
}

async function apply({ owner: value, operationId, type, amount }) {
  requireOwner(value);

  if (!marker) {
    const before = cash;
    cash += amount;
    applications++;

    marker = {
      kind: "PRACTICE_FUNDING",
      fingerprint: `${type}:${Math.round(amount * 100)}`,
      type,
      amount,
      previousAvailableCash: before,
      availableCashAfter: cash,
      appliedAt: "2026-11-02T00:00:00.000Z"
    };

    event = {
      id: `practice-funding-${operationId}`,
      operationId,
      operationFingerprint: marker.fingerprint,
      type,
      amount,
      previousAvailableCash: before,
      availableCashAfter: cash,
      source: "GATECEP_PRACTICE_FUNDS",
      isPractice: true,
      affectsRealCash: false,
      createdAt: marker.appliedAt
    };
  }

  return {
    operationId,
    availableCash: cash,
    alreadyApplied: applications > 1,
    event
  };
}

async function withStorage(value, work) {
  requireOwner(value);

  return work({
    async getItem(key) {
      requireOwner(value);

      if (key === "practicePortfolio") {
        return JSON.stringify({
          status: "ACTIVE",
          availableCash: cash,
          practiceOperations: marker
            ? { [intent.operationId]: marker }
            : {}
        });
      }

      if (key === "practiceFundingEvents") {
        return JSON.stringify(event ? [event] : []);
      }

      throw new Error("UNEXPECTED_STORAGE_KEY");
    }
  });
}

function synthetic(exports) {
  const names = Object.keys(exports);
  return new SyntheticModule(names, function () {
    for (const name of names) {
      this.setExport(name, exports[name]);
    }
  });
}

const dependencies = {
  "./practicePendingFundingIntentService": synthetic({
    readPendingPracticeFundingIntent: readPending,
    reservePendingPracticeFundingIntent: reserve,
    clearPendingPracticeFundingIntent: clear
  }),
  "./practiceFundingTransactionService": synthetic({
    inspectAndRecoverPracticeFunding: inspect,
    applyPracticeFunding: apply
  }),
  "./practiceTransactionStorage": synthetic({
    withPracticeTransactionStorage: withStorage
  })
};

const module = new SourceTextModule(source);

await module.link(specifier => {
  assert.ok(
    Object.prototype.hasOwnProperty.call(
      dependencies,
      specifier
    ),
    `UNEXPECTED_IMPORT=${specifier}`
  );

  return dependencies[specifier];
});

await module.evaluate();

const submit =
  module.namespace.submitPracticeFundingWithRecovery;

const outcomes = await Promise.allSettled([
  submit({ owner, ...intent }),
  submit({ owner, ...intent })
]);

const fulfilled = outcomes.filter(
  item => item.status === "fulfilled"
);

const rejected = outcomes.filter(
  item => item.status === "rejected"
);

console.log("INITIAL_READS=" + reads);
console.log("RESERVATIONS=" + reservations);
console.log("FULFILLED=" + fulfilled.length);
console.log("REJECTED=" + rejected.length);
console.log("CASH_APPLICATIONS=" + applications);
console.log("FINAL_PRACTICE_CASH=" + cash);
console.log("CLEAR_CALLS=" + clears);
console.log("PENDING_INTENT=" + JSON.stringify(pending));

for (const item of rejected) {
  console.log("REJECTION=" + item.reason?.message);
}

// These invariants must hold regardless of caller outcomes.
assert.equal(applications, 1, "CASH_APPLIED_MORE_THAN_ONCE");
assert.equal(cash, 125, "INCORRECT_PRACTICE_CASH");
assert.equal(reservations, 2, "RACE_NOT_REPRODUCED");

// Safety policy: only one submit caller should claim success.
if (fulfilled.length !== 1 || rejected.length !== 1) {
  console.error("SAME_ID_RACE_CONTRACT=FAIL");
  console.error(
    "FINDING=MULTIPLE_SUBMISSIONS_MAY_CLAIM_SUCCESS"
  );
  process.exitCode = 1;
} else {
  console.log("SAME_ID_RACE_CONTRACT=PASS");
}

console.log("PRODUCTION_STORAGE_MODIFICATIONS=NO");
