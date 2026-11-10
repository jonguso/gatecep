import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceTextModule, SyntheticModule } from "node:vm";

const source = readFileSync(
  new URL(
    "../src/features/investor/practiceFundingTransactionService.js",
    import.meta.url
  ),
  "utf8"
);

const clone = value =>
  JSON.parse(JSON.stringify(value));

const owners = new Map([
  ["investor_a", {
    portfolio: {
      status: "ACTIVE",
      holdings: [],
      availableCash: 1000,
      practiceRevision: 0,
      practiceOperations: {}
    },
    history: null
  }],
  ["investor_b", {
    portfolio: {
      status: "ACTIVE",
      holdings: [],
      availableCash: 500,
      practiceRevision: 0,
      practiceOperations: {}
    },
    history: null
  }]
]);

let activeOwner = "investor_a";
let failEvidenceOnce = false;
let portfolioWrites = 0;
let passed = 0;
let queue = Promise.resolve();

function withTransaction(owner, work) {
  const task = queue.then(async () => {
    if (owner !== activeOwner) {
      throw new Error("PRACTICE_OWNER_CHANGED");
    }

    const record = owners.get(owner);

    if (!record) {
      throw new Error("PRACTICE_OWNER_UNKNOWN");
    }

    let saved = false;

    return work({
      owner,
      portfolio: clone(record.portfolio),

      storage: {
        async getItem(key) {
          assert.equal(key, "practiceFundingEvents");
          return record.history;
        },

        async setItem(key, value) {
          assert.equal(key, "practiceFundingEvents");

          if (failEvidenceOnce) {
            failEvidenceOnce = false;
            throw new Error("INJECTED_EVIDENCE_FAILURE");
          }

          record.history = value;
        }
      },

      async savePortfolio(next) {
        if (saved) {
          throw new Error(
            "PRACTICE_PORTFOLIO_ALREADY_SAVED"
          );
        }

        saved = true;
        record.portfolio = clone(next);
        portfolioWrites++;
      }
    });
  });

  queue = task.catch(() => {});
  return task;
}

const adapter = new SyntheticModule(
  ["withPracticePortfolioTransaction"],
  function () {
    this.setExport(
      "withPracticePortfolioTransaction",
      withTransaction
    );
  }
);

const module = new SourceTextModule(source);

await module.link(async specifier => {
  assert.equal(
    specifier,
    "./practicePortfolioTransactionAdapter"
  );

  return adapter;
});

await module.evaluate();

const { applyPracticeFunding } = module.namespace;

async function check(name, work) {
  await work();
  passed++;
  console.log("PASS=" + name);
}

function portfolio(owner = "investor_a") {
  return owners.get(owner).portfolio;
}

function history(owner = "investor_a") {
  return JSON.parse(
    owners.get(owner).history || "[]"
  );
}

await check("DEPOSIT_APPLIED_ONCE", async () => {
  const result = await applyPracticeFunding({
    owner: "investor_a",
    operationId: "deposit_1",
    type: "PRACTICE_DEPOSIT",
    amount: 200
  });

  assert.equal(result.availableCash, 1200);
  assert.equal(portfolio().availableCash, 1200);
  assert.equal(portfolio().practiceRevision, 1);
  assert.equal(history().length, 1);
});

await check("RETRY_IDEMPOTENT", async () => {
  const writes = portfolioWrites;

  const result = await applyPracticeFunding({
    owner: "investor_a",
    operationId: "deposit_1",
    type: "PRACTICE_DEPOSIT",
    amount: 200
  });

  assert.equal(result.alreadyApplied, true);
  assert.equal(portfolioWrites, writes);
  assert.equal(portfolio().availableCash, 1200);
  assert.equal(history().length, 1);
});

await check("OPERATION_CONFLICT_REJECTED", async () => {
  await assert.rejects(
    applyPracticeFunding({
      owner: "investor_a",
      operationId: "deposit_1",
      type: "PRACTICE_DEPOSIT",
      amount: 300
    }),
    /PRACTICE_OPERATION_CONFLICT/
  );
});

await check("WITHDRAWAL_APPLIED", async () => {
  const result = await applyPracticeFunding({
    owner: "investor_a",
    operationId: "withdraw_1",
    type: "PRACTICE_WITHDRAWAL",
    amount: 250
  });

  assert.equal(result.availableCash, 950);
  assert.equal(history().length, 2);
});

await check("OVERDRAFT_REJECTED", async () => {
  await assert.rejects(
    applyPracticeFunding({
      owner: "investor_a",
      operationId: "withdraw_overdraft",
      type: "PRACTICE_WITHDRAWAL",
      amount: 2000
    }),
    /INSUFFICIENT_PRACTICE_CASH/
  );

  assert.equal(portfolio().availableCash, 950);
});

