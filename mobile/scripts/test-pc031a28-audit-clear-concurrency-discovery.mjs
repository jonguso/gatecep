import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const KEY = "executionAuditTrail";

const state = {
  storage: new Map(),
  blockRead: false,
  blockedReadResolve: null,
  blockedReadValue: null
};

const context = vm.createContext({
  console,
  Date,
  Error,
  JSON,
  Array,
  Number,
  String,
  Boolean,
  Object,
  Promise,
  Set,
  Map,
  Math
});

context.__state = state;

function moduleFrom(code, identifier) {
  return new vm.SourceTextModule(code, {
    context,
    identifier
  });
}

const storePath = new URL(
  "../src/services/trade/executionAuditStore.js",
  import.meta.url
);

const store = moduleFrom(
  await readFile(storePath, "utf8"),
  storePath.href
);

const storage = moduleFrom(
  `
  export async function userGetItem(key) {
    const current =
      globalThis.__state.storage.get(key) || null;

    if (!globalThis.__state.blockRead) {
      return current;
    }

    globalThis.__state.blockedReadValue =
      current;

    return await new Promise((resolve) => {
      globalThis.__state.blockedReadResolve =
        resolve;
    });
  }

  export async function userSetItem(key, value) {
    globalThis.__state.storage.set(
      key,
      value
    );
  }
  `,
  "mock:user-storage"
);

await storage.link(() => {
  throw new Error(
    "storage has no imports"
  );
});

await store.link(async (specifier) => {
  if (
    specifier === "../auth/userStorage"
  ) {
    return storage;
  }

  throw new Error(
    `Unexpected audit-store dependency: ${specifier}`
  );
});

await storage.evaluate();
await store.evaluate();

const {
  addExecutionAuditEvent,
  loadExecutionAuditTrail,
  clearExecutionAuditTrail
} = store.namespace;


// =========================================================
// Seed existing audit history.
// =========================================================

await addExecutionAuditEvent({
  executionId: "EXEC-A28",
  orderId: "EO-A28-OLD",
  executionMode: "REAL",
  symbol: "SCOM",
  eventType: "REAL_ORDER_QUEUED",
  status: "QUEUED"
});


// =========================================================
// ADD before CLEAR must not resurrect cleared audit history.
// =========================================================

const pendingAdd =
  addExecutionAuditEvent({
    executionId: "EXEC-A28",
    orderId: "EO-A28-NEW",
    executionMode: "REAL",
    symbol: "KCB",
    eventType: "REAL_SUBMISSION_STARTED",
    status: "BROKER_SELECTED"
  });

const pendingClear =
  clearExecutionAuditTrail();

await Promise.all([
  pendingAdd,
  pendingClear
]);

{
  const raw =
    state.storage.get(KEY);

  assert.equal(raw, "");

  const events =
    await loadExecutionAuditTrail();

  assert.equal(events.length, 0);

  console.log(
    "PASS: queued ADD followed by CLEAR leaves no resurrected audit events."
  );
}

console.log();
console.log(
  "PC-031A28 audit clear concurrency discovery completed."
);
