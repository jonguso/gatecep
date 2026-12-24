import { pool } from "../../database/db.js";
import {
  getUserBrokerLinks
} from "./brokerLinks.repository.js";

import {
  registerInvestorBroker
} from "./brokerRegistration.transaction.js";

import { isRealBrokerEligible } from "./realBrokerEligibility.policy.js";

export async function getBrokerLinks(userId) {
  const links = await getUserBrokerLinks(userId);
  return links.filter(link => isRealBrokerEligible(link.broker));
}

export async function getBrokerCdsProfile(userId) {
  if (!userId) throw new Error("Authenticated investor identity is required.");

  const result = await pool.query(
    `
      SELECT
        cds_number AS "cdsNumber",
        cds_verification_status AS "cdsVerificationStatus",
        cds_verified_at AS "cdsVerifiedAt"
      FROM public.investor_profiles
      WHERE user_id = $1
      LIMIT 1
    `,
    [userId]
  );
  if (result.rows.length !== 1) return null;
  return result.rows[0];
}

export async function addBrokerLink(userId, payload, realAuthority) {
  return await registerInvestorBroker({
    userId,
    broker: payload?.broker,
    clientNumber: payload?.clientNumber,
    cdsNumber: payload?.cdsNumber,
    realAuthority
  });
}
