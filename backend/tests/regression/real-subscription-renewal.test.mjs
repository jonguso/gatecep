import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

import {
  validateAdminExpiryUpdate
} from "../../src/modules/auth/realSubscriptionExpiryPolicy.p9h29f.candidate.js";

import {
  createRealSubscriptionAdmin
} from "../../src/modules/auth/realSubscriptionAdmin.p9h29f.candidate.js";

import {
  createRealSubscriptionPostgresCandidate
} from "../../src/modules/auth/realSubscriptionAdmin.postgres.p9h29f.candidate.js";

const now = "2026-12-20T20:00:00.000Z";
const nowMs = Date.parse(now);

const actor = {
  id: "11111111-1111-4111-8111-111111111111",
  role: "ADMIN",
  status: "ACTIVE"
};

const target = {
  id: "22222222-2222-4222-8222-222222222222",
  role: "USER",
  status: "ACTIVE"
};

const expired = {
  userId: target.id,
  productScope: "REAL_INVESTOR",
  status: "ACTIVE",
  authorizationSource: "ADMIN_UAT",
  version: 7,
  startsAt: "2026-12-01T00:00:00.000Z",
  expiresAt: "2026-12-18T10:47:00.000Z",
  revokedAt: null
};

const active = {
  ...expired,
  startsAt: "2026-12-15T00:00:00.000Z",
  expiresAt: "2026-12-28T00:00:00.000Z"
};

const renewedExpiry =
  "2027-01-19T20:00:00.000Z";

test("expiry renewal, active edits and security boundaries", () => {
  const renewed = validateAdminExpiryUpdate({
    actor,
    entitlement: expired,
    expiresAt: renewedExpiry,
    now
  });

  assert.equal(renewed.startsAt, now);
  assert.equal(renewed.expiresAt, renewedExpiry);

  const edited = validateAdminExpiryUpdate({
    actor,
    entitlement: active,
    expiresAt: "2027-01-10T00:00:00.000Z",
    now
  });

  assert.equal(edited.startsAt, active.startsAt);

  function rejectPolicy(entitlement, expiresAt, principal = actor) {
    assert.throws(() => validateAdminExpiryUpdate({
      actor: principal,
      entitlement,
      expiresAt,
      now
    }));
  }

  rejectPolicy(expired, "2027-01-19T20:00:00.001Z");
  rejectPolicy(expired, now);
  rejectPolicy({ ...expired, status: "SUSPENDED" }, renewedExpiry);
  rejectPolicy({ ...expired, status: "CANCELLED" }, renewedExpiry);
  rejectPolicy({ ...expired, revokedAt: now }, renewedExpiry);
  rejectPolicy({
    ...expired,
    authorizationSource: "VERIFIED_PAYMENT"
  }, renewedExpiry);
  rejectPolicy(expired, renewedExpiry, {
    ...actor,
    role: "USER"
  });

  rejectPolicy(active, "2027-01-15T00:00:00.001Z");
});

