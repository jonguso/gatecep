import {
  isRealBrokerEligible,
  assertRealBrokerEligible
} from "./realBrokerEligibility.policy.js";
import { assertActiveInvestor } from "../investor-profile/investorAccountAuthorization.policy.js";
import { v4 as uuid } from "uuid";
import { pool } from "../../database/db.js";
import { ensureLocalFirstRealBrokerProfile } from "./localFirstRealBrokerProfile.js";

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
  cdsNumber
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
    if (profile.rows.length === 0 &&
        await ensureLocalFirstRealBrokerProfile({ client, pool, userId })) {
      profile = await readProfile();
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
      SELECT broker, cds_number AS "cdsNumber", client_number AS "clientNumber"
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

    // The profile row is already locked FOR UPDATE. The former two-column
    // conflict target enforced one registered identity per canonical broker
    // on this route. Preserve that behavior explicitly before using the
    // database's actual four-column account identity constraint.
    const sameBroker = existing.rows.filter(row => row.broker === canonicalBroker);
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

    const result = await client.query(
      `
      INSERT INTO public.user_broker_links (
        id,
        user_id,
        broker,
        client_number,
        cds_number,
        status,
        created_at,
        updated_at
      )
      VALUES ($1,$2,$3,$4,$5,'ACTIVE',NOW(),NOW())
      ON CONFLICT (user_id, broker, client_number, cds_number)
      DO UPDATE SET
        status = 'ACTIVE',
        updated_at = NOW()
      WHERE
        user_broker_links.client_number
          IS NOT DISTINCT FROM EXCLUDED.client_number
        AND
        user_broker_links.cds_number
          IS NOT DISTINCT FROM EXCLUDED.cds_number
      RETURNING
        id,
        user_id AS "userId",
        broker,
        client_number AS "clientNumber",
        cds_number AS "cdsNumber",
        status,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      `,
      [
        uuid(),
        userId,
        canonicalBroker,
        canonicalClient,
        decision.cdsNumber
      ]
    );

    if (result.rows.length !== 1) {
      throw registrationError(
        "BROKER_LINK_IDENTITY_CONFLICT",
        "An existing broker account has different identity details."
      );
    }

    await client.query("COMMIT");

    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
