import {
  isRealBrokerEligible,
  assertRealBrokerEligible
} from "./realBrokerEligibility.policy.js";
import { assertActiveInvestor } from "../investor-profile/investorAccountAuthorization.policy.js";
import { v4 as uuid } from "uuid";
import { pool } from "../../database/db.js";
import { ensureLocalFirstRealBrokerProfile } from "./localFirstRealBrokerProfile.js";
import { ensureDeployedFirstRealBrokerProfile } from "./deployedFirstRealBrokerProfile.js";

import {
  normalizeBroker
} from "./brokerLinks.repository.js";

import {
  assertBrokerCdsConsistency
} from "./brokerCdsConsistency.policy.js";

function required(value, label) {
  const result = String(value ?? "").trim();

  if (!result) {
    const error = new Error(`${label} is required.`);
    error.code = "BROKER_IDENTITY_REQUIRED";
    error.status = 400;
    throw error;
  }

  return result;
}

function registrationError(code, message, status = 409) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

export async function registerInvestorBroker({
  userId,
  broker,
  clientNumber,
  cdsNumber,
  realAuthority
} = {}) {
  if (!userId) {
    throw registrationError(
      "BROKER_AUTH_REQUIRED",
      "Authenticated investor identity is required.",
      401
    );
  }

  assertRealBrokerEligible(broker);
  const canonicalBroker = normalizeBroker(broker);
  assertRealBrokerEligible(canonicalBroker);
  const canonicalClient = required(clientNumber, "Client ID");
  const requestedCds = required(cdsNumber, "CDS number");

  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await assertActiveInvestor(client, userId);

    const readProfile = () => client.query(
      `
      SELECT
        cds_number AS "cdsNumber",
        cds_verification_status AS "verificationStatus"
      FROM public.investor_profiles
      WHERE user_id = $1
      FOR UPDATE
      `,
      [userId]
    );

    let profile = await readProfile();
    let verifyDeployedFirstProfile = false;
    if (profile.rows.length === 0) {
      verifyDeployedFirstProfile = await ensureDeployedFirstRealBrokerProfile({
        client, pool, userId, realAuthority
      });
      if (verifyDeployedFirstProfile ||
          await ensureLocalFirstRealBrokerProfile({ client, pool, userId })) {
        profile = await readProfile();
      }
    }

    if (profile.rows.length !== 1) {
      throw registrationError(
        "INVESTOR_PROFILE_REQUIRED",
        "Create an investor profile before registering a real broker.",
        404
      );
    }

    const existing = await client.query(
      `
      SELECT id, broker, cds_number AS "cdsNumber", client_number AS "clientNumber"
      FROM public.user_broker_links
      WHERE user_id = $1
      FOR UPDATE
      `,
      [userId]
    );

    const decision = assertBrokerCdsConsistency({
      requestedCds,
      investorCds: profile.rows[0].cdsNumber,
      existingBrokerCds: existing.rows
        .filter(row => isRealBrokerEligible(row.broker))
        .map(row => row.cdsNumber)
    });

    // Treat registry aliases as the same broker while preserving the actual
    // stored broker identity and UUID. The profile row serializes this route.
    const sameBroker = existing.rows.filter(row =>
      isRealBrokerEligible(row.broker) && normalizeBroker(row.broker) === canonicalBroker
    );
    if (sameBroker.length > 1 || sameBroker.some(row =>
      row.clientNumber !== canonicalClient || row.cdsNumber !== decision.cdsNumber
    )) {
      throw registrationError(
        "BROKER_LINK_IDENTITY_CONFLICT",
        "An existing broker account has different identity details."
      );
    }

    if (!profile.rows[0].cdsNumber) {
      await client.query(
        `
        UPDATE public.investor_profiles
        SET
          cds_number = $2,
          cds_verification_status = 'UNVERIFIED',
          cds_verified_at = NULL,
          updated_at = NOW()
        WHERE user_id = $1
        `,
        [userId, decision.cdsNumber]
      );
    }

    // The schemas intentionally differ: deployed UNIQUE(user_id,broker),
    // local UNIQUE(user_id,broker,client_number,cds_number). An exact existing
    // identity is updated by its locked UUID. A new row uses target-free
    // DO NOTHING; any unexpected conflict fails closed, never overwrites.
    const returning = `
        id,
        user_id AS "userId",
        broker,
        client_number AS "clientNumber",
        cds_number AS "cdsNumber",
        status,
        created_at AS "createdAt",
        updated_at AS "updatedAt"`;
    const result = sameBroker.length === 1
      ? await client.query(`
          UPDATE public.user_broker_links SET status = 'ACTIVE', updated_at = NOW()
          WHERE id = $1 AND user_id = $2 AND broker = $3
            AND client_number = $4 AND cds_number = $5
          RETURNING ${returning}
        `, [sameBroker[0].id, userId, sameBroker[0].broker, canonicalClient, decision.cdsNumber])
      : await client.query(`
          INSERT INTO public.user_broker_links (
            id, user_id, broker, client_number, cds_number, status, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,'ACTIVE',NOW(),NOW())
          ON CONFLICT DO NOTHING
          RETURNING ${returning}
        `, [uuid(), userId, canonicalBroker, canonicalClient, decision.cdsNumber]);

    if (result.rows.length !== 1) {
      throw registrationError(
        "BROKER_LINK_IDENTITY_CONFLICT",
        "An existing broker account has different identity details."
      );
    }

    if (verifyDeployedFirstProfile) await verifyDeployedFirstProfile();
    await client.query("COMMIT");

    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
