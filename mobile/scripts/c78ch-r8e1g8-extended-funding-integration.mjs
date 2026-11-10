import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceTextModule, SyntheticModule } from "node:vm";

const root = new URL("../src/features/investor/", import.meta.url);
const modules = new Map();
const records = new Map();

let failEvidenceOnce = false;
let passed = 0;

const storage = {
  async getItem(key) {
    return records.get(key) ?? null;
  },
  async setItem(key, value) {
    if (
      failEvidenceOnce &&
      key.endsWith(":practiceFundingEvents")
    ) {
      failEvidenceOnce = false;
      throw new Error("INJECTED_EVIDENCE_FAILURE");
    }
    records.set(key, value);
  },
  async removeItem(key) {
    records.delete(key);
  }
};

const asyncStorage = new SyntheticModule(
  ["default"],
  function () {
    this.setExport("default", storage);
  },
  { identifier: "memory-async-storage" }
);

function load(name) {
  if (modules.has(name)) return modules.get(name);

  const filename = name.endsWith(".js") ? name : name + ".js";

  const module = new SourceTextModule(
    readFileSync(new URL(filename, root), "utf8"),
    { identifier: filename }
  );

  modules.set(name, module);
  return module;
}

async function linker(specifier) {
  if (
    specifier ===
    "@react-native-async-storage/async-storage"
  ) {
    return asyncStorage;
  }

  assert.ok(
    specifier.startsWith("./"),
    "Unexpected external import: " + specifier
  );

  return load(specifier.slice(2).replace(/\.js$/, ""));
}

const coordinator = load("practiceFundingRecoveryCoordinator");
const runtime = load("practiceAdmissionRuntime");

await coordinator.link(linker);
await coordinator.evaluate();

const {
  submitPracticeFundingWithRecovery,
  recoverPendingPracticeFunding,
  retryPendingPracticeFunding
} = coordinator.namespace;

const { createTrustedPracticeAuthBridge } = runtime.namespace;

let verifiedOwner = "investor_a";

const bridge = createTrustedPracticeAuthBridge({
  async requestLogin() {
    return { accessToken: "test-token" };
  },
  async readStoredToken() {
    return "test-token";
  },
  async verifyCurrentUser() {
    return {
      id: verifiedOwner,
      status: "ACTIVE"
    };
  },
  async commitSession() {},
  async clearSession() {}
});

function key(owner, name) {
  return `gatecep:${owner}:${name}`;
}

function initialize(owner, cash) {
  records.set(
    key(owner, "practicePortfolio"),
    JSON.stringify({
      status: "ACTIVE",
      holdings: [],
      availableCash: cash,
      practiceRevision: 0,
      practiceOperations: {}
    })
  );
}

function portfolio(owner) {
  return JSON.parse(
    records.get(key(owner, "practicePortfolio"))
  );
}

function events(owner) {
  return JSON.parse(
    records.get(key(owner, "practiceFundingEvents")) || "[]"
  );
}

function pending(owner) {
  const raw = records.get(
    key(owner, "practicePendingFundingIntent")
  );
  return raw ? JSON.parse(raw) : null;
}

async function check(name, work) {
  await work();
  passed++;
  console.log("PASS=" + name);
}

initialize("investor_a", 100);
initialize("investor_b", 500);

await bridge.login({});

await check("REAL_DEPOSIT", async () => {
  const result = await submitPracticeFundingWithRecovery({
    owner: "investor_a",
    operationId: "integration_deposit_1",
    type: "PRACTICE_DEPOSIT",
    amount: 25
  });

  assert.equal(result.verified, true);
  assert.equal(portfolio("investor_a").availableCash, 125);
  assert.equal(events("investor_a").length, 1);
  assert.equal(pending("investor_a"), null);
});

await check("REAL_WITHDRAWAL", async () => {
  const result = await submitPracticeFundingWithRecovery({
    owner: "investor_a",
    operationId: "integration_withdraw_1",
    type: "PRACTICE_WITHDRAWAL",
    amount: 10
  });

  assert.equal(result.verified, true);
  assert.equal(portfolio("investor_a").availableCash, 115);
  assert.equal(events("investor_a").length, 2);
});

await check("SAME_ID_CONCURRENT_SUBMISSIONS", async () => {
  const results = await Promise.allSettled([
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_race_1",
      type: "PRACTICE_DEPOSIT",
      amount: 20
    }),
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_race_1",
      type: "PRACTICE_DEPOSIT",
      amount: 20
    })
  ]);

  assert.equal(
    results.filter(item => item.status === "fulfilled").length,
    1
  );
  assert.equal(
    results.filter(item => item.status === "rejected").length,
    1
  );
  assert.equal(portfolio("investor_a").availableCash, 135);
  assert.equal(
    events("investor_a").filter(
      event => event.operationId === "integration_race_1"
    ).length,
    1
  );
  assert.equal(pending("investor_a"), null);
});

