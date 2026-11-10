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

for (const [key, value] of Object.entries(expected)) {
  assert.equal(
    pool.options[key],
    value,
    `Unsafe database configuration: ${key}`
  );
}

assert.notEqual(
  process.env.NODE_ENV,
  "production",
  "Production mode is prohibited."
);

console.log("ISOLATED_DATABASE_CONFIGURATION=PASS");

const investorId = "00600000-0000-4000-8000-000000000061";

try {
  const identity = await pool.query(`
    SELECT
      current_database() AS database,
      current_user AS username,
      inet_server_port() AS port
  `);

  assert.equal(
    identity.rows[0].database,
    expected.database
  );

  assert.equal(
    identity.rows[0].username,
    expected.user
  );

  console.log("DATABASE_IDENTITY=PASS");

  await pool.query(
    `INSERT INTO public.investor_profiles (user_id)
     VALUES ($1)`,
    [investorId]
  );

  const aib = await registerInvestorBroker({
    userId: investorId,
    broker: "AIB-AXYS",
    clientNumber: "AIB-CLIENT-006R1",
    cdsNumber: "CDS-006R1"
  });

  assert.equal(aib.broker, "AIB-AXYS");
  assert.equal(aib.cdsNumber, "CDS-006R1");

  console.log("FIRST_BROKER_REGISTRATION=PASS");

  const abc = await registerInvestorBroker({
    userId: investorId,
    broker: "ABC",
    clientNumber: "ABC-CLIENT-006R1",
    cdsNumber: "CDS-006R1"
  });

  assert.equal(abc.broker, "ABC");
  assert.notEqual(abc.id, aib.id);

  console.log("SECOND_BROKER_SAME_CDS=PASS");

  await assert.rejects(
    registerInvestorBroker({
      userId: investorId,
      broker: "ABC",
      clientNumber: "ABC-CLIENT-006R1",
      cdsNumber: "WRONG-CDS"
    }),
    error => error.code === "BROKER_CDS_CONFLICT"
  );

  console.log("CDS_CONFLICT_REJECTED=PASS");

  await assert.rejects(
    registerInvestorBroker({
      userId: investorId,
      broker: "ABC",
      clientNumber: "WRONG-CLIENT",
      cdsNumber: "CDS-006R1"
    }),
    error =>
      error.code === "BROKER_LINK_IDENTITY_CONFLICT"
  );

  console.log("CLIENT_CONFLICT_REJECTED=PASS");

  const rows = await pool.query(`
    SELECT id, broker, client_number, cds_number
    FROM public.user_broker_links
    WHERE user_id = $1
    ORDER BY broker
  `, [investorId]);

  assert.equal(rows.rows.length, 2);

  const savedAib = rows.rows.find(
    row => row.broker === "AIB-AXYS"
  );

  const savedAbc = rows.rows.find(
    row => row.broker === "ABC"
  );

  assert.equal(savedAib.id, aib.id);
  assert.equal(savedAbc.id, abc.id);
  assert.equal(
    savedAbc.client_number,
    "ABC-CLIENT-006R1"
  );

  console.log("BROKER_UUID_PRESERVATION=PASS");

  const profile = await pool.query(`
    SELECT cds_number, cds_verification_status
    FROM public.investor_profiles
    WHERE user_id = $1
  `, [investorId]);

  assert.equal(
    profile.rows[0].cds_number,
    "CDS-006R1"
  );

  assert.equal(
    profile.rows[0].cds_verification_status,
    "UNVERIFIED"
  );

  console.log("INVESTOR_CDS_UNVERIFIED=PASS");
  console.log("POSTPROD_MOBILE_006R1=PASS");

} finally {
  await pool.end();
}
