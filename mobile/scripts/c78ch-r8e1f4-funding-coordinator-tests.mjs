import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceTextModule, SyntheticModule } from "node:vm";

const source = readFileSync(
  new URL(
    "../src/features/investor/practiceFundingRecoveryCoordinator.js",
    import.meta.url
  ),
  "utf8"
);

const owners = new Map();
let activeOwner = "investor_a";
let failEvidence = false;
let failClear = false;
let failApply = false;
let applied = 0;
let passed = 0;

function createOwner(name, cash = 100) {
  owners.set(name, {
    intent: null,
    portfolio: {
      status: "ACTIVE",
      holdings: [],
      availableCash: cash,
      practiceOperations: {}
    },
    history: []
  });
}

createOwner("investor_a");
createOwner("investor_b", 500);

function state(owner) {
  if (owner !== activeOwner) {
    throw new Error("PRACTICE_OWNER_CHANGED");
  }
  const result = owners.get(owner);
  if (!result) throw new Error("PRACTICE_OWNER_UNKNOWN");
  return result;
}

function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

function equalIntent(a, b) {
  return a.operationId === b.operationId &&
    a.type === b.type &&
    a.amount === b.amount;
}

function makeEvent(id, marker) {
  return {
    id: `practice-funding-${id}`,
    operationId: id,
    operationFingerprint: marker.fingerprint,
    type: marker.type,
    amount: marker.amount,
    previousAvailableCash: marker.previousAvailableCash,
    availableCashAfter: marker.availableCashAfter,
    source: "GATECEP_PRACTICE_FUNDS",
    isPractice: true,
    affectsRealCash: false,
    createdAt: marker.appliedAt
  };
}

async function readPending(owner) {
  return copy(state(owner).intent);
}

async function reservePending(owner, intent) {
  const s = state(owner);
  if (s.intent) {
    if (!equalIntent(s.intent, intent)) {
      throw new Error("PRACTICE_PENDING_FUNDING_CONFLICT");
    }
    return { ...copy(s.intent), alreadyReserved: true };
  }
  s.intent = copy(intent);
  return { ...copy(intent), alreadyReserved: false };
}

async function clearPending(owner, intent) {
  const s = state(owner);
  if (failClear) {
    failClear = false;
    throw new Error("INJECTED_CLEAR_FAILURE");
  }
  if (!s.intent) return { cleared: false };
  if (!equalIntent(s.intent, intent)) {
    throw new Error("PRACTICE_PENDING_FUNDING_CONFLICT");
  }
  s.intent = null;
  return { cleared: true };
}

async function inspect(owner) {
  const s = state(owner);
  const repaired = [];
  for (const [id, marker] of Object.entries(
    s.portfolio.practiceOperations
  )) {
    const expected = makeEvent(id, marker);
    const matches = s.history.filter(
      item => item.id === expected.id ||
        item.operationId === id
    );
    if (matches.length > 1) {
      throw new Error("DUPLICATE_PRACTICE_FUNDING_EVIDENCE");
    }
    if (matches.length === 1) {
      if (JSON.stringify(matches[0]) !== JSON.stringify(expected)) {
        throw new Error("PRACTICE_EVIDENCE_CONFLICT");
      }
    } else {
      if (failEvidence) {
        failEvidence = false;
        throw new Error("INJECTED_EVIDENCE_FAILURE");
      }
      s.history.unshift(expected);
      repaired.push(id);
    }
  }
  return {
    availableCash: s.portfolio.availableCash,
    recoveredCount: repaired.length,
    recoveredOperationIds: repaired
  };
}

async function apply({ owner, operationId, type, amount }) {
  const s = state(owner);
  if (failApply) {
    failApply = false;
    throw new Error("INJECTED_APPLY_FAILURE");
  }
  const ops = s.portfolio.practiceOperations;
  const fingerprint = `${type}:${Math.round(amount * 100)}`;
  let marker = ops[operationId];
  const alreadyApplied = Boolean(marker);

  if (marker && marker.fingerprint !== fingerprint) {
    throw new Error("PRACTICE_OPERATION_CONFLICT");
  }

  if (!marker) {
    const before = s.portfolio.availableCash;
    const after = type === "PRACTICE_DEPOSIT"
      ? before + amount
      : before - amount;
    if (after < 0) {
      throw new Error("INSUFFICIENT_PRACTICE_CASH");
    }
    marker = {
      kind: "PRACTICE_FUNDING",
      fingerprint,
      type,
      amount,
      previousAvailableCash: before,
      availableCashAfter: after,
      appliedAt: "2026-11-02T00:00:00.000Z"
    };
    ops[operationId] = marker;
    s.portfolio.availableCash = after;
    applied++;
  }

  const event = makeEvent(operationId, marker);
  const matches = s.history.filter(
    item => item.id === event.id ||
      item.operationId === operationId
  );
  if (matches.length > 1) {
    throw new Error("DUPLICATE_PRACTICE_FUNDING_EVIDENCE");
  }
  if (matches.length === 1) {
    if (JSON.stringify(matches[0]) !== JSON.stringify(event)) {
      throw new Error("PRACTICE_EVIDENCE_CONFLICT");
    }
  } else {
    if (failEvidence) {
      failEvidence = false;
      throw new Error("INJECTED_EVIDENCE_FAILURE");
    }
    s.history.unshift(event);
  }

  return {
    operationId,
    availableCash: marker.availableCashAfter,
    alreadyApplied,
    event
  };
}

