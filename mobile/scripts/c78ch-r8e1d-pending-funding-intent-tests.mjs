import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceTextModule, SyntheticModule } from "node:vm";

const source = readFileSync(
  new URL(
    "../src/features/investor/practicePendingFundingIntentService.js",
    import.meta.url
  ),
  "utf8"
);

const KEY = "practicePendingFundingIntent";
const records = new Map([
  ["investor_a", new Map()],
  ["investor_b", new Map()]
]);

const queues = new Map();

let activeOwner = "investor_a";
let failWriteOnce = false;
let failRemoveOnce = false;
let writes = 0;
let passed = 0;

function withTransaction(owner, work) {
  const previous = queues.get(owner) || Promise.resolve();

  const task = previous.catch(() => {}).then(async () => {
    if (owner !== activeOwner) {
      throw new Error("PRACTICE_OWNER_CHANGED");
    }

    const record = records.get(owner);

    if (!record) {
      throw new Error("PRACTICE_OWNER_UNKNOWN");
    }

    return work({
      owner,

      async getItem(key) {
        assert.equal(key, KEY);
        return record.get(key) ?? null;
      },

      async setItem(key, value) {
        assert.equal(key, KEY);

        if (failWriteOnce) {
          failWriteOnce = false;
          throw new Error("INJECTED_INTENT_WRITE_FAILURE");
        }

        record.set(key, value);
        writes++;
      },

      async removeItem(key) {
        assert.equal(key, KEY);

        if (failRemoveOnce) {
          failRemoveOnce = false;
          throw new Error("INJECTED_INTENT_REMOVE_FAILURE");
        }

        record.delete(key);
      }
    });
  });

  const settled = task.catch(() => {});
  queues.set(owner, settled);

  void settled.then(() => {
    if (queues.get(owner) === settled) {
      queues.delete(owner);
    }
  });

  return task;
}

const adapter = new SyntheticModule(
  ["withPracticeTransactionStorage"],
  function () {
    this.setExport(
      "withPracticeTransactionStorage",
      withTransaction
    );
  }
);

const module = new SourceTextModule(source);

await module.link(async specifier => {
  assert.equal(
    specifier,
    "./practiceTransactionStorage"
  );

  return adapter;
});

await module.evaluate();

const {
  readPendingPracticeFundingIntent,
  reservePendingPracticeFundingIntent,
  clearPendingPracticeFundingIntent
} = module.namespace;

async function check(name, work) {
  await work();
  passed++;
  console.log("PASS=" + name);
}

const deposit = {
  operationId: "fund_test_001",
  type: "PRACTICE_DEPOSIT",
  amount: 200
};

await check("EMPTY_INTENT_READ", async () => {
  assert.equal(
    await readPendingPracticeFundingIntent("investor_a"),
    null
  );
});

await check("RESERVATION_PERSISTED", async () => {
  const result =
    await reservePendingPracticeFundingIntent(
      "investor_a",
      deposit
    );

  assert.equal(result.alreadyReserved, false);
  assert.equal(result.operationId, deposit.operationId);

  const saved =
    await readPendingPracticeFundingIntent("investor_a");

  assert.equal(saved.operationId, deposit.operationId);
  assert.equal(saved.amount, 200);
});

await check("SAME_OPERATION_IDEMPOTENT", async () => {
  const before = writes;

  const result =
    await reservePendingPracticeFundingIntent(
      "investor_a",
      deposit
    );

  assert.equal(result.alreadyReserved, true);
  assert.equal(writes, before);
});

await check("CONFLICTING_OPERATION_REJECTED", async () => {
  await assert.rejects(
    reservePendingPracticeFundingIntent(
      "investor_a",
      {
        ...deposit,
        operationId: "fund_test_002"
      }
    ),
    /PRACTICE_PENDING_FUNDING_CONFLICT/
  );
});

await check("SAME_ID_DIFFERENT_AMOUNT_REJECTED", async () => {
  await assert.rejects(
    reservePendingPracticeFundingIntent(
      "investor_a",
      {
        ...deposit,
        amount: 300
      }
    ),
    /PRACTICE_PENDING_FUNDING_CONFLICT/
  );
});

await check("INVALID_INTENT_REJECTED", async () => {
  assert.throws(
    () => reservePendingPracticeFundingIntent(
      "investor_a",
      {
        ...deposit,
        amount: -10
      }
    ),
    /INVALID_PRACTICE_PENDING_FUNDING_INTENT/
  );
});

