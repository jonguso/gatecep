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
  "00600000-0000-4000-8000-000000000062";

let triggerInstalled = false;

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

  const before = await pool.query(`
    SELECT cds_number, cds_verification_status
    FROM public.investor_profiles
    WHERE user_id=$1
  `, [investorId]);

  assert.equal(before.rows[0].cds_number, null);
  assert.equal(before.rows[0].cds_verification_status, null);

  const existing = await pool.query(`
    SELECT COUNT(*)::int AS count
    FROM public.user_broker_links
    WHERE user_id=$1
  `, [investorId]);

  assert.equal(existing.rows[0].count, 0);

  console.log("CLEAN_INVESTOR_BASELINE=PASS");

  await pool.query(`
    CREATE OR REPLACE FUNCTION
      public.test_006r2_reject_broker_insert()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NEW.user_id =
        '00600000-0000-4000-8000-000000000062'::uuid
      THEN
        RAISE EXCEPTION
          '006R2_SIMULATED_BROKER_INSERT_FAILURE';
      END IF;

      RETURN NEW;
    END;
    $$;
  `);

  await pool.query(`
    CREATE TRIGGER test_006r2_insert_failure
    BEFORE INSERT ON public.user_broker_links
    FOR EACH ROW
    EXECUTE FUNCTION
      public.test_006r2_reject_broker_insert()
  `);

  triggerInstalled = true;

  console.log("SYNTHETIC_FAILURE_TRIGGER=INSTALLED");

  await assert.rejects(
    registerInvestorBroker({
      userId: investorId,
      broker: "AIB-AXYS",
      clientNumber: "ROLLBACK-CLIENT-006R2",
      cdsNumber: "CDS-006R2"
    }),
    error =>
      String(error.message).includes(
        "006R2_SIMULATED_BROKER_INSERT_FAILURE"
      )
  );

  console.log("BROKER_INSERT_FAILURE_DETECTED=PASS");

  const after = await pool.query(`
    SELECT
      cds_number,
      cds_verification_status,
      cds_verified_at
    FROM public.investor_profiles
    WHERE user_id=$1
  `, [investorId]);

  assert.equal(after.rows[0].cds_number, null);
  assert.equal(
    after.rows[0].cds_verification_status,
    null
  );
  assert.equal(after.rows[0].cds_verified_at, null);

  console.log("INVESTOR_CDS_ROLLBACK=PASS");

  const links = await pool.query(`
    SELECT COUNT(*)::int AS count
    FROM public.user_broker_links
    WHERE user_id=$1
  `, [investorId]);

  assert.equal(links.rows[0].count, 0);

  console.log("BROKER_LINK_ROLLBACK=PASS");
  console.log("ATOMIC_TRANSACTION_ROLLBACK=PASS");
  console.log("POSTPROD_MOBILE_006R2=PASS");

} finally {
  try {
    if (triggerInstalled) {
      await pool.query(`
        DROP TRIGGER IF EXISTS
          test_006r2_insert_failure
        ON public.user_broker_links
      `);
    }

    await pool.query(`
      DROP FUNCTION IF EXISTS
        public.test_006r2_reject_broker_insert()
    `);

    console.log("TEST_TRIGGER_CLEANUP=PASS");
  } finally {
    await pool.end();
  }
}
