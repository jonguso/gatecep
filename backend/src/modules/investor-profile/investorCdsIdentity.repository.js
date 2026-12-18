import { isRealBrokerEligible } from "../broker-links/realBrokerEligibility.policy.js";
import { assertBrokerCdsConsistency } from "../broker-links/brokerCdsConsistency.policy.js";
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
async function enrollInvestorCdsIdentityWithQueryable(client, {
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
        decision.preserveVerifiedAt && (Boolean(current.verifiedAt) || !evidenceVerified)
      ]
    );

    if (updated.rows.length !== 1) {
      throw cdsError(409, "INVESTOR_CDS_PERSISTENCE_MISMATCH",
        "Investor CDS identity could not be persisted.");
    }
    return updated.rows[0];
}

export async function enrollInvestorCdsIdentity(input = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await enrollInvestorCdsIdentityWithQueryable(client, input);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}


// Called only after both documents have passed trusted server-side acceptance,
// with the target and broker link already locked by the snapshot transaction.
export async function verifyInvestorCdsFromBrokerSnapshot(
  { context, valuationIdentity, cashIdentity } = {}, client
) {
  const userId = context?.target?.id;
  const broker = context?.broker;
  const normalize = value => String(value ?? "").trim().replace(/\s+/g, "").toUpperCase();
  const cdsNumber = normalize(broker?.cdsNumber);
  if (!client || !userId || !isRealBrokerEligible(broker?.broker) ||
      !cdsNumber || !broker?.id) {
    throw cdsError(409, "REAL_BROKER_CDS_REQUIRED",
      "A locked REAL broker identity is required.");
  }

  // Reject stale or mismatched receipts: each accepted document must
  // corroborate the CDS of this exact locked broker relationship.
  function accepted(identity) {
    if (identity?.identityVerified !== true) return false;
    const document = identity.checks?.cdsNumber;
    const filename = identity.checks?.fileCdsNumber;
    const check = document?.present ? document : filename;
    return check?.matches === true &&
      normalize(check.expected) === cdsNumber &&
      normalize(check.actual) === cdsNumber &&
      normalize(identity.checks?.clientNumber?.expected) === normalize(broker.clientNumber);
  }
  if (!accepted(valuationIdentity) || !accepted(cashIdentity)) {
    throw cdsError(409, "BROKER_CDS_EVIDENCE_MISMATCH",
      "Both accepted broker documents must match the registered CDS.");
  }

  const links = await client.query(
    'SELECT broker, cds_number AS "cdsNumber" FROM public.user_broker_links WHERE user_id = $1 FOR UPDATE',
    [userId]
  );
  assertBrokerCdsConsistency({
    requestedCds: cdsNumber,
    existingBrokerCds: links.rows
      .filter(row => isRealBrokerEligible(row.broker))
      .map(row => row.cdsNumber)
  });

  const saved = await enrollInvestorCdsIdentityWithQueryable(client, {
    userId, cdsNumber, evidenceVerified: true
  });
  if (normalize(saved.cdsNumber) !== cdsNumber ||
      saved.cdsVerificationStatus !== "VERIFIED" || !saved.cdsVerifiedAt) {
    throw cdsError(409, "INVESTOR_CDS_PERSISTENCE_MISMATCH",
      "Accepted broker CDS verification could not be persisted.");
  }
  return saved;
}
