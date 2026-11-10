import assert from "node:assert/strict";

import {
  createPracticeEventAdapter
} from "./c78ch-r4j-practice-event-adapter.mjs";

const values = new Map();

const storage = {
  async getItem(key) {
    return values.get(key) ?? null;
  },

  async setItem(key, value) {
    values.set(key, value);
  }
};

let owner = "investor_a";
let admitted = true;

function admission() {
  if (!admitted) {
    throw new Error("PRACTICE_ADMISSION_REVOKED");
  }

  return owner;
}

const a = createPracticeEventAdapter({
  owner: "investor_a",
  storage,
  assertAdmitted: admission
});

const b = createPracticeEventAdapter({
  owner: "investor_b",
  storage,
  assertAdmitted: admission
});

let passed = 0;

async function test(label, fn) {
  await fn();
  passed++;
  console.log("PASS=" + label);
}

await test("OWNER_A_EVENT", async () => {
  const event = await a.record({
    id: "EVT-1",
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-1",
    symbol: "SCOM",
    cashImpact: 100
  });

  assert.equal(event.isPractice, true);
  assert.equal((await a.load()).length, 1);
});

await test("DUPLICATE_REFERENCE", async () => {
  const event = await a.record({
    id: "EVT-2",
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-1",
    symbol: "SCOM",
    cashImpact: 100
  });

  assert.equal(event.id, "EVT-1");
  assert.equal((await a.load()).length, 1);
});

await test("CORPORATE_ACTION_EVENT", async () => {
  await a.record({
    id: "EVT-3",
    eventType: "BONUS_SHARE",
    reference: "CAEXEC-1",
    symbol: "SCOM",
    quantity: 10
  });

  assert.equal((await a.load()).length, 2);
});

await test("CROSS_OWNER_REJECTION", async () => {
  owner = "investor_b";

  await assert.rejects(
    a.load(),
    /PRACTICE_OWNER_CHANGED/
  );

  assert.equal((await b.load()).length, 0);
});

await test("OWNER_B_INDEPENDENT_EVENT", async () => {
  await b.record({
    id: "EVT-B1",
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-B1",
    symbol: "KCB",
    cashImpact: 50
  });

  assert.equal((await b.load()).length, 1);
});

await test("MISSING_OWNER_REJECTED", async () => {
  assert.throws(
    () => createPracticeEventAdapter({
      owner: "",
      storage,
      assertAdmitted: admission
    }),
    /PRACTICE_OWNER_REQUIRED/
  );
});

await test("RESERVED_OWNERS_REJECTED", async () => {
  for (const invalid of ["guest", "demo"]) {
    assert.throws(
      () => createPracticeEventAdapter({
        owner: invalid,
        storage,
        assertAdmitted: admission
      }),
      /PRACTICE_OWNER_REQUIRED/
    );
  }
});

await test("AUTH_TRANSITION_REJECTED", async () => {
  admitted = false;

  await assert.rejects(
    b.record({
      eventType: "DIVIDEND_RECEIVED",
      reference: "DIVREC-B2",
      symbol: "KCB"
    }),
    /PRACTICE_ADMISSION_REVOKED/
  );
});

await test("REAL_LEDGER_UNTOUCHED", async () => {
  assert.equal(
    values.has("gatecep:investor_a:portfolioEventLedger"),
    false
  );

  assert.equal(
    values.has("gatecep:investor_b:portfolioEventLedger"),
    false
  );
});

console.log("TOTAL_PASS=" + passed);
console.log("APPLICATION_STORAGE_ACCESSED=NO");
console.log("CANONICAL_HISTORY_ACCESS=NO");
console.log("MOCK_ONLY=YES");
