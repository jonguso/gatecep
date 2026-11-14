import { assertActiveInvestor } from "./investorAccountAuthorization.policy.js";
import { pool } from "../../database/db.js";

import {
  evaluateInvestorCdsIdentity
} from "./investorCdsIdentity.policy.js";

function cdsError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

/*
 * Internal repository operation.
 *
 * evidenceVerified must be derived by a trusted server-side
 * verification service, never from client request data.
 *
 * Requires an existing investor_profiles row.
 */
export async function enrollInvestorCdsIdentity({
  userId,
  cdsNumber,
  evidenceVerified = false
} = {}) {
  if (!userId) {
    throw cdsError(
      401,
      "INVESTOR_CDS_AUTH_REQUIRED",
      "Authenticated investor identity is required."
    );
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await assertActiveInvestor(client, userId);

    const existing = await client.query(
      `
        SELECT
          cds_number AS "cdsNumber",
          cds_verification_status AS "verificationStatus",
          cds_verified_at AS "verifiedAt"
        FROM public.investor_profiles
        WHERE user_id = $1
        FOR UPDATE
      `,
      [userId]
    );

    if (existing.rows.length !== 1) {
      throw cdsError(
        404,
        "INVESTOR_PROFILE_REQUIRED",
        "Create the investor profile before enrolling CDS identity."
      );
    }

    const current = existing.rows[0];

    const decision = evaluateInvestorCdsIdentity({
      existingCds: current.cdsNumber,
      requestedCds: cdsNumber,
      existingStatus: current.verificationStatus,
      evidenceVerified
    });

    const updated = await client.query(
      `
        UPDATE public.investor_profiles
        SET
          cds_number = $2,
          cds_verification_status = $3,
          cds_verified_at =
            CASE
              WHEN $4::boolean
              THEN cds_verified_at
              WHEN $3 = 'VERIFIED'
              THEN NOW()
              ELSE NULL
            END,
          updated_at = NOW()
        WHERE user_id = $1
        RETURNING
          user_id AS "userId",
          cds_number AS "cdsNumber",
          cds_verification_status AS "cdsVerificationStatus",
          cds_verified_at AS "cdsVerifiedAt"
      `,
      [
        userId,
        decision.cdsNumber,
        decision.verificationStatus,
        decision.preserveVerifiedAt
      ]
    );

    await client.query("COMMIT");

    return updated.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
