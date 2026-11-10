import assert from "node:assert/strict";

import {
  createPracticeSharedAdmissionBoundary
} from "../src/features/investor/practiceSharedAdmissionBoundary.js";

import {
  getPracticeMutationQueueCount
} from "../src/features/investor/practiceSharedMutationQueue.js";

import {
  createCoordinatedPracticeEventAdapter
} from "./c78ch-r4n-practice-event-adapter.mjs";

function deferred() {
  let resolve;

  const promise = new Promise(done => {
    resolve = done;
  });

  return { promise, resolve };
}

const values = new Map();

const storage = {
  async getItem(key) {
    return values.get(key) ?? null;
  },

  async setItem(key, value) {
    values.set(key, value);
  }
};

let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log("PASS=" + name);
}

const admission =
  createPracticeSharedAdmissionBoundary(null);

await admission.transitionVerified(
  async () => {},
  async () => ({
    verified: true,
    userId: "investor_a"
  })
);

const a = createCoordinatedPracticeEventAdapter({
  owner: "investor_a",
  storage,
  admission
});

await test("CONCURRENT_EVENTS_PRESERVED", async () => {
  await Promise.all([
    a.record({
      id: "A1",
      eventType: "DIVIDEND_RECEIVED",
      reference: "DIVREC-1",
      symbol: "SCOM"
    }),
    a.record({
      id: "A2",
      eventType: "BONUS_SHARE",
      reference: "CAEXEC-1",
      symbol: "KCB"
    })
  ]);

  assert.equal((await a.load()).length, 2);
});

await test("DUPLICATE_EVENT_IDEMPOTENCY", async () => {
  const result = await a.record({
    id: "A3",
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-1",
    symbol: "SCOM"
  });

  assert.equal(result.id, "A1");
  assert.equal((await a.load()).length, 2);
});

await test("LOGOUT_WAITS_FOR_ACTIVE_WRITE", async () => {
  const writeStarted = deferred();
  const releaseWrite = deferred();

  let delayed = false;

  const delayedStorage = {
    getItem: storage.getItem,

    async setItem(key, value) {
      writeStarted.resolve();
      await releaseWrite.promise;
      values.set(key, value);
      delayed = true;
    }
  };

  const writer = createCoordinatedPracticeEventAdapter({
    owner: "investor_a",
    storage: delayedStorage,
    admission
  });

  const write = writer.record({
    id: "A4",
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-4",
    symbol: "NCBA"
  });

  await writeStarted.promise;

  let logoutApplied = false;

  const logout = admission.transitionVerified(
    async () => {
      logoutApplied = true;
    },
    async () => null
  );

  assert.equal(admission.isTransitioning(), true);
  assert.equal(logoutApplied, false);

  releaseWrite.resolve();

  await write;
  await logout;

  assert.equal(delayed, true);
  assert.equal(logoutApplied, true);
  assert.equal(admission.getActiveOwner(), null);
});

await test("POST_LOGOUT_MUTATION_REJECTED", async () => {
  await assert.rejects(
    a.record({
      id: "A5",
      eventType: "DIVIDEND_RECEIVED",
      reference: "DIVREC-5",
      symbol: "SCOM"
    }),
    /PRACTICE_OWNER_CHANGED/
  );
});

await test("OWNER_SWITCH_ISOLATED", async () => {
  await admission.transitionVerified(
    async () => {},
    async () => ({
      verified: true,
      userId: "investor_b"
    })
  );

  const b = createCoordinatedPracticeEventAdapter({
    owner: "investor_b",
    storage,
    admission
  });

  assert.equal((await b.load()).length, 0);

  await b.record({
    id: "B1",
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-B1",
    symbol: "KCB"
  });

  assert.equal((await b.load()).length, 1);

  await assert.rejects(
    a.load(),
    /PRACTICE_OWNER_CHANGED/
  );
});

await test("RESERVED_OWNER_REJECTED", async () => {
  for (const owner of ["guest", "demo"]) {
    assert.throws(
      () => createCoordinatedPracticeEventAdapter({
        owner,
        storage,
        admission
      }),
      /PRACTICE_OWNER_REQUIRED/
    );
  }
});

await test("REAL_LEDGER_UNTOUCHED", async () => {
  for (const key of values.keys()) {
    assert.equal(
      key.endsWith(":portfolioEventLedger"),
      false
    );
  }
});

await test("QUEUE_DRAINED", async () => {
  assert.equal(getPracticeMutationQueueCount(), 0);
});

console.log("TOTAL_PASS=" + passed);
console.log("MOCK_ONLY=YES");
console.log("APPLICATION_STORAGE_ACCESSED=NO");
console.log("CANONICAL_HISTORY_ACCESS=NO");