await check("FRACTIONAL_CENT_REJECTED", async () => {
  assert.throws(
    () => reservePendingPracticeFundingIntent(
      "investor_a",
      {
        ...deposit,
        amount: 100.005
      }
    ),
    /INVALID_PRACTICE_PENDING_FUNDING_INTENT/
  );
});

await check("MISMATCHED_CLEAR_REJECTED", async () => {
  await assert.rejects(
    clearPendingPracticeFundingIntent(
      "investor_a",
      {
        ...deposit,
        amount: 300
      }
    ),
    /PRACTICE_PENDING_FUNDING_CONFLICT/
  );

  assert.ok(
    await readPendingPracticeFundingIntent("investor_a")
  );
});

await check("OWNER_SWITCH_REJECTED", async () => {
  activeOwner = "investor_b";

  await assert.rejects(
    readPendingPracticeFundingIntent("investor_a"),
    /PRACTICE_OWNER_CHANGED/
  );

  assert.equal(
    await readPendingPracticeFundingIntent("investor_b"),
    null
  );

  activeOwner = "investor_a";

  assert.equal(
    (
      await readPendingPracticeFundingIntent("investor_a")
    ).operationId,
    deposit.operationId
  );
});

await check("CLEAR_FAILURE_PRESERVES_INTENT", async () => {
  failRemoveOnce = true;

  await assert.rejects(
    clearPendingPracticeFundingIntent(
      "investor_a",
      deposit
    ),
    /INJECTED_INTENT_REMOVE_FAILURE/
  );

  assert.ok(
    await readPendingPracticeFundingIntent("investor_a")
  );
});

await check("MATCHED_CLEAR_SUCCEEDS", async () => {
  const result =
    await clearPendingPracticeFundingIntent(
      "investor_a",
      deposit
    );

  assert.equal(result.cleared, true);
  assert.equal(
    await readPendingPracticeFundingIntent("investor_a"),
    null
  );
});

await check("CLEAR_EMPTY_IS_NOOP", async () => {
  const result =
    await clearPendingPracticeFundingIntent(
      "investor_a",
      deposit
    );

  assert.equal(result.cleared, false);
});

await check("WRITE_FAILURE_DOES_NOT_RESERVE", async () => {
  failWriteOnce = true;

  await assert.rejects(
    reservePendingPracticeFundingIntent(
      "investor_a",
      deposit
    ),
    /INJECTED_INTENT_WRITE_FAILURE/
  );

  assert.equal(
    await readPendingPracticeFundingIntent("investor_a"),
    null
  );
});

await check("RETRY_AFTER_WRITE_FAILURE", async () => {
  const result =
    await reservePendingPracticeFundingIntent(
      "investor_a",
      deposit
    );

  assert.equal(result.alreadyReserved, false);
  assert.equal(
    (
      await readPendingPracticeFundingIntent("investor_a")
    ).operationId,
    deposit.operationId
  );
});

await check("CORRUPT_JSON_REJECTED", async () => {
  const record = records.get("investor_a");
  const original = record.get(KEY);

  record.set(KEY, "{corrupt");

  try {
    await assert.rejects(
      readPendingPracticeFundingIntent("investor_a"),
      /INVALID_PRACTICE_PENDING_FUNDING_JSON/
    );
  } finally {
    record.set(KEY, original);
  }
});

await check("CONCURRENT_CONFLICT_SERIALIZED", async () => {
  await clearPendingPracticeFundingIntent(
    "investor_a",
    deposit
  );

  const first = {
    operationId: "fund_concurrent_a",
    type: "PRACTICE_DEPOSIT",
    amount: 50
  };

  const second = {
    operationId: "fund_concurrent_b",
    type: "PRACTICE_DEPOSIT",
    amount: 60
  };

  const results = await Promise.allSettled([
    reservePendingPracticeFundingIntent(
      "investor_a",
      first
    ),
    reservePendingPracticeFundingIntent(
      "investor_a",
      second
    )
  ]);

  assert.equal(
    results.filter(item => item.status === "fulfilled").length,
    1
  );

  assert.equal(
    results.filter(item => item.status === "rejected").length,
    1
  );

  assert.equal(
    (
      await readPendingPracticeFundingIntent("investor_a")
    ).operationId,
    first.operationId
  );
});

console.log(
  `C78CH_R8E1E=${passed}/16_PASS`
);
console.log("PRODUCTION_STORAGE_MODIFICATIONS=NO");
