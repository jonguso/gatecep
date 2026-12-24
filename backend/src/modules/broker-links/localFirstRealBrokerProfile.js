// Local UAT compatibility row only. Scoped REAL DNA remains the planning authority.
// Called by the existing authenticated broker-registration transaction, never from a new route.
import { randomUUID } from "node:crypto";
import { createRealDNARepository } from "../investor-dna/realInvestorDNA.repository.candidate.js";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function localFirstRealBrokerProfileEnabled(userId, env, pool) {
  const o = pool?.options;
  return typeof userId === "string" && uuid.test(userId) &&
    userId === env.REAL_LOCAL_UPLOAD_OWNER_ID &&
    env.REAL_LOCAL_FIRST_BROKER_PROFILE_ENABLED === "true" &&
    env.REAL_LOCAL_UPLOAD_ENABLED === "true" &&
    env.REAL_LOCAL_UAT_ENABLED === "true" && env.REAL_ACCESS_ENABLED === "true" &&
    env.REAL_LOCAL_DNA_ENABLED === "true" && env.REAL_DEPLOYED_UAT_ENABLED === "false" &&
    env.NODE_ENV === "development" && env.UAT_RELEASE === "HOLD" && env.CI === "false" &&
    env.RAILWAY_ENVIRONMENT == null && env.RAILWAY_PROJECT_ID == null &&
    env.RAILWAY_ENVIRONMENT_ID == null && env.VERCEL == null &&
    !env.PGSERVICE && !env.PGSERVICEFILE && !env.PGHOSTADDR &&
    env.PGHOST === "::1" && env.PGPORT === "5432" && env.PGDATABASE === "gatecep_trader" &&
    o?.host === "::1" && Number(o.port) === 5432 && o.database === "gatecep_trader" &&
    !o.connectionString;
}
function fail(code) {
  throw Object.assign(new Error(code), { code });
}

// No COMMIT, ROLLBACK, separate connection, profile upsert or CDS verification here.
// The caller has checked the persisted investor role and is inside the broker transaction.
export async function ensureLocalFirstRealBrokerProfile({client, pool, userId, env=process.env}) {
  if (!localFirstRealBrokerProfileEnabled(userId, env, pool)) return false;
  try {
    const t = (await client.query(`SELECT current_database() AS db, host(inet_server_addr()) AS addr,
      inet_server_port() AS port, current_setting('transaction_read_only') AS ro`)).rows;
    if (t.length !== 1 || t[0].db !== "gatecep_trader" || t[0].addr !== "::1" ||
        Number(t[0].port) !== 5432 || t[0].ro !== "off") fail("REAL_FIRST_PROFILE_LOCAL_DATABASE_REQUIRED");

    // Retain locks for the existing transaction; no activation or contact edits.
    const authority = (await client.query(`SELECT u.id::text AS owner_id
      FROM public.auth_users u JOIN public.real_subscription_entitlements e ON e.user_id=u.id
      WHERE u.id=$1::uuid AND u.role::text='USER' AND u.status::text='ACTIVE'
        AND u.email_verified_at IS NOT NULL AND u.phone_verified_at IS NOT NULL
        AND e.product_scope='REAL_INVESTOR' AND e.status='ACTIVE' AND e.version>=1
        AND e.authorization_source='ADMIN_UAT'
        AND e.starts_at<=now() AND e.expires_at>now() AND e.revoked_at IS NULL
      FOR SHARE OF u,e`, [userId])).rows;
    if (authority.length !== 1 || authority[0].owner_id !== userId) fail("REAL_FIRST_PROFILE_ENTITLEMENT_REQUIRED");

    await createFirstRealCompatibilityProfile({client,userId});
    // Caller re-reads under FOR UPDATE. On a concurrent insert, the winner is
    // retained; no data from existing investor_profiles can be replaced here.
    return true;
  } catch (error) {
    if (typeof error?.code === "string" && /^REAL_FIRST_PROFILE_[A-Z_]+$/.test(error.code)) throw error;
    fail("REAL_FIRST_PROFILE_UNAVAILABLE");
  }
}

// Only call after target and persisted authority checks, inside the broker transaction.
export async function createFirstRealCompatibilityProfile({client,userId}) {
  const record = await createRealDNARepository({query:(sql,args)=>client.query(sql,args)}).read(userId);
  const dna = record.dna;
  if (record.ownerId !== userId || record.productScope !== "REAL" || record.status !== "READY" ||
      dna?.productScope !== "REAL" || dna.userId !== userId ||
      dna.confirmationSource !== "INVESTOR_QUESTIONNAIRE" ||
      !Object.hasOwn(dna,"startingCapital")) fail("REAL_FIRST_PROFILE_CONFIRMED_DNA_REQUIRED");

  // goal and risk are mandatory in the existing compatibility schema. All mapped
  // values come from the validated REAL record, not Practice, request fields or defaults.
  // Starting capital and contribution amount remain in scoped DNA, not cash or holdings.
  // No CDS evidence is claimed: the original broker transaction sets UNVERIFIED CDS;
  // only accepted paired documents can subsequently verify it.
  await client.query(`INSERT INTO public.investor_profiles
    (id,user_id,goal,risk,experience,time_horizon,contribution,investor_type,
     cds_number,cds_verification_status,cds_verified_at,created_at,updated_at)
    SELECT $1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,NULL,'UNVERIFIED',NULL,NOW(),NOW()
    WHERE NOT EXISTS (SELECT 1 FROM public.user_broker_links WHERE user_id=$2::uuid)
      AND NOT EXISTS (SELECT 1 FROM public.user_portfolios WHERE user_id=$2::uuid)
      AND NOT EXISTS (SELECT 1 FROM public.user_cash_balances WHERE user_id=$2::uuid)
    ON CONFLICT (user_id) DO NOTHING`,
    [randomUUID(),userId,dna.goal,dna.riskProfile,dna.experience,dna.timeHorizon,dna.contribution,dna.investorType]);
}