await check("EVIDENCE_FAILURE_RECOVERABLE", async () => {
  failEvidenceOnce = true;

  await assert.rejects(
    applyPracticeFunding({
      owner: "investor_a",
      operationId: "deposit_recovery",
      type: "PRACTICE_DEPOSIT",
      amount: 75
    }),
    /INJECTED_EVIDENCE_FAILURE/
  );

  assert.equal(portfolio().availableCash, 1025);
  assert.equal(
    history().some(
      item => item.operationId === "deposit_recovery"
    ),
    false
  );

  const writes = portfolioWrites;

  const retry = await applyPracticeFunding({
    owner: "investor_a",
    operationId: "deposit_recovery",
    type: "PRACTICE_DEPOSIT",
    amount: 75
  });

  assert.equal(retry.alreadyApplied, true);
  assert.equal(portfolioWrites, writes);
  assert.equal(portfolio().availableCash, 1025);

  assert.equal(
    history().filter(
      item => item.operationId === "deposit_recovery"
    ).length,
    1
  );
});

await check("CONCURRENT_DEPOSITS_SERIALIZED", async () => {
  await Promise.all([
    applyPracticeFunding({
      owner: "investor_a",
      operationId: "concurrent_1",
      type: "PRACTICE_DEPOSIT",
      amount: 10
    }),
    applyPracticeFunding({
      owner: "investor_a",
      operationId: "concurrent_2",
      type: "PRACTICE_DEPOSIT",
      amount: 20
    })
  ]);

  assert.equal(portfolio().availableCash, 1055);
  assert.equal(history().length, 5);
});

await check("OWNER_SWITCH_REJECTED", async () => {
  const before = portfolio().availableCash;

  activeOwner = "investor_b";

  await assert.rejects(
    applyPracticeFunding({
      owner: "investor_a",
      operationId: "blocked_after_switch",
      type: "PRACTICE_DEPOSIT",
      amount: 500
    }),
    /PRACTICE_OWNER_CHANGED/
  );

  assert.equal(portfolio().availableCash, before);

  const result = await applyPracticeFunding({
    owner: "investor_b",
    operationId: "owner_b_deposit",
    type: "PRACTICE_DEPOSIT",
    amount: 40
  });

  assert.equal(result.availableCash, 540);
  assert.equal(portfolio("investor_b").availableCash, 540);
  assert.equal(portfolio("investor_a").availableCash, before);
});

console.log(
  "C78CH_R8C5=" + passed + "/8_PASS"
);

const {
  inspectAndRecoverPracticeFunding
} = module.namespace;

await check("RECOVERY_NOOP_WHEN_COMPLETE", async () => {
  const before = portfolio("investor_b").availableCash;
  const writes = portfolioWrites;

  const result = await inspectAndRecoverPracticeFunding(
    "investor_b"
  );

  assert.equal(result.recoveredCount, 0);
  assert.equal(result.availableCash, before);
  assert.equal(portfolioWrites, writes);
});

await check("RECOVERY_REPAIRS_MISSING_EVIDENCE", async () => {
  const record = owners.get("investor_b");
  const original = record.history;
  const before = record.portfolio.availableCash;
  const writes = portfolioWrites;

  record.history = "[]";

  const result = await inspectAndRecoverPracticeFunding(
    "investor_b"
  );

  assert.equal(result.recoveredCount, 1);
  assert.equal(result.availableCash, before);
  assert.equal(portfolioWrites, writes);
  assert.equal(history("investor_b").length, 1);

  const again = await inspectAndRecoverPracticeFunding(
    "investor_b"
  );

  assert.equal(again.recoveredCount, 0);
  assert.equal(history("investor_b").length, 1);

  record.history = original;
});

await check("RECOVERY_REJECTS_CONFLICT", async () => {
  const record = owners.get("investor_b");
  const original = record.history;

  const events = history("investor_b");
  events[0].amount = 999;
  record.history = JSON.stringify(events);

  await assert.rejects(
    inspectAndRecoverPracticeFunding("investor_b"),
    /PRACTICE_EVIDENCE_CONFLICT/
  );

  record.history = original;
});

await check("RECOVERY_REJECTS_DUPLICATE", async () => {
  const record = owners.get("investor_b");
  const original = record.history;
  const events = history("investor_b");

  record.history = JSON.stringify([
    events[0],
    events[0]
  ]);

  await assert.rejects(
    inspectAndRecoverPracticeFunding("investor_b"),
    /DUPLICATE_PRACTICE_FUNDING_EVIDENCE/
  );

  record.history = original;
});

await check("RECOVERY_REJECTS_CORRUPT_MARKER", async () => {
  const record = owners.get("investor_b");
  const original = clone(record.portfolio);

  record.portfolio.practiceOperations.owner_b_deposit.amount = 999;

  await assert.rejects(
    inspectAndRecoverPracticeFunding("investor_b"),
    /INVALID_PRACTICE_FUNDING_MARKER/
  );

  record.portfolio = original;
});

await check("RECOVERY_OWNER_ISOLATION", async () => {
  const before = clone(portfolio("investor_a"));

  await assert.rejects(
    inspectAndRecoverPracticeFunding("investor_a"),
    /PRACTICE_OWNER_CHANGED/
  );

  assert.deepEqual(portfolio("investor_a"), before);
});

console.log(
  "C78CH_R8D1=" + (passed - 8) + "/6_PASS"
);

console.log("PRODUCTION_STORAGE_MODIFICATIONS=NO");
