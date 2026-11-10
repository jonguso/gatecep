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

const investorA =
  "00600000-0000-4000-8000-000000000064";

const investorB =
  "00600000-0000-4000-8000-000000000065";

async function createCleanInvestor(userId) {
  const existing = await pool.query(`
    SELECT COUNT(*)::int AS count
    FROM public.investor_profiles
    WHERE user_id=$1
  `, [userId]);

  assert.equal(
    existing.rows[0].count,
    0,
    "Synthetic investor already exists; refusing reuse."
  );

  await pool.query(`
    INSERT INTO public.investor_profiles (user_id)
    VALUES ($1)
  `, [userId]);
}

async function verifyInvestor(userId, cds, linkCount) {
  const profile = await pool.query(`
    SELECT cds_number, cds_verification_status
    FROM public.investor_profiles
    WHERE user_id=$1
  `, [userId]);

  assert.equal(profile.rows[0].cds_number, cds);
  assert.equal(
    profile.rows[0].cds_verification_status,
    "UNVERIFIED"
  );

  const links = await pool.query(`
    SELECT id, broker, client_number, cds_number
    FROM public.user_broker_links
    WHERE user_id=$1
  `, [userId]);

  assert.equal(links.rows.length, linkCount);

  for (const link of links.rows) {
    assert.equal(link.cds_number, cds);
  }

  return links.rows;
}

try {
  const identity = await pool.query(`
    SELECT
      current_database() AS database,
      current_user AS username
  `);

  assert.equal(
    identity.rows[0].database,
    expected.database
  );

  assert.equal(
    identity.rows[0].username,
    expected.user
  );

  console.log("ISOLATED_DATABASE_IDENTITY=PASS");

  await createCleanInvestor(investorA);
  await createCleanInvestor(investorB);

  console.log("CLEAN_INVESTOR_BASELINES=PASS");

  // Scenario A: Different brokers, matching CDS.

  const differentBrokers = await Promise.allSettled([
    registerInvestorBroker({
      userId: investorA,
      broker: "AIB-AXYS",
      clientNumber: "AIB-CLIENT-006R4",
      cdsNumber: "CDS-006R4-A"
    }),
    registerInvestorBroker({
      userId: investorA,
      broker: "ABC",
      clientNumber: "ABC-CLIENT-006R4",
      cdsNumber: "CDS-006R4-A"
    })
  ]);

  assert.ok(
    differentBrokers.every(
      result => result.status === "fulfilled"
    ),
    "Both different-broker registrations must succeed."
  );

  const linksA = await verifyInvestor(
    investorA,
    "CDS-006R4-A",
    2
  );

  assert.deepEqual(
    linksA.map(link => link.broker).sort(),
    ["ABC", "AIB-AXYS"].sort()
  );

  assert.notEqual(linksA[0].id, linksA[1].id);

  console.log("DIFFERENT_BROKERS_SAME_CDS=PASS");
  console.log("TWO_DISTINCT_BROKER_LINKS=PASS");

  // Scenario B: Same broker, identical identity.

  const sameBroker = await Promise.allSettled([
    registerInvestorBroker({
      userId: investorB,
      broker: "AIB-AXYS",
      clientNumber: "SAME-CLIENT-006R4",
      cdsNumber: "CDS-006R4-B"
    }),
    registerInvestorBroker({
      userId: investorB,
      broker: "AIB-AXYS",
      clientNumber: "SAME-CLIENT-006R4",
      cdsNumber: "CDS-006R4-B"
    })
  ]);

  assert.ok(
    sameBroker.every(
      result => result.status === "fulfilled"
    ),
    "Both identical registrations must succeed."
  );

  const first = sameBroker[0].value;
  const second = sameBroker[1].value;

  assert.equal(first.id, second.id);

  const linksB = await verifyInvestor(
    investorB,
    "CDS-006R4-B",
    1
  );

  assert.equal(linksB[0].id, first.id);
  assert.equal(
    linksB[0].client_number,
    "SAME-CLIENT-006R4"
  );

  console.log("SAME_BROKER_CONCURRENT_RETRY=PASS");
  console.log("SINGLE_BROKER_UUID_PRESERVED=PASS");
  console.log("NO_DUPLICATE_BROKER_LINK=PASS");

  console.log("POSTPROD_MOBILE_006R4=PASS");

} finally {
  await pool.end();
}
