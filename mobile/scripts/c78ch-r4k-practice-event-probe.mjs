import assert from "node:assert/strict";

import {
  createPracticeEventAdapter
} from "./c78ch-r4j-practice-event-adapter.mjs";

function deferred() {
  let resolve;

  const promise = new Promise(
    done => { resolve = done; }
  );

  return { promise, resolve };
}

async function concurrencyProbe() {
  const values = new Map();

  const bothRead = deferred();
  const releaseReads = deferred();

  let reads = 0;

  const storage = {
    async getItem(key) {
      const snapshot = values.get(key) ?? null;

      reads++;

      if (reads === 2) {
        bothRead.resolve();
      }

      await releaseReads.promise;

      return snapshot;
    },

    async setItem(key, value) {
      values.set(key, value);
    }
  };

  const adapter = createPracticeEventAdapter({
    owner: "investor_a",
    storage,
    assertAdmitted: () => "investor_a"
  });

  const first = adapter.record({
    id: "EVENT-A",
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-A",
    symbol: "SCOM"
  });

  const second = adapter.record({
    id: "EVENT-B",
    eventType: "BONUS_SHARE",
    reference: "CAEXEC-B",
    symbol: "KCB"
  });

  await bothRead.promise;
  releaseReads.resolve();

  await Promise.all([first, second]);

  const events = JSON.parse(
    values.get(adapter.key)
  );

  assert.equal(reads, 2);

  console.log(
    "CONCURRENT_EXPECTED_EVENTS=2"
  );

  console.log(
    "CONCURRENT_ACTUAL_EVENTS=" + events.length
  );

  console.log(
    "CONCURRENT_WRITE_SERIALIZATION=" +
    (events.length === 2 ? "PASS" : "NOT_IMPLEMENTED")
  );
}

async function transitionProbe() {
  const values = new Map();

  const writeStarted = deferred();
  const releaseWrite = deferred();

  let admitted = true;

  const storage = {
    async getItem(key) {
      return values.get(key) ?? null;
    },

    async setItem(key, value) {
      writeStarted.resolve();

      await releaseWrite.promise;

      values.set(key, value);
    }
  };

  const adapter = createPracticeEventAdapter({
    owner: "investor_a",
    storage,
    assertAdmitted: () => {
      if (!admitted) {
        throw new Error("PRACTICE_ADMISSION_REVOKED");
      }

      return "investor_a";
    }
  });

  const pending = adapter.record({
    id: "EVENT-TRANSITION",
    eventType: "DIVIDEND_RECEIVED",
    reference: "DIVREC-TRANSITION",
    symbol: "SCOM"
  });

  await writeStarted.promise;

  admitted = false;
  releaseWrite.resolve();

  await assert.rejects(
    pending,
    /PRACTICE_ADMISSION_REVOKED/
  );

  console.log(
    "TRANSITION_PROMISE_REJECTED=YES"
  );

  console.log(
    "TRANSITION_STORAGE_WRITE_OCCURRED=" +
    (values.has(adapter.key) ? "YES" : "NO")
  );
}

await concurrencyProbe();
await transitionProbe();

console.log("MOCK_ONLY=YES");
console.log("APPLICATION_STORAGE_ACCESSED=NO");
console.log("CANONICAL_HISTORY_ACCESS=NO");
console.log("C78CH_R4K=PROBE_COMPLETE");
