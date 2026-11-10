import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";

import { pool } from "../src/database/db.js";

import brokerLinksRoutes from
  "../src/modules/broker-links/brokerLinks.routes.js";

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
  "00600000-0000-4000-8000-000000000066";

const investorB =
  "00600000-0000-4000-8000-000000000067";

const investorDisabled =
  "00600000-0000-4000-8000-000000000068";

const investorNoProfile =
  "00600000-0000-4000-8000-000000000069";

const secret = process.env.JWT_SECRET;

assert.ok(
  secret && secret.length >= 16,
  "Explicit synthetic JWT_SECRET required."
);

const app = express();

app.use(express.json());

app.use("/user-brokers", brokerLinksRoutes);

let server;

async function createUser(id, status, withProfile = true) {
  const existing = await pool.query(`
    SELECT COUNT(*)::int AS count
    FROM public.auth_users
    WHERE id=$1
  `, [id]);

  assert.equal(
    existing.rows[0].count,
    0,
    "Synthetic user already exists."
  );

  await pool.query(`
    INSERT INTO public.auth_users (
      id,
      email,
      username,
      password_hash,
      role,
      status
    )
    VALUES ($1,$2,$3,'synthetic-not-a-password','USER',$4)
  `, [
    id,
    `${id}@example.invalid`,
    `test-${id.slice(-4)}`,
    status
  ]);

  if (withProfile) {
    const profile = await pool.query(`
      SELECT COUNT(*)::int AS count
      FROM public.investor_profiles
      WHERE user_id=$1
    `, [id]);

    assert.equal(profile.rows[0].count, 0);

    await pool.query(`
      INSERT INTO public.investor_profiles (user_id)
      VALUES ($1)
    `, [id]);
  }
}

function tokenFor(id) {
  return jwt.sign(
    { sub: id },
    secret,
    { expiresIn: "10m" }
  );
}

