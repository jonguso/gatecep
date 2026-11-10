import assert from "node:assert/strict";

import {
  createPracticeSharedAdmissionBoundary
} from "../src/features/investor/practiceSharedAdmissionBoundary.js";

import {
  createPracticePortfolioMutationCoordinator
} from "../src/features/investor/practicePortfolioMutationCoordinator.js";

import {
  getPracticeMutationQueueCount
} from "../src/features/investor/practiceSharedMutationQueue.js";

const clone = value =>
  JSON.parse(JSON.stringify(value));

function deferred() {
  let resolve;

  const promise = new Promise(done => {
    resolve = done;
  });

  return { promise, resolve };
}

const admission =
  createPracticeSharedAdmissionBoundary(null);

const portfolios = new Map([
  ["investor_a", {
    availableCash: 10000,
    holdings: [],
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

let writeBarrier = null;
let evidenceBarrier = null;
let failEvidenceOnce = false;
let accountingWrites = 0;
let passed = 0;

const coordinator =
  createPracticePortfolioMutationCoordinator({
    getActiveOwner: () =>
      admission.getActiveOwner(),

    async readPortfolio(owner) {
      return clone(portfolios.get(owner));
    },

    async writePortfolio(owner, portfolio) {
      if (writeBarrier) {
        const barrier = writeBarrier;
        writeBarrier = null;
        barrier.started.resolve();
        await barrier.release.promise;
      }

      accountingWrites++;

      portfolios.set(
        owner,
        clone(portfolio)
      );
    },

    async writeEvidence(owner, marker, event) {
      if (evidenceBarrier) {
        const barrier = evidenceBarrier;
        evidenceBarrier = null;
        barrier.started.resolve();
        await barrier.release.promise;
      }

      if (failEvidenceOnce) {
        failEvidenceOnce = false;
        throw new Error("INJECTED_EVIDENCE_FAILURE");
      }

      const key =
        `gatecep:${owner}:practicePortfolioEventLedger`;

      const events = evidence.get(key) || [];

      if (!events.some(
        item =>
          item.reference === event.reference
      )) {
        evidence.set(key, [
          ...events,
          clone({
            ...event,
            ownerId: owner,
            operationId: marker.operationId,
            isPractice: true,
            mode: "PRACTICE"
          })
        ]);
      }
    }
  });

function dividend(
  owner,
  reference,
  amount
) {
  return admission.admit(owner, () =>
    coordinator.execute({
      owner,
      operationId: reference,
      fingerprint:
        `${reference}:${amount}`,

      calculate(portfolio) {
        return {
          availableCash:
            portfolio.availableCash + amount
        };
      },

      evidence: {
        eventType: "DIVIDEND_RECEIVED",
        reference,
        symbol: "SCOM",
        cashImpact: amount
      }
    })
  );
}

async function check(name, fn) {
  await fn();
  passed++;
  console.log("PASS=" + name);
}

await admission.transitionVerified(
  async () => {},
  async () => ({
    verified: true,
    userId: "investor_a"
  })
);

await check(
  "CONCURRENT_DIVIDENDS_PRESERVED",
  async () => {
    await Promise.all([
      dividend("investor_a", "DIVREC-R4R-1", 100),
      dividend("investor_a", "DIVREC-R4R-2", 200)
    ]);

    assert.equal(
      portfolios.get("investor_a")
        .availableCash,
      10300
    );

    assert.equal(
      portfolios.get("investor_a")
        .practiceRevision,
      2
    );
  }
);

await check(
  "LOGOUT_WAITS_FOR_ACCOUNTING_WRITE",
  async () => {
    writeBarrier = {
      started: deferred(),
      release: deferred()
    };

    const barrier = writeBarrier;

    const operation =
      dividend(
        "investor_a",
        "DIVREC-R4R-3",
        50
      );

    await barrier.started.promise;

    let logoutApplied = false;

    const logout =
      admission.transitionVerified(
        async () => {
          logoutApplied = true;
        },
        async () => null
      );

    assert.equal(
      admission.isTransitioning(),
      true
    );

    assert.equal(logoutApplied, false);

    barrier.release.resolve();

    await operation;
    await logout;

    assert.equal(logoutApplied, true);

    assert.equal(
      admission.getActiveOwner(),
      null
    );

    assert.equal(
      portfolios.get("investor_a")
        .availableCash,
      10350
    );
  }
);

await check(
  "POST_LOGOUT_WRITE_REJECTED",
  async () => {
    const before =
      portfolios.get("investor_a")
        .availableCash;

    await assert.rejects(
      dividend(
        "investor_a",
        "DIVREC-R4R-BLOCKED",
        500
      ),
      /PRACTICE_OWNER_CHANGED/
    );

    assert.equal(
      portfolios.get("investor_a")
        .availableCash,
      before
    );
  }
);

await admission.transitionVerified(
  async () => {},
  async () => ({
    verified: true,
    userId: "investor_a"
  })
);

await check(
  "LOGOUT_WAITS_FOR_EVIDENCE_WRITE",
  async () => {
    evidenceBarrier = {
      started: deferred(),
      release: deferred()
    };

    const barrier = evidenceBarrier;

    const operation =
      dividend(
        "investor_a",
        "DIVREC-R4R-4",
        75
      );

    await barrier.started.promise;

    let logoutApplied = false;

    const logout =
      admission.transitionVerified(
        async () => {
          logoutApplied = true;
        },
        async () => null
      );

    assert.equal(logoutApplied, false);

    barrier.release.resolve();

    await operation;
    await logout;

    assert.equal(logoutApplied, true);

    assert.equal(
      portfolios.get("investor_a")
        .availableCash,
      10425
    );
  }
);

await admission.transitionVerified(
  async () => {},
  async () => ({
    verified: true,
    userId: "investor_b"
  })
);

await check(
  "OWNER_SWITCH_ISOLATED",
  async () => {
    await assert.rejects(
      dividend(
        "investor_a",
        "DIVREC-R4R-OLD",
        999
      ),
      /PRACTICE_OWNER_CHANGED/
    );

    await dividend(
      "investor_b",
      "DIVREC-R4R-B1",
      25
    );

    assert.equal(
      portfolios.get("investor_b")
        .availableCash,
      5025
    );

    assert.equal(
      portfolios.get("investor_a")
        .availableCash,
      10425
    );
  }
);

await check(
  "EVIDENCE_FAILURE_RECOVERY",
  async () => {
    failEvidenceOnce = true;

    await assert.rejects(
      dividend(
        "investor_b",
        "DIVREC-R4R-B2",
        40
      ),
      /INJECTED_EVIDENCE_FAILURE/
    );

    assert.equal(
      portfolios.get("investor_b")
        .availableCash,
      5065
    );

    const writesBeforeRetry =
      accountingWrites;

    const retry =
      await dividend(
        "investor_b",
        "DIVREC-R4R-B2",
        40
      );

    assert.equal(
      retry.alreadyApplied,
      true
    );

    assert.equal(
      portfolios.get("investor_b")
        .availableCash,
      5065
    );

    assert.equal(
      accountingWrites,
      writesBeforeRetry
    );
  }
);

await check(
  "REAL_LEDGER_UNTOUCHED",
  async () => {
    for (const key of evidence.keys()) {
      assert.equal(
        key.endsWith(
          ":portfolioEventLedger"
        ),
        false
      );
    }
  }
);

await check(
  "QUEUE_DRAINED",
  async () => {
    assert.equal(
      getPracticeMutationQueueCount(),
      0
    );
  }
);

console.log("TOTAL_PASS=" + passed);
console.log("ACCOUNTING_WRITES=" + accountingWrites);
console.log("MOCK_ONLY=YES");
console.log("APPLICATION_STORAGE_ACCESSED=NO");
console.log("CANONICAL_HISTORY_ACCESS=NO");
console.log("CORPORATE_HOLDINGS_RECOVERY=NOT_YET_TESTED");
console.log("AUTH_CONTEXT_INTEGRATION=NO");
console.log("PRODUCTION_INTEGRATION=NO");
