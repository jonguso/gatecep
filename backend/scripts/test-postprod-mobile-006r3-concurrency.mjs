import assert from "node:assert/strict";
import { pool } from "../src/database/db.js";
import {
  registerInvestorBroker
} from "../src/modules/broker-links/brokerRegistration.transaction.js";

const expected = {
  host: "127.0.0.1",
  port: 55439,
  database: "gatecep_brokerlink_test",
  user: "gatecep_test"
};

assert.notEqual(process.env.NODE_ENV, "production");

for (const [key, value] of Object.entries(expected)) {
  assert.equal(
    pool.options[key],
    value,
    `Unsafe database configuration: ${key}`
  );
}

const investorId =
  "00600000-0000-4000-8000-000000000063";

try {
  const identity = await pool.query(`
    SELECT
      current_database() AS database,
      current_user AS username
  `);

  assert.equal(identity.rows[0].database, expected.database);
  assert.equal(identity.rows[0].username, expected.user);

  console.log("ISOLATED_DATABASE_IDENTITY=PASS");

  await pool.query(`
    INSERT INTO public.investor_profiles (user_id)
    VALUES ($1)
    ON CONFLICT (user_id) DO NOTHING
  `, [investorId]);

  const baseline = await pool.query(`
    SELECT cds_number
    FROM public.investor_profiles
    WHERE user_id=$1
  `, [investorId]);

  assert.equal(baseline.rows[0].cds_number, null);

  const existing = await pool.query(`
    SELECT COUNT(*)::int AS count
    FROM public.user_broker_links
    WHERE user_id=$1
  `, [investorId]);

  assert.equal(existing.rows[0].count, 0);

  console.log("CLEAN_CONCURRENCY_BASELINE=PASS");

  const results = await Promise.allSettled([
    registerInvestorBroker({
      userId: investorId,
      broker: "AIB-AXYS",
      clientNumber: "CLIENT-AIB-006R3",
      cdsNumber: "CDS-A-006R3"
    }),
    registerInvestorBroker({
      userId: investorId,
      broker: "ABC",
      clientNumber: "CLIENT-ABC-006R3",
      cdsNumber: "CDS-B-006R3"
    })
  ]);

  const successful = results.filter(
    result => result.status === "fulfilled"
  );

  const rejected = results.filter(
    result => result.status === "rejected"
  );

  assert.equal(successful.length, 1);
  assert.equal(rejected.length, 1);

  assert.equal(
    rejected[0].reason.code,
    "BROKER_CDS_CONFLICT"
  );

  console.log("ONE_REGISTRATION_ACCEPTED=PASS");
  console.log("CONFLICTING_REGISTRATION_REJECTED=PASS");

  const winner = successful[0].value;

  const profile = await pool.query(`
    SELECT cds_number, cds_verification_status
    FROM public.investor_profiles
    WHERE user_id=$1
  `, [investorId]);

  assert.equal(
    profile.rows[0].cds_number,
    winner.cdsNumber
  );

  assert.equal(
    profile.rows[0].cds_verification_status,
    "UNVERIFIED"
  );

  console.log("CANONICAL_CDS_CONSISTENCY=PASS");

  const links = await pool.query(`
    SELECT id, broker, client_number, cds_number
    FROM public.user_broker_links
    WHERE user_id=$1
  `, [investorId]);

  assert.equal(links.rows.length, 1);
  assert.equal(links.rows[0].id, winner.id);
  assert.equal(
    links.rows[0].cds_number,
    winner.cdsNumber
  );

  console.log("NO_CONFLICTING_BROKER_LINK=PASS");
  console.log("CONCURRENT_TRANSACTION_ISOLATION=PASS");
  console.log("POSTPROD_MOBILE_006R3=PASS");

} finally {
  await pool.end();
}