async function testTransaction(before, requested, expectedStart, failAudit = false) {
  const events = [];
  let saved;
  let audit;

  const client = {
    async query(sql, args = []) {
      const query = sql.replace(/\s+/g, " ").trim();

      if (query.startsWith("SELECT id, role, status")) {
        assert.ok(
          args[0] === actor.id || args[0] === target.id
        );

        return {
          rows: [args[0] === actor.id ? actor : target]
        };
      }

      if (query.startsWith("SELECT user_id, product_scope")) {
        return {
          rows: [{
            user_id: before.userId,
            product_scope: before.productScope,
            status: before.status,
            authorization_source: before.authorizationSource,
            version: before.version,
            starts_at: before.startsAt,
            expires_at: before.expiresAt,
            revoked_at: before.revokedAt
          }]
        };
      }

      if (query.startsWith(
        "UPDATE public.real_subscription_entitlements"
      )) {
        assert.match(query, /starts_at = \$9/);

        saved = args;
        events.push("SAVE");

        return { rowCount: 1 };
      }

      if (query.startsWith("UPDATE public.auth_real_grants")) {
        events.push("REVOKE_GRANTS");
        return { rowCount: 1 };
      }

      if (query === "COMMIT") {
        events.push("COMMIT");
        return { rowCount: 0 };
      }

      if (query === "ROLLBACK") {
        events.push("ROLLBACK");
        return { rowCount: 0 };
      }

      if (
        query === "BEGIN" ||
        query.startsWith("SET LOCAL")
      ) {
        return { rowCount: 0 };
      }

      throw new Error("UNEXPECTED_MOCK_SQL: " + query);
    },

    release() {}
  };

  const adapter = createRealSubscriptionPostgresCandidate({
    pool: {
      async connect() {
        return client;
      }
    },

    clock: () => nowMs,

    async appendAudit(event, suppliedClient) {
      assert.equal(suppliedClient, client);

      audit = event;
      events.push("AUDIT");

      if (failAudit) throw new Error("MOCK_AUDIT_FAILED");

      return {
        id: "33333333-3333-4333-8333-333333333333",
        actorUserId: event.actorUserId,
        action: event.action,
        targetType: event.targetType,
        targetId: event.targetId
      };
    }
  });

  const service = createRealSubscriptionAdmin({
    adapter,
    clock: () => new Date(now)
  });

  const request = () => service.updateExpiry({
    actor,
    targetUserId: target.id,
    expiresAt: requested,
    reason: "Controlled subscription administration test"
  });

  if (failAudit) {
    await assert.rejects(request, /MOCK_AUDIT_FAILED/);
    assert.deepEqual(events, ["SAVE", "REVOKE_GRANTS", "AUDIT", "ROLLBACK"]);
    return;
  }

  const result = await request();
  assert.equal(result.status, "ACTIVE");
  assert.equal(result.version, before.version + 1);

  assert.equal(saved[0], target.id);
  assert.equal(saved[7].toISOString(), requested);
  assert.equal(saved[8].toISOString(), expectedStart);

  assert.equal(
    audit.action,
    "REAL_ENTITLEMENT_UPDATE_EXPIRY"
  );

  assert.equal(
    audit.beforeState.startsAt,
    Date.parse(before.startsAt)
  );

  assert.equal(
    audit.afterState.startsAt,
    Date.parse(expectedStart)
  );

  assert.equal(audit.afterState.version, before.version + 1);

  assert.deepEqual(events, [
    "SAVE",
    "REVOKE_GRANTS",
    "AUDIT",
    "COMMIT"
  ]);
}


test("expired renewal updates entitlement, revokes grants and audits atomically", async () => {
  await testTransaction(expired, renewedExpiry, now);
});

test("active expiry editing preserves the original subscription start", async () => {
  await testTransaction(active, "2027-01-10T00:00:00.000Z", active.startsAt);
});

test("audit failure rolls back the renewal transaction without committing", async () => {
  await testTransaction(expired, renewedExpiry, now, true);
});

test("administrator editor offers renewal only for expired entitlements", () => {
  const editor = new URL(
    "../../../mobile/src/features/admin/RealSubscriptionAdminEditor.p9h29f.js",
    import.meta.url
  );
  const requireMobile = createRequire(
    new URL("../../../mobile/package.json", import.meta.url)
  );
  const { parse } = requireMobile("@babel/parser");
  const source = readFileSync(editor, "utf8");
  const body = parse(source, {
    sourceType: "module",
    plugins: ["jsx"]
  }).program.body;

  function variable(nodes, name) {
    const matches = nodes.filter(node =>
      node.type === "VariableDeclaration" &&
      node.declarations.some(d => d.id.name === name)
    );
    assert.equal(matches.length, 1, "Missing or ambiguous declaration: " + name);
    return source.slice(matches[0].start, matches[0].end);
  }

  const component = body.find(node =>
    node.type === "ExportDefaultDeclaration" &&
    node.declaration.id?.name === "RealSubscriptionAdminEditor"
  )?.declaration;
  assert.ok(component, "Subscription editor missing");

  const label = body.find(node =>
    node.type === "FunctionDeclaration" &&
    node.id?.name === "subscriptionActionLabel"
  );
  assert.ok(label, "Subscription action label missing");

  const program = [
    variable(body, "ACTION_LABELS"),
    source.slice(label.start, label.end),
    variable(component.body.body, "allowed"),
    "JSON.stringify(allowed.map(action => [action, subscriptionActionLabel(action, record.status)]))"
  ].join("\n");

  const cases = [
    ["NONE", [["activate", "Activate"]]],
    ["ACTIVE", [["suspend", "Suspend"], ["revoke", "Revoke"], ["update-expiry", "Change Expiry"]]],
    ["EXPIRED", [["update-expiry", "Renew Subscription"]]],
    ["SUSPENDED", []],
    ["CANCELLED", []]
  ];
  for (const [status, expected] of cases) {
    assert.deepEqual(
      JSON.parse(vm.runInNewContext(program, { record: { status } })),
      expected,
      status
    );
  }
});