async function withStorage(owner, work) {
  const s = state(owner);
  return work({
    async getItem(key) {
      state(owner);
      if (key === "practicePortfolio") {
        return JSON.stringify(s.portfolio);
      }
      if (key === "practiceFundingEvents") {
        return JSON.stringify(s.history);
      }
      throw new Error("UNEXPECTED_STORAGE_KEY");
    }
  });
}

function synthetic(names, values) {
  return new SyntheticModule(names, function () {
    for (const name of names) {
      this.setExport(name, values[name]);
    }
  });
}

const dependencies = {
  "./practicePendingFundingIntentService": synthetic(
    [
      "readPendingPracticeFundingIntent",
      "reservePendingPracticeFundingIntent",
      "clearPendingPracticeFundingIntent"
    ],
    {
      readPendingPracticeFundingIntent: readPending,
      reservePendingPracticeFundingIntent: reservePending,
      clearPendingPracticeFundingIntent: clearPending
    }
  ),
  "./practiceFundingTransactionService": synthetic(
    [
      "inspectAndRecoverPracticeFunding",
      "applyPracticeFunding"
    ],
    {
      inspectAndRecoverPracticeFunding: inspect,
      applyPracticeFunding: apply
    }
  ),
  "./practiceTransactionStorage": synthetic(
    ["withPracticeTransactionStorage"],
    { withPracticeTransactionStorage: withStorage }
  )
};

const module = new SourceTextModule(source);
await module.link(async specifier => {
  assert.ok(
    Object.prototype.hasOwnProperty.call(dependencies, specifier),
    "Unexpected import: " + specifier
  );
  return dependencies[specifier];
});
await module.evaluate();

const {
  recoverPendingPracticeFunding,
  submitPracticeFundingWithRecovery,
  retryPendingPracticeFunding
} = module.namespace;

async function check(name, work) {
  await work();
  passed++;
  console.log("PASS=" + name);
}

function request(operationId, type = "PRACTICE_DEPOSIT", amount = 20) {
  return {
    owner: "investor_a",
    operationId,
    type,
    amount
  };
}

await check("NO_PENDING_RECOVERY", async () => {
  const result = await recoverPendingPracticeFunding("investor_a");
  assert.equal(result.pending, false);
  assert.equal(result.availableCash, 100);
});

await check("DEPOSIT_VERIFIED_AND_CLEARED", async () => {
  const result = await submitPracticeFundingWithRecovery(
    request("fund_coordinator_01")
  );
  assert.equal(result.verified, true);
  assert.equal(result.availableCash, 120);
  assert.equal(owners.get("investor_a").intent, null);
  assert.equal(applied, 1);
});

await check("WITHDRAWAL_VERIFIED_AND_CLEARED", async () => {
  const result = await submitPracticeFundingWithRecovery(
    request("fund_coordinator_02", "PRACTICE_WITHDRAWAL", 30)
  );
  assert.equal(result.verified, true);
  assert.equal(result.availableCash, 90);
  assert.equal(applied, 2);
});

await check("EVIDENCE_FAILURE_PRESERVES_INTENT", async () => {
  failEvidence = true;
  await assert.rejects(
    submitPracticeFundingWithRecovery(
      request("fund_coordinator_03")
    ),
    /INJECTED_EVIDENCE_FAILURE/
  );
  assert.equal(owners.get("investor_a").intent.operationId,
    "fund_coordinator_03");
  assert.equal(owners.get("investor_a").portfolio.availableCash, 110);
  assert.equal(applied, 3);
});

await check("NEW_OPERATION_BLOCKED_WHILE_PENDING", async () => {
  await assert.rejects(
    submitPracticeFundingWithRecovery(
      request("fund_coordinator_04")
    ),
    /PRACTICE_PENDING_FUNDING_REQUIRES_RECOVERY/
  );
  assert.equal(applied, 3);
});

await check("RECOVERY_REPAIRS_EVIDENCE_WITHOUT_REAPPLY", async () => {
  const result = await recoverPendingPracticeFunding("investor_a");
  assert.equal(result.recovered, true);
  assert.equal(result.availableCash, 110);
  assert.equal(owners.get("investor_a").intent, null);
  assert.equal(applied, 3);
});

await check("APPLY_FAILURE_RETRY_SAME_OPERATION", async () => {
  failApply = true;
  await assert.rejects(
    submitPracticeFundingWithRecovery(
      request("fund_coordinator_05")
    ),
    /INJECTED_APPLY_FAILURE/
  );
  assert.equal(owners.get("investor_a").intent.operationId,
    "fund_coordinator_05");
  const result = await retryPendingPracticeFunding("investor_a");
  assert.equal(result.verified, true);
  assert.equal(result.availableCash, 130);
  assert.equal(applied, 4);
});

