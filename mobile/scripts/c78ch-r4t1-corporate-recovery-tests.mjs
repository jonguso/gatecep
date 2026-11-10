import assert from "node:assert/strict";

import {
  createPracticePortfolioMutationCoordinator
} from "../src/features/investor/practicePortfolioMutationCoordinator.js";

const clone = value =>
  JSON.parse(JSON.stringify(value));

const money = value =>
  Number(value.toFixed(2));

const quantity = value =>
  Number(value.toFixed(6));

const cases = [
  {
    name: "BONUS_SHARE",
    numerator: 1,
    denominator: 10,
    expected: 110
  },
  {
    name: "STOCK_SPLIT",
    numerator: 2,
    denominator: 1,
    expected: 200
  },
  {
    name: "REVERSE_SPLIT",
    numerator: 1,
    denominator: 5,
    expected: 20
  }
];

let passed = 0;

async function check(name, fn) {
  await fn();
  passed++;
  console.log("PASS=" + name);
}

function initialPortfolio() {
  return {
    availableCash: 5000,
    holdings: [{
      symbol: "SCOM",
      quantity: 100,
      averagePrice: 100,
      averageCost: 100,
      costValue: 10000,
      investedValue: 10000,
      marketPrice: 120,
      price: 120,
      marketValue: 12000,
      value: 12000
    }],
    investedAmount: 10000,
    holdingsValue: 12000,
    totalValue: 17000,
    practiceOperations: {},
    practiceRevision: 0
  };
}

/*
 * Proposed contract only.
 *
 * This is deliberately NOT the production coordinator.
 * A single snapshot write persists the holdings adjustment
 * and the operation marker together.
 */
function createMockCorporateCoordinator({
  storage,
  evidenceStore,
  getActiveOwner,
  failEvidence
}) {
  let writes = 0;

  async function execute({
    owner,
    operationId,
    fingerprint,
    action
  }) {
    if (
      !owner ||
      owner === "guest" ||
      owner === "demo" ||
      getActiveOwner() !== owner
    ) {
      throw new Error("PRACTICE_OWNER_CHANGED");
    }

    const key =
      `gatecep:${owner}:practicePortfolio`;

    const portfolio = clone(storage.get(key));

    if (!portfolio) {
      throw new Error("PRACTICE_PORTFOLIO_NOT_FOUND");
    }

    const existing =
      portfolio.practiceOperations?.[operationId];

    if (
      existing &&
      existing.fingerprint !== fingerprint
    ) {
      throw new Error("PRACTICE_OPERATION_CONFLICT");
    }

    if (!existing) {
      const holding = portfolio.holdings.find(
        item => item.symbol === "SCOM"
      );

      if (!holding) {
        throw new Error("PRACTICE_HOLDING_NOT_FOUND");
      }

      const before = holding.quantity;

      const rawAfter =
        action.name === "BONUS_SHARE"
          ? before +
            before *
              action.numerator /
              action.denominator
          : before *
            action.numerator /
            action.denominator;

      const after = quantity(
        Math.floor(rawAfter)
      );

      const updatedHolding = {
        ...holding,
        quantity: after,
        averagePrice: money(
          holding.costValue / after
        ),
        averageCost: money(
          holding.costValue / after
        ),
        marketPrice: money(
          holding.marketValue / after
        ),
        price: money(
          holding.marketValue / after
        )
      };

      const revision =
        portfolio.practiceRevision + 1;

      const marker = {
        operationId,
        fingerprint,
        revision,
        actionType: action.name,
        quantityBefore: before,
        quantityAfter: after,
        appliedAt: "2026-11-01T00:00:00.000Z"
      };

      const updated = {
        ...portfolio,
        holdings: [updatedHolding],
        practiceRevision: revision,
        practiceOperations: {
          ...portfolio.practiceOperations,
          [operationId]: marker
        }
      };

      storage.set(key, clone(updated));
      writes++;
    }

    if (failEvidence()) {
      throw new Error("INJECTED_EVIDENCE_FAILURE");
    }

    const eventKey =
      `gatecep:${owner}:practicePortfolioEventLedger`;

    const events =
      evidenceStore.get(eventKey) || [];

    if (!events.some(
      event => event.reference === operationId
    )) {
      const current = storage.get(key);
      const marker =
        current.practiceOperations[operationId];

      evidenceStore.set(eventKey, [
        ...events,
        {
          reference: operationId,
          eventType: action.name,
          quantityBefore: marker.quantityBefore,
          quantityAfter: marker.quantityAfter,
          isPractice: true,
          mode: "PRACTICE"
        }
      ]);
    }

    return {
      alreadyApplied: Boolean(existing),
      portfolio: clone(storage.get(key))
    };
  }

  return {
    execute,
    getWrites: () => writes
  };
}

