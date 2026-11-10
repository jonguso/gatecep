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
console.log("PRODUCTION_STORAGE_MODIFICATIONS=NO");