await check("CLEAR_FAILURE_PRESERVES_INTENT", async () => {
  failClear = true;
  await assert.rejects(
    submitPracticeFundingWithRecovery(
      request("fund_coordinator_06")
    ),
    /INJECTED_CLEAR_FAILURE/
  );
  assert.equal(owners.get("investor_a").intent.operationId,
    "fund_coordinator_06");
  assert.equal(applied, 5);
});

await check("RETRY_COMPLETED_OPERATION_DOES_NOT_REAPPLY", async () => {
  const result = await retryPendingPracticeFunding("investor_a");
  assert.equal(result.alreadyApplied, true);
  assert.equal(result.verified, true);
  assert.equal(applied, 5);
  assert.equal(owners.get("investor_a").intent, null);
});

await check("UNAPPLIED_PENDING_REQUIRES_RETRY", async () => {
  await reservePending("investor_a", {
    operationId: "fund_coordinator_07",
    type: "PRACTICE_WITHDRAWAL",
    amount: 10
  });
  const result = await recoverPendingPracticeFunding("investor_a");
  assert.equal(result.pending, true);
  assert.equal(result.requiresRetry, true);
  assert.equal(applied, 5);
});

await check("PENDING_WITHDRAWAL_RETRY", async () => {
  const result = await retryPendingPracticeFunding("investor_a");
  assert.equal(result.verified, true);
  assert.equal(result.availableCash, 140);
  assert.equal(applied, 6);
});

await check("NO_PENDING_RETRY_REJECTED", async () => {
  await assert.rejects(
    retryPendingPracticeFunding("investor_a"),
    /PRACTICE_PENDING_FUNDING_NOT_FOUND/
  );
});

await check("OWNER_SWITCH_REJECTED", async () => {
  activeOwner = "investor_b";
  await assert.rejects(
    recoverPendingPracticeFunding("investor_a"),
    /PRACTICE_OWNER_CHANGED/
  );
  assert.equal(owners.get("investor_b").portfolio.availableCash, 500);
  activeOwner = "investor_a";
});

await check("EVIDENCE_CONFLICT_PRESERVES_PENDING", async () => {
  const s = owners.get("investor_a");
  const intent = {
    operationId: "fund_coordinator_08",
    type: "PRACTICE_DEPOSIT",
    amount: 5
  };
  await reservePending("investor_a", intent);
  await apply({ owner: "investor_a", ...intent });
  const event = s.history.find(x => x.operationId === intent.operationId);
  event.amount = 999;

  await assert.rejects(
    recoverPendingPracticeFunding("investor_a"),
    /PRACTICE_EVIDENCE_CONFLICT/
  );
  assert.equal(s.intent.operationId, intent.operationId);
  assert.equal(applied, 7);
});

await check("CONCURRENT_CONFLICTING_SUBMISSIONS", async () => {
  const s = owners.get("investor_a");

  // Remove the deliberately corrupted evidence from the
  // preceding test. Do not alter its funding marker.
  const corruptedId = "fund_coordinator_08";

  s.history = s.history.filter(
    item => item.operationId !== corruptedId
  );

  // Restore valid evidence from the existing marker.
  s.history.unshift(
    makeEvent(
      corruptedId,
      s.portfolio.practiceOperations[corruptedId]
    )
  );

  // Resolve the previous test's completed pending intent.
  // Its restored evidence must be verified before clearing.
  const resolved =
    await recoverPendingPracticeFunding("investor_a");

  assert.equal(resolved.recovered, true);
  assert.equal(s.intent, null);

  // The next submissions now start from a clean intent state.

  const firstIntent = {
    operationId: "fund_concurrent_09",
    type: "PRACTICE_DEPOSIT",
    amount: 15
  };

  const secondIntent = {
    operationId: "fund_concurrent_10",
    type: "PRACTICE_DEPOSIT",
    amount: 25
  };

  const results = await Promise.allSettled([
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      ...firstIntent
    }),
    submitPracticeFundingWithRecovery({
      owner: "investor_a",
      ...secondIntent
    })
  ]);

  assert.equal(
    results.filter(x => x.status === "fulfilled").length,
    1
  );

  assert.equal(
    results.filter(x => x.status === "rejected").length,
    1
  );

  assert.equal(
    results.filter(x => x.status === "rejected")[0]
      .reason.message,
    "PRACTICE_PENDING_FUNDING_CONFLICT"
  );

  assert.equal(s.intent, null);
  assert.equal(
    s.portfolio.practiceOperations[firstIntent.operationId]
      ?.fingerprint,
    "PRACTICE_DEPOSIT:1500"
  );

  assert.equal(
    s.portfolio.practiceOperations[secondIntent.operationId],
    undefined
  );
});

console.log(`C78CH_R8E1F5=${passed}/15_PASS`);
console.log("PRODUCTION_STORAGE_MODIFICATIONS=NO");
