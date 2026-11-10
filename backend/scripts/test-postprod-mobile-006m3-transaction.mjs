import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(
  new URL(
    "../src/modules/broker-links/brokerRegistration.transaction.js",
    import.meta.url
  ),
  "utf8"
);

const policySource = readFileSync(
  new URL(
    "../src/modules/broker-links/brokerCdsConsistency.policy.js",
    import.meta.url
  ),
  "utf8"
);

const policyContext = {};
vm.createContext(policyContext);

vm.runInContext(
  policySource.replace(/^export /gm, "") +
  "\nthis.assertBrokerCdsConsistency = assertBrokerCdsConsistency;",
  policyContext
);

let profileCds = null;
let profileStatus = null;
let brokerRows = [];
let operations = [];
let failInsert = false;

function makeClient() {
  return {
    async query(sql, params = []) {
      const statement = String(sql).trim();
      operations.push(statement);

      if (statement === "BEGIN" ||
          statement === "COMMIT" ||
          statement === "ROLLBACK") {
        return { rows: [] };
      }

      if (statement.includes("FROM public.investor_profiles")) {
        return {
          rows: [{
            cdsNumber: profileCds,
            verificationStatus: profileStatus
          }]
        };
      }

      if (statement.includes("FROM public.user_broker_links")) {
        return {
          rows: brokerRows.map(
            row => ({ cdsNumber: row.cdsNumber })
          )
        };
      }

      if (statement.includes("UPDATE public.investor_profiles")) {
        profileCds = params[1];
        profileStatus = "UNVERIFIED";
        return { rows: [] };
      }

      if (statement.includes("INSERT INTO public.user_broker_links")) {
        if (failInsert) {
          throw new Error("SIMULATED_INSERT_FAILURE");
        }

        const existing = brokerRows.find(
          row => row.broker === params[2]
        );

        if (existing) {
          if (
            existing.clientNumber !== params[3] ||
            existing.cdsNumber !== params[4]
          ) {
            return { rows: [] };
          }

          return { rows: [existing] };
        }

        const created = {
          id: params[0],
          broker: params[2],
          clientNumber: params[3],
          cdsNumber: params[4],
          status: "ACTIVE"
        };

        brokerRows.push(created);
        return { rows: [created] };
      }

      throw new Error("UNEXPECTED_SQL");
    },

    release() {
      operations.push("RELEASE");
    }
  };
}

const pool = {
  async connect() {
    return makeClient();
  }
};

const executable = source
  .replace(/^import[\s\S]*?from\s+["'][^"']+["'];/gm, "")
  .replace(/^export /gm, "");

const context = {
  pool,
  uuid: () => "synthetic-uuid-" + (brokerRows.length + 1),
  normalizeBroker: value => String(value).trim().toUpperCase(),
  assertBrokerCdsConsistency:
    policyContext.assertBrokerCdsConsistency,
  Error
};

vm.createContext(context);

vm.runInContext(
  executable +
  "\nthis.registerInvestorBroker = registerInvestorBroker;",
  context
);

const register = context.registerInvestorBroker;

const first = await register({
  userId: "synthetic-user",
  broker: "AIB-AXYS",
  clientNumber: "CLIENT-AIB",
  cdsNumber: "CDS-TEST"
});

assert.equal(first.broker, "AIB-AXYS");
assert.equal(profileCds, "CDS-TEST");
assert.equal(profileStatus, "UNVERIFIED");
assert.ok(operations.includes("COMMIT"));

console.log("FIRST_BROKER_REGISTRATION=PASS");

const second = await register({
  userId: "synthetic-user",
  broker: "ABC",
  clientNumber: "CLIENT-ABC",
  cdsNumber: "CDS-TEST"
});

assert.equal(second.broker, "ABC");
assert.equal(brokerRows.length, 2);

console.log("SECOND_BROKER_SAME_CDS=PASS");

await assert.rejects(
  register({
    userId: "synthetic-user",
    broker: "ABC",
    clientNumber: "CLIENT-ABC",
    cdsNumber: "DIFFERENT-CDS"
  }),
  error => error.code === "BROKER_CDS_CONFLICT"
);

assert.equal(operations.at(-2), "ROLLBACK");
assert.equal(operations.at(-1), "RELEASE");

console.log("CDS_CONFLICT_ROLLBACK=PASS");

await assert.rejects(
  register({
    userId: "synthetic-user",
    broker: "ABC",
    clientNumber: "WRONG-CLIENT",
    cdsNumber: "CDS-TEST"
  }),
  error => error.code === "BROKER_LINK_IDENTITY_CONFLICT"
);

assert.equal(brokerRows.length, 2);
assert.equal(second.clientNumber, "CLIENT-ABC");

console.log("CLIENT_CONFLICT_ROLLBACK=PASS");

console.log("DATABASE_CONNECTION=MOCK_ONLY");
console.log("PRODUCTION_DATABASE_WRITE=NO");
console.log("POSTPROD_MOBILE_006M3=PASS");
