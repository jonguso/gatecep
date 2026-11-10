import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const source = readFileSync(
  new URL("../src/modules/broker-links/brokerLinks.repository.js", import.meta.url),
  "utf8"
);

const match = source.match(
  /INSERT INTO user_broker_links \([\s\S]*?RETURNING[\s\S]*?updated_at AS "updatedAt"/
);

assert.ok(match, "Repository INSERT SQL not found");

const insertSQL = match[0];

assert.match(
  insertSQL,
  /ON CONFLICT\s*\(\s*user_id,\s*broker\s*\)/
);

function sql(command) {
  return execFileSync(
    "docker",
    [
      "exec", "-i", "gatecep-brokerlink-004z",
      "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
      "-U", "gatecep_test",
      "-d", "gatecep_brokerlink_test",
      "-At", "-c", command
    ],
    { encoding: "utf8" }
  ).trim();
}

sql(`
  CREATE TABLE IF NOT EXISTS user_broker_links (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    broker TEXT NOT NULL,
    client_number TEXT NOT NULL,
    cds_number TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    UNIQUE (user_id, broker),
    UNIQUE (user_id, id)
  )
`);

function quote(value) {
  return "'" + value.replaceAll("'", "''") + "'";
}

function execute(id, broker, client, cds) {
  let query = insertSQL;

  const values = [
    id, "synthetic-investor", broker, client, cds
  ];

  for (let index = 5; index >= 1; index--) {
    query = query.replaceAll(
      "$" + index,
      quote(values[index - 1])
    );
  }

  return sql(query);
}

const aib = execute(
  "aib-original", "AIB-AXYS",
  "AIB-TEST", "CDS-TEST"
);

assert.match(aib, /aib-original/);
console.log("AIB_CREATED=PASS");

const abc = execute(
  "abc-original", "ABC",
  "23032", "CDS-TEST"
);

assert.match(abc, /abc-original/);
console.log("ABC_CREATED=PASS");

const reconnect = execute(
  "abc-new-id", "ABC",
  "23032", "CDS-TEST"
);

assert.match(reconnect, /abc-original/);
assert.doesNotMatch(reconnect, /abc-new-id/);

console.log("EXISTING_UUID_PRESERVED=PASS");

const wrongClient = execute(
  "abc-wrong-client", "ABC",
  "DIFFERENT", "CDS-TEST"
);

assert.equal(wrongClient, "");
console.log("CLIENT_CONFLICT_REJECTED=PASS");

const wrongCds = execute(
  "abc-wrong-cds", "ABC",
  "23032", "DIFFERENT-CDS"
);

assert.equal(wrongCds, "");
console.log("CDS_CONFLICT_REJECTED=PASS");

const state = sql(`
  SELECT broker || '|' || id || '|' ||
         client_number || '|' || cds_number
  FROM user_broker_links
  WHERE user_id = 'synthetic-investor'
  ORDER BY broker
`);

assert.equal(
  state,
  "ABC|abc-original|23032|CDS-TEST\n" +
  "AIB-AXYS|aib-original|AIB-TEST|CDS-TEST"
);

console.log("BROKER_LINKS_UNCHANGED=PASS");
console.log("PRODUCTION_DATABASE_WRITE=NO");
console.log("POSTPROD_MOBILE_004Z7=PASS");