await check("EVIDENCE_FAILURE_RECOVERED_ONCE", async () => {
  failEvidenceOnce = true;

  await assert.rejects(
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_recovery_1",
      type: "PRACTICE_DEPOSIT",
      amount: 15
    }),
    /INJECTED_EVIDENCE_FAILURE/
  );

  assert.equal(portfolio("investor_a").availableCash, 150);
  assert.ok(pending("investor_a"));

  const result =
    await recoverPendingPracticeFunding("investor_a");

  assert.equal(result.pending, false);
  assert.equal(portfolio("investor_a").availableCash, 150);
  assert.equal(pending("investor_a"), null);
  assert.equal(
    events("investor_a").filter(
      event => event.operationId === "integration_recovery_1"
    ).length,
    1
  );
});

await check("OWNER_ISOLATION_AND_LOGOUT", async () => {
  assert.equal(portfolio("investor_b").availableCash, 500);

  await assert.rejects(
    submitPracticeFundingWithRecovery({
      owner: "investor_b",
      operationId: "unauthorized_1",
      type: "PRACTICE_DEPOSIT",
      amount: 100
    }),
    /PRACTICE_OWNER_CHANGED|SESSION_NOT_READY/
  );

  await bridge.logout();

  await assert.rejects(
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "logged_out_1",
      type: "PRACTICE_DEPOSIT",
      amount: 10
    }),
    /PRACTICE_OWNER_CHANGED|SESSION_NOT_READY/
  );

  assert.equal(portfolio("investor_a").availableCash, 150);
  assert.equal(portfolio("investor_b").availableCash, 500);
});

await check("SUBCENT_AMOUNT_CONTRACT", async () => {
  verifiedOwner = "investor_a";
  await bridge.login({});

  const before = portfolio("investor_a").availableCash;

  let rejected = false;

  try {
    await submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_subcent_1",
      type: "PRACTICE_DEPOSIT",
      amount: 0.001
    });
  } catch {
    rejected = true;
  }

  assert.equal(
    rejected,
    true,
    "DEFECT: SUBCENT_AMOUNT_NOT_REJECTED"
  );

  assert.equal(portfolio("investor_a").availableCash, before);
  assert.equal(pending("investor_a"), null);
});


await check("CONFLICTING_IDS_CONCURRENT", async () => {
  const before = portfolio("investor_a").availableCash;

  const results = await Promise.allSettled([
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_conflict_a",
      type: "PRACTICE_DEPOSIT",
      amount: 7
    }),
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_conflict_b",
      type: "PRACTICE_DEPOSIT",
      amount: 9
    })
  ]);

  const successes = results.filter(
    result => result.status === "fulfilled"
  );

  assert.equal(
    successes.length,
    1,
    "CONFLICTING_IDS_BOTH_ACCEPTED"
  );

  const expectedIncrease =
    successes[0].value.event?.amount ??
    (
      events("investor_a").some(
        event => event.operationId === "integration_conflict_a"
      ) ? 7 : 9
    );

  assert.equal(
    portfolio("investor_a").availableCash,
    before + expectedIncrease
  );

  assert.equal(pending("investor_a"), null);
});

await check("INSUFFICIENT_WITHDRAWAL", async () => {
  const before = portfolio("investor_a").availableCash;

  await assert.rejects(
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_overdraw_1",
      type: "PRACTICE_WITHDRAWAL",
      amount: before + 100
    })
  );

  assert.equal(
    portfolio("investor_a").availableCash,
    before
  );

  const recovery =
    await recoverPendingPracticeFunding("investor_a");

  assert.equal(recovery.pending, true);
  assert.equal(recovery.requiresRetry, true);
});

await check("UNAPPLIED_PENDING_RETRY", async () => {
  const pendingIntent = pending("investor_a");

  assert.equal(
    pendingIntent.operationId,
    "integration_overdraw_1"
  );

  await assert.rejects(
    retryPendingPracticeFunding("investor_a")
  );

  assert.ok(pending("investor_a"));

  // This operation is intentionally still pending.
  // No new operation may silently replace its identity.
  await assert.rejects(
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_blocked_1",
      type: "PRACTICE_DEPOSIT",
      amount: 1
    }),
    /PRACTICE_PENDING_FUNDING_REQUIRES_RECOVERY/
  );
});

await check("VERY_SMALL_AMOUNT_BOUNDARY", async () => {
  // Existing overdraw intent must remain unchanged.
  const original = JSON.stringify(pending("investor_a"));

  await assert.rejects(
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      operationId: "integration_tiny_1",
      type: "PRACTICE_DEPOSIT",
      amount: 1e-10
    })
  );

  assert.equal(
    JSON.stringify(pending("investor_a")),
    original
  );
});

await check("REAL_STORAGE_KEY_ISOLATION", async () => {
  for (const key of records.keys()) {
    assert.match(
      key,
      /^gatecep:investor_[ab]:practice/
    );
  }

  assert.equal(
    portfolio("investor_b").availableCash,
    500
  );
});

console.log("TOTAL_PASS=" + passed);
console.log("C78CH_R8E1G8=PASS");
console.log("REAL_INVESTOR_STORAGE_TOUCHED=NO");
