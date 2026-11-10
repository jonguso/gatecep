import assert from "node:assert/strict";

import {
  createPracticePortfolioMutationCoordinator
} from "../src/features/investor/practicePortfolioMutationCoordinator.js";

const clone = value =>
  JSON.parse(JSON.stringify(value));

const portfolios = new Map([
  ["investor_a", {
    availableCash: 10000,
    holdings: [
      { symbol: "SCOM", quantity: 100 }
    ],
    practiceOperations: {},
    practiceRevision: 0
  }],
  ["investor_b", {
    availableCash: 5000,
    holdings: [],
    practiceOperations: {},
    practiceRevision: 0
  }]
]);

const evidence = new Map();

let activeOwner = "investor_a";
let failNextEvidence = true;
let accountingWrites = 0;
let evidenceAttempts = 0;
let calculations = 0;
let passed = 0;

const coordinator =
  createPracticePortfolioMutationCoordinator({
    getActiveOwner: () => activeOwner,

    async readPortfolio(owner) {
      return clone(portfolios.get(owner));
    },

    async writePortfolio(owner, value) {
      accountingWrites++;
      portfolios.set(owner, clone(value));
    },

    async writeEvidence(owner, marker, event) {
      evidenceAttempts++;

      if (failNextEvidence) {
        failNextEvidence = false;
        throw new Error("INJECTED_EVIDENCE_FAILURE");
      }

      if (
        !event ||
        event.reference !== "DIVREC-TEST-1" ||
        marker.operationId !== "DIVREC-TEST-1"
      ) {
        throw new Error("INVALID_RECOVERY_EVIDENCE");
      }

      const key =
        `${owner}:practicePortfolioEventLedger`;

      const events = evidence.get(key) || [];

      if (!events.some(
        item => item.reference === event.reference
      )) {
        evidence.set(key, [
          ...events,
          clone(event)
        ]);
      }
    }
  });

async function check(name, fn) {
  await fn();
  passed++;
  console.log("PASS=" + name);
}

const request = {
  owner: "investor_a",
  operationId: "DIVREC-TEST-1",
  fingerprint: "SCOM:100:5.00:0.05:475.00",

  calculate(portfolio) {
    calculations++;

    return {
      availableCash:
        portfolio.availableCash + 475
    };
  },

  evidence: {
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-TEST-1",
    symbol: "SCOM",
    cashImpact: 475,
    isPractice: true,
    mode: "PRACTICE"
  }
};

await check(
  "ACCOUNTING_PERSISTS_BEFORE_EVIDENCE_FAILURE",
  async () => {
    await assert.rejects(
      coordinator.execute(request),
      /INJECTED_EVIDENCE_FAILURE/
    );

    const portfolio =
      portfolios.get("investor_a");

    assert.equal(
      portfolio.availableCash,
      10475
    );

    assert.equal(
      portfolio.practiceRevision,
      1
    );

    assert.ok(
      portfolio.practiceOperations[
        "DIVREC-TEST-1"
      ]
    );

    assert.equal(accountingWrites, 1);
    assert.equal(calculations, 1);
  }
);

await check(
  "RETRY_RESTORES_EVIDENCE_WITHOUT_RECREDIT",
  async () => {
    const result =
      await coordinator.execute(request);

    assert.equal(
      result.alreadyApplied,
      true
    );

    assert.equal(
      portfolios.get("investor_a")
        .availableCash,
      10475
    );

    assert.equal(accountingWrites, 1);
    assert.equal(calculations, 1);

    assert.equal(
      evidence.get(
        "investor_a:practicePortfolioEventLedger"
      ).length,
      1
    );
  }
);

await check(
  "REPLAY_REMAINS_IDEMPOTENT",
  async () => {
    const result =
      await coordinator.execute(request);

    assert.equal(result.alreadyApplied, true);
    assert.equal(accountingWrites, 1);
    assert.equal(calculations, 1);

    assert.equal(
      evidence.get(
        "investor_a:practicePortfolioEventLedger"
      ).length,
      1
    );
  }
);

await check(
  "FINGERPRINT_CONFLICT_REJECTED",
  async () => {
    await assert.rejects(
      coordinator.execute({
        ...request,
        fingerprint: "CHANGED-FINGERPRINT"
      }),
      /PRACTICE_OPERATION_CONFLICT/
    );

    assert.equal(accountingWrites, 1);
  }
);

await check(
  "OWNER_ISOLATION",
  async () => {
    assert.equal(
      portfolios.get("investor_b")
        .availableCash,
      5000
    );

    assert.equal(
      portfolios.get("investor_b")
        .practiceRevision,
      0
    );

    assert.equal(
      evidence.has(
        "investor_b:practicePortfolioEventLedger"
      ),
      false
    );
  }
);

await check(
  "OWNER_SWITCH_REJECTS_OLD_REQUEST",
  async () => {
    activeOwner = "investor_b";

    await assert.rejects(
      coordinator.execute(request),
      /PRACTICE_OWNER_CHANGED/
    );

    assert.equal(
      portfolios.get("investor_a")
        .availableCash,
      10475
    );

    assert.equal(accountingWrites, 1);
  }
);

await check(
  "PROTECTED_MARKER_PATCH_REJECTED",
  async () => {
    const before = clone(
      portfolios.get("investor_b")
    );

    await assert.rejects(
      coordinator.execute({
        owner: "investor_b",
        operationId: "PROTECTED-TEST",
        fingerprint: "PROTECTED-TEST",
        calculate() {
          return {
            practiceOperations: {}
          };
        }
      }),
      /PROTECTED_PORTFOLIO_FIELD/
    );

    assert.deepEqual(
      portfolios.get("investor_b"),
      before
    );
  }
);

await check(
  "REAL_LEDGER_UNTOUCHED",
  async () => {
    assert.equal(
      [...evidence.keys()].some(
        key =>
          key.endsWith(":portfolioEventLedger")
      ),
      false
    );
  }
);

console.log("TOTAL_PASS=" + passed);
console.log("ACCOUNTING_WRITES=" + accountingWrites);
console.log("EVIDENCE_ATTEMPTS=" + evidenceAttempts);
console.log("MOCK_ONLY=YES");
console.log("APPLICATION_STORAGE_ACCESSED=NO");
console.log("CANONICAL_HISTORY_ACCESS=NO");
console.log("CORPORATE_HOLDINGS_RECOVERY=NOT_YET_TESTED");
console.log("AUTH_TRANSITION_BARRIER=NOT_YET_TESTED");
console.log("PRODUCTION_INTEGRATION=NO");