async function request({
  method = "POST",
  token,
  payload
} = {}) {
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/user-brokers`,
    {
      method,
      headers: {
        ...(token
          ? { Authorization: `Bearer ${token}` }
          : {}),
        ...(payload !== undefined
          ? { "Content-Type": "application/json" }
          : {})
      },
      ...(payload !== undefined
        ? { body: JSON.stringify(payload) }
        : {})
    }
  );

  return {
    status: response.status,
    body: await response.json()
  };
}

function expectError(result, status, code) {
  assert.equal(result.status, status);

  if (code) {
    assert.equal(result.body.code, code);
  }
}

try {
  const identity = await pool.query(`
    SELECT
      current_database() AS database,
      current_user AS username
  `);

  assert.equal(identity.rows[0].database, expected.database);
  assert.equal(identity.rows[0].username, expected.user);

  console.log("ISOLATED_DATABASE_IDENTITY=PASS");

  for (const [id, status, profile] of [
    [investorA, "ACTIVE", true],
    [investorB, "ACTIVE", true],
    [investorDisabled, "SUSPENDED", true],
    [investorNoProfile, "ACTIVE", false]
  ]) {
    await createUser(id, status, profile);
  }

  console.log("SYNTHETIC_AUTH_FIXTURES=PASS");

  server = app.listen(0, "127.0.0.1");

  await new Promise((resolve, reject) => {
    if (server.listening) return resolve();
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const valid = {
    broker: "AIB-AXYS",
    clientNumber: "AIB-006X",
    cdsNumber: "CDS-006X"
  };

  const missingToken = await request({
    payload: valid
  });

  expectError(missingToken, 401);

  console.log("MISSING_JWT_HTTP_401=PASS");

  const invalidToken = await request({
    token: "invalid.synthetic.token",
    payload: valid
  });

  expectError(invalidToken, 401);

  console.log("INVALID_JWT_HTTP_401=PASS");

  const disabled = await request({
    token: tokenFor(investorDisabled),
    payload: valid
  });

  expectError(disabled, 403);

  assert.equal(
    disabled.body.error,
    "ACCOUNT_DISABLED"
  );

  console.log("DISABLED_ACCOUNT_HTTP_403=PASS");

  const missingProfile = await request({
    token: tokenFor(investorNoProfile),
    payload: valid
  });

  expectError(
    missingProfile,
    404,
    "INVESTOR_PROFILE_REQUIRED"
  );

  console.log("MISSING_PROFILE_HTTP_404=PASS");

  const tokenA = tokenFor(investorA);

  const missingClient = await request({
    token: tokenA,
    payload: {
      broker: "ABC",
      cdsNumber: "CDS-006X"
    }
  });

  expectError(
    missingClient,
    400,
    "BROKER_IDENTITY_REQUIRED"
  );

  console.log("MISSING_CLIENT_HTTP_400=PASS");

  const missingCds = await request({
    token: tokenA,
    payload: {
      broker: "ABC",
      clientNumber: "ABC-006X"
    }
  });

  expectError(
    missingCds,
    400,
    "BROKER_IDENTITY_REQUIRED"
  );

  console.log("MISSING_CDS_HTTP_400=PASS");

  const practice = await request({
    token: tokenA,
    payload: {
      broker: "GATECEP PRACTICE",
      clientNumber: "PRACTICE",
      cdsNumber: "CDS-006X"
    }
  });

  expectError(
    practice,
    400,
    "PRACTICE_BROKER_NOT_ALLOWED"
  );

  console.log("PRACTICE_BROKER_REJECTED=PASS");

  const accepted = await request({
    token: tokenA,
    payload: {
      ...valid,
      userId: investorB
    }
  });

  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.ok, true);
  assert.equal(accepted.body.broker.userId, investorA);

  const originalId = accepted.body.broker.id;

  console.log("AUTHENTICATED_REGISTRATION=PASS");
  console.log("REQUEST_BODY_USER_OVERRIDE_IGNORED=PASS");

  const repeated = await request({
    token: tokenA,
    payload: valid
  });

  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.broker.id, originalId);

  console.log("BROKER_UUID_PRESERVED=PASS");

  const secondBroker = await request({
    token: tokenA,
    payload: {
      broker: "ABC",
      clientNumber: "ABC-006X",
      cdsNumber: "CDS-006X"
    }
  });

  assert.equal(secondBroker.status, 200);

  console.log("SECOND_BROKER_SAME_CDS=PASS");

  const cdsConflict = await request({
    token: tokenA,
    payload: {
      broker: "ABC",
      clientNumber: "ABC-006X",
      cdsNumber: "DIFFERENT-CDS"
    }
  });

  expectError(
    cdsConflict,
    409,
    "BROKER_CDS_CONFLICT"
  );

  console.log("CDS_CONFLICT_HTTP_409=PASS");

  const clientConflict = await request({
    token: tokenA,
    payload: {
      broker: "AIB-AXYS",
      clientNumber: "DIFFERENT-CLIENT",
      cdsNumber: "CDS-006X"
    }
  });

  expectError(
    clientConflict,
    409,
    "BROKER_LINK_IDENTITY_CONFLICT"
  );

  console.log("CLIENT_CONFLICT_HTTP_409=PASS");

  const list = await request({
    method: "GET",
    token: tokenA
  });

  assert.equal(list.status, 200);
  assert.equal(list.body.brokers.length, 2);

  console.log("AUTHENTICATED_BROKER_LIST=PASS");

  const otherUser = await request({
    method: "GET",
    token: tokenFor(investorB)
  });

  assert.equal(otherUser.status, 200);
  assert.equal(otherUser.body.brokers.length, 0);

  console.log("CROSS_INVESTOR_ISOLATION=PASS");

  const profile = await pool.query(`
    SELECT cds_number, cds_verification_status
    FROM public.investor_profiles
    WHERE user_id=$1
  `, [investorA]);

  assert.equal(profile.rows[0].cds_number, "CDS-006X");
  assert.equal(
    profile.rows[0].cds_verification_status,
    "UNVERIFIED"
  );

  console.log("CDS_REMAINS_UNVERIFIED=PASS");

  console.log("POSTPROD_MOBILE_006X=PASS");

} finally {
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }

  await pool.end();
}
