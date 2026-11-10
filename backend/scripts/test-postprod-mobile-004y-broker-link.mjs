import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(
  new URL(
    "../src/modules/broker-links/brokerLinks.repository.js",
    import.meta.url
  ),
  "utf8"
);

let response = { rows: [] };
let captured = null;

const pool = {
  async query(sql, params) {
    captured = { sql, params };
    return response;
  }
};

const executable = source
  .replace(/^import .*;$/gm, "")
  .replace(
    /^export /gm,
    ""
  );

const context = {
  pool,
  uuid: () => "new-test-uuid",
  Error
};

vm.createContext(context);

vm.runInContext(
  executable +
  "\nthis.createBrokerLink = createBrokerLink;",
  context
);

const create = context.createBrokerLink;

function row(id) {
  return {
    id,
    broker: "ABC",
    clientNumber: "23032",
    cdsNumber: "TEST-CDS",
    status: "ACTIVE"
  };
}

response = {
  rows: [row("new-test-uuid")]
};

const created = await create("test-user", {
  broker: "ABC Capital",
  clientNumber: "23032",
  cdsNumber: "TEST-CDS"
});

assert.equal(created.id, "new-test-uuid");
assert.equal(captured.params[2], "ABC");
assert.equal(captured.params[3], "23032");

console.log("NEW_ABC_LINK=PASS");

response = {
  rows: [row("existing-test-uuid")]
};

const existing = await create("test-user", {
  broker: "ABC",
  clientNumber: "23032",
  cdsNumber: "TEST-CDS"
});

assert.equal(existing.id, "existing-test-uuid");

console.log("EXISTING_UUID_PRESERVED=PASS");

response = { rows: [] };

await assert.rejects(
  create("test-user", {
    broker: "ABC",
    clientNumber: "different-client",
    cdsNumber: "TEST-CDS"
  }),
  error =>
    error.code === "BROKER_LINK_IDENTITY_CONFLICT" &&
    error.status === 409
);

console.log("CLIENT_IDENTITY_CONFLICT=PASS");

await assert.rejects(
  create("test-user", {
    broker: "ABC",
    clientNumber: "23032",
    cdsNumber: "different-cds"
  }),
  error =>
    error.code === "BROKER_LINK_IDENTITY_CONFLICT" &&
    error.status === 409
);

console.log("CDS_IDENTITY_CONFLICT=PASS");

assert.match(
  captured.sql,
  /ON CONFLICT\s*\(\s*user_id,\s*broker\s*\)/s
);

assert.match(
  captured.sql,
  /IS NOT DISTINCT FROM EXCLUDED\.client_number/
);

assert.match(
  captured.sql,
  /IS NOT DISTINCT FROM EXCLUDED\.cds_number/
);

console.log("SQL_IDENTITY_GUARD=PASS");
console.log("DATABASE_CONNECTION=NONE");
console.log("DATABASE_WRITE=NONE");
console.log("POSTPROD_MOBILE_004Y=PASS");