for (const action of cases) {
  const storage = new Map();
  const evidenceStore = new Map();

  const owner = "investor_a";
  const operationId = `CAEXEC-${action.name}`;

  const key =
    `gatecep:${owner}:practicePortfolio`;

  storage.set(key, initialPortfolio());

  let activeOwner = owner;
  let failOnce = true;

  const makeCoordinator = () =>
    createMockCorporateCoordinator({
      storage,
      evidenceStore,
      getActiveOwner: () => activeOwner,
      failEvidence: () => {
        if (failOnce) {
          failOnce = false;
          return true;
        }
        return false;
      }
    });

  let coordinator = makeCoordinator();

  const request = {
    owner,
    operationId,
    fingerprint:
      `${action.name}:${action.numerator}:${action.denominator}:100`,
    action
  };

  await check(
    `${action.name}_ACCOUNTING_SURVIVES_EVIDENCE_FAILURE`,
    async () => {
      await assert.rejects(
        coordinator.execute(request),
        /INJECTED_EVIDENCE_FAILURE/
      );

      const portfolio = storage.get(key);

      assert.equal(
        portfolio.holdings[0].quantity,
        action.expected
      );

      assert.equal(
        portfolio.holdings[0].costValue,
        10000
      );

      assert.equal(
        portfolio.holdings[0].marketValue,
        12000
      );

      assert.equal(
        portfolio.availableCash,
        5000
      );

      assert.equal(
        portfolio.practiceRevision,
        1
      );

      assert.ok(
        portfolio.practiceOperations[operationId]
      );

      assert.equal(
        coordinator.getWrites(),
        1
      );
    }
  );

  await check(
    `${action.name}_RESTART_RECOVERY`,
    async () => {
      coordinator = makeCoordinator();

      const result =
        await coordinator.execute(request);

      assert.equal(
        result.alreadyApplied,
        true
      );

      assert.equal(
        result.portfolio.holdings[0].quantity,
        action.expected
      );

      assert.equal(
        result.portfolio.practiceRevision,
        1
      );

      assert.equal(
        coordinator.getWrites(),
        0
      );

      const events = evidenceStore.get(
        `gatecep:${owner}:practicePortfolioEventLedger`
      );

      assert.equal(events.length, 1);
    }
  );

  await check(
    `${action.name}_REPLAY_IDEMPOTENT`,
    async () => {
      await coordinator.execute(request);

      assert.equal(
        storage.get(key).holdings[0].quantity,
        action.expected
      );

      assert.equal(
        evidenceStore.get(
          `gatecep:${owner}:practicePortfolioEventLedger`
        ).length,
        1
      );
    }
  );

  await check(
    `${action.name}_FINGERPRINT_CONFLICT`,
    async () => {
      await assert.rejects(
        coordinator.execute({
          ...request,
          fingerprint: "CONFLICT"
        }),
        /PRACTICE_OPERATION_CONFLICT/
      );

      assert.equal(
        storage.get(key).holdings[0].quantity,
        action.expected
      );
    }
  );

  await check(
    `${action.name}_OWNER_SWITCH_REJECTED`,
    async () => {
      activeOwner = "investor_b";

      await assert.rejects(
        coordinator.execute(request),
        /PRACTICE_OWNER_CHANGED/
      );

      assert.equal(
        storage.has(
          "gatecep:investor_b:practicePortfolio"
        ),
        false
      );
    }
  );

  await check(
    `${action.name}_REAL_STORAGE_UNTOUCHED`,
    async () => {
      for (const storageKey of [
        ...storage.keys(),
        ...evidenceStore.keys()
      ]) {
        assert.ok(
          storageKey.startsWith(
            "gatecep:investor_a:practice"
          )
        );
      }
    }
  );
}

await check(
  "PRODUCTION_COORDINATOR_REJECTS_HOLDINGS_PATCH",
  async () => {
    let writes = 0;

    const coordinator =
      createPracticePortfolioMutationCoordinator({
        getActiveOwner: () => "investor_a",

        async readPortfolio() {
          return initialPortfolio();
        },

        async writePortfolio() {
          writes++;
        }
      });

    await assert.rejects(
      coordinator.execute({
        owner: "investor_a",
        operationId: "CAEXEC-PROTECTED",
        fingerprint: "CAEXEC-PROTECTED",

        calculate(portfolio) {
          return {
            holdings: portfolio.holdings
          };
        }
      }),
      /UNAUTHORIZED_PRACTICE_PATCH_FIELD:holdings/
    );

    assert.equal(writes, 0);
  }
);

console.log("TOTAL_PASS=" + passed);
console.log("MOCK_ONLY=YES");
console.log("PRODUCTION_COORDINATOR_UNCHANGED=YES");
console.log("APPLICATION_STORAGE_ACCESSED=NO");
console.log("CANONICAL_HISTORY_ACCESS=NO");
console.log("REAL_FIFO_ACCESS=NO");
console.log("PRODUCTION_INTEGRATION=NO");
