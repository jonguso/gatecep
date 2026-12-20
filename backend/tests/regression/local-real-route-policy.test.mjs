import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Exercise the exact middleware without starting the server or connecting
// to a database. Authentication and grants are mocked at their boundaries.
const source = readFileSync(
  new URL("../../src/server.js", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

function evaluateGate(
  text,
  env,
  method,
  path,
  authenticated = true,
  grant = true,
  classification = "REAL"
) {
  const activationStart = text.indexOf(
    "function localRealUatAuthorized() {"
  );

  const activationEnd = text.indexOf(
    "function enforceRealActivationHold() {"
  );

  const gateStart = text.indexOf(
    "app.use((req, res, next) => {\n" +
    "  const classification ="
  );

  const gateEnd = text.indexOf(
    '\napp.use("/user-portfolio", portfolioRoutes);',
    gateStart
  );

  assert.ok(activationStart >= 0);
  assert.ok(activationEnd > activationStart);
  assert.ok(gateStart >= 0);
  assert.ok(gateEnd > gateStart);

  let middleware;
  let result = null;
  const calls = [];

  const context = {
    process: { env },

    app: {
      use(fn) {
        middleware = fn;
      }
    },

    classifyRealRequestPath() {
      return classification;
    },

    authRequired(req, res, next) {
      calls.push("AUTH");

      if (!authenticated) {
        return res.status(401).json({
          code: "MOCK_AUTH_REQUIRED"
        });
      }

      return next();
    },

    realProductionGrantRequired(req, res, next) {
      calls.push("REAL_GRANT");

      if (!grant) {
        return res.status(403).json({
          code: "MOCK_REAL_GRANT_REQUIRED"
        });
      }

      return next();
    }
  };

  vm.runInNewContext(
    text.slice(activationStart, activationEnd) +
    "\n" +
    text.slice(gateStart, gateEnd),
    context
  );

  assert.equal(typeof middleware, "function");

  const res = {
    statusCode: 200,

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(body) {
      result = {
        status: this.statusCode,
        code: body.code
      };

      return this;
    }
  };

  middleware({ method, path }, res, () => {
    result = { status: 200, code: "NEXT" };
  });

  assert.ok(result);

  return { ...result, calls };
}

const local = {
  REAL_LOCAL_UAT_ENABLED: "true",
  REAL_DEPLOYED_UAT_ENABLED: "false",
  REAL_ACCESS_ENABLED: "true",
  NODE_ENV: "development",
  UAT_RELEASE: "HOLD",
  CI: "false"
};

const deployed = {
  REAL_LOCAL_UAT_ENABLED: "false",
  REAL_DEPLOYED_UAT_ENABLED: "true",
  REAL_ACCESS_ENABLED: "true",
  NODE_ENV: "production",
  UAT_RELEASE: "AUTHORIZED",
  RAILWAY_PROJECT_ID: "test-project",
  RAILWAY_ENVIRONMENT_ID: "test-environment",
  GATECEP_UAT_PROJECT_ID: "test-project",
  GATECEP_UAT_ENVIRONMENT_ID: "test-environment"
};


const allowed = { status: 200, code: "NEXT", calls: ["AUTH", "REAL_GRANT"] };
const held = { status: 503, code: "REAL_LOCAL_UAT_ROUTE_HELD", calls: [] };
const inactive = { status: 503, code: "REAL_LOCAL_UAT_NOT_AUTHORIZED", calls: [] };

const routes = [
  // method, exact path, local allowed, deployed allowed
  ["GET", "/user-portfolio", true, true],
  ["GET", "/user-portfolio/accounts", true, true],
  ["GET", "/user-cash", true, true],
  ["GET", "/user-brokers", true, true],
  ["GET", "/transactions/history", true, true],
  ["GET", "/transactions/history/other", false, false],
  ["POST", "/user-brokers", false, true],
  ["POST", "/transactions/history", false, true],
  ["POST", "/transactions/history/authority", false, true],
  ["PUT", "/user-portfolio/authoritative-snapshot", false, true],
  ["DELETE", "/user-brokers", false, false]
];

test("local exact read allowance and local write restrictions", () => {
  for (const [method, path, localAllowed] of routes) {
    assert.deepEqual(
      evaluateGate(source, local, method, path),
      localAllowed ? allowed : held,
      method + " " + path
    );
  }
});

test("deployed UAT route allowance is unchanged", () => {
  for (const [method, path, , deployedAllowed] of routes) {
    assert.deepEqual(
      evaluateGate(source, deployed, method, path),
      deployedAllowed ? allowed : held,
      method + " " + path
    );
  }
});

test("approved REAL routes still require auth and a REAL grant", () => {
  for (const [method, path, canLocal, canDeploy] of routes) {
    for (const [env, canAccess] of [[local, canLocal], [deployed, canDeploy]]) {
      if (!canAccess) continue;
      const unauthorized = evaluateGate(source, env, method, path, false);
      assert.equal(unauthorized.status, 401);
      assert.deepEqual(unauthorized.calls, ["AUTH"]);
      const missingGrant = evaluateGate(source, env, method, path, true, false);
      assert.equal(missingGrant.status, 403);
      assert.deepEqual(missingGrant.calls, ["AUTH", "REAL_GRANT"]);
    }
  }
});

test("local and deployed activation interlocks deny invalid environments", () => {
  const invalid = [
    { ...local, REAL_ACCESS_ENABLED: "false" },
    { ...local, REAL_LOCAL_UAT_ENABLED: "false" },
    { ...local, NODE_ENV: "production" },
    { ...local, UAT_RELEASE: "AUTHORIZED" },
    { ...local, RAILWAY_PROJECT_ID: "present" },
    { ...local, RAILWAY_ENVIRONMENT: "present" },
    { ...local, VERCEL: "1" },
    { ...local, CI: "true" },
    { ...deployed, GATECEP_UAT_PROJECT_ID: "wrong" },
    { ...deployed, GATECEP_UAT_ENVIRONMENT_ID: "wrong" },
    { ...deployed, REAL_ACCESS_ENABLED: "false" }
  ];
  for (const env of invalid) {
    for (const path of ["/user-portfolio", "/user-brokers", "/transactions/history"]) {
      assert.deepEqual(evaluateGate(source, env, "GET", path), inactive);
    }
  }
});

test("unresolved or invalid REAL route classifications fail closed", () => {
  for (const [classification, code] of [
    ["UNRESOLVED", "REAL_ROUTE_CLASSIFICATION_PENDING"],
    ["INVALID", "REAL_ROUTE_POLICY_INVALID"]
  ]) {
    assert.deepEqual(
      evaluateGate(source, local, "GET", "/user-brokers", true, true, classification),
      { status: 503, code, calls: [] }
    );
  }
});
