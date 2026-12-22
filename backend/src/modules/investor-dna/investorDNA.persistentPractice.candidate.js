// DEFECT-003D/006D: candidate only, never import into a live route before
// explicit schema/authorization review. No direct database dependency.
import { buildInvestorDNARecord, generateWealthBlueprint } from "./investorDNA.service.js";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const choices = Object.freeze({
  goal: ["HOME_PURCHASE", "FINANCIAL_FREEDOM", "RETIREMENT", "WEALTH_GROWTH", "DIVIDEND_INCOME"],
  timeHorizon: ["UNDER_1_YEAR", "1_3_YEARS", "3_5_YEARS", "5_PLUS_YEARS", "10_PLUS_YEARS"],
  marketDrop: ["BUY_MORE", "WAIT", "UNSURE", "SELL"],
  contribution: ["MONTHLY", "FLEXIBLE", "QUARTERLY", "ONE_TIME"],
  experience: ["NONE", "BEGINNER", "INTERMEDIATE", "ADVANCED"]
});
const inputKeys = new Set([...Object.keys(choices), "amount"]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function ownerId(value) {
  if (typeof value !== "string" || !UUID.test(value)) fail("DNA_AUTHENTICATED_OWNER_REQUIRED");
  return value.toLowerCase();
}

// Only questionnaire data may enter this first-create contract.
// Owner identity and product scope are determined outside the request body.
function validatedInput(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) fail("DNA_INVALID_INPUT");
  if (Object.keys(payload).some(key => !inputKeys.has(key))) fail("DNA_UNEXPECTED_FIELD");
  const input = {};
  for (const [key, allowed] of Object.entries(choices)) {
    if (!allowed.includes(payload[key])) fail("DNA_INVALID_" + key.toUpperCase());
    input[key] = payload[key];
  }
  if (typeof payload.amount !== "number" || !Number.isFinite(payload.amount) || payload.amount <= 0) {
    fail("DNA_INVALID_AMOUNT");
  }
  return {...input, amount: payload.amount};
}

const READ = `
  SELECT owner_id, product_scope, dna_payload, created_at, updated_at
    FROM public.investor_dna_profiles
   WHERE owner_id = $1::uuid AND product_scope = 'PRACTICE'
`;
const INSERT = `
  INSERT INTO public.investor_dna_profiles (owner_id, product_scope, dna_payload)
  VALUES ($1::uuid, 'PRACTICE', $2::jsonb)
  ON CONFLICT (owner_id, product_scope) DO NOTHING
  RETURNING owner_id, product_scope, dna_payload, created_at, updated_at
`;

function timestamp(value) {
  if (!(value instanceof Date) && (typeof value !== "string" || !value.trim())) fail("DNA_INVALID_STORED_TIMESTAMP");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) fail("DNA_INVALID_STORED_TIMESTAMP");
  return date.toISOString();
}

function recordFromRow(row, owner) {
  if (row?.owner_id !== owner || row.product_scope !== "PRACTICE") fail("DNA_STORED_OWNER_OR_SCOPE_MISMATCH");
  const payload = row.dna_payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) fail("DNA_INVALID_STORED_PAYLOAD");
  const input = validatedInput(Object.fromEntries([...inputKeys].map(key => [key, payload[key]])));
  if (payload.version !== "1.0.0" ||
      !["CONSERVATIVE", "BALANCED", "GROWTH", "AGGRESSIVE"].includes(payload.riskProfile) ||
      !Number.isFinite(payload.riskScore) || payload.riskScore < 0 || payload.riskScore > 100 ||
      !Number.isFinite(payload.confidenceScore) || payload.confidenceScore < 0 || payload.confidenceScore > 100 ||
      typeof payload.investorType !== "string" || !payload.investorType ||
      typeof payload.recommendedStrategy !== "string" || !payload.recommendedStrategy) {
    fail("DNA_INVALID_STORED_PAYLOAD");
  }
  // Explicit response projection; row metadata, not JSON, owns identity/times.
  return {
    ...input, version: payload.version, riskScore: payload.riskScore,
    riskProfile: payload.riskProfile, confidenceScore: payload.confidenceScore,
    investorType: payload.investorType, recommendedStrategy: payload.recommendedStrategy,
    id: `DNA-${owner}`, userId: owner, productScope: "PRACTICE",
    createdAt: timestamp(row.created_at), updatedAt: timestamp(row.updated_at)
  };
}

function resultRows(result) {
  if (!Array.isArray(result?.rows) || result.rows.length > 1) fail("DNA_INVALID_QUERY_RESULT");
  return result.rows;
}

function response(dna) {
  return { dna, wealthBlueprint: generateWealthBlueprint(dna) };
}

export function createPersistentPracticeInvestorDNA({ query } = {}) {
  if (typeof query !== "function") fail("DNA_QUERY_ADAPTER_REQUIRED");

  // The caller must pass the server-authenticated owner, never a body owner.
  async function read(authenticatedOwner) {
    const owner = ownerId(authenticatedOwner);
    const rows = resultRows(await query(READ, [owner]));
    return rows.length ? response(recordFromRow(rows[0], owner)) : null;
  }

  async function createIfAbsent(authenticatedOwner, payload) {
    const owner = ownerId(authenticatedOwner);
    const input = validatedInput(payload);
    const calculated = buildInvestorDNARecord(input);
    const rows = resultRows(await query(INSERT, [owner, JSON.stringify(calculated)]));
    if (rows.length) {
      return {
        ...response(recordFromRow(rows[0], owner)),
        created: true,
        coachG: {
          message: "Welcome to GateCEP. I've prepared your first Wealth Blueprint based on what you've shared with me."
        }
      };
    }
    // Separate read after ON CONFLICT: do not overwrite the winner.
    // A pool/read-committed query adapter is required at activation.
    const existing = await read(owner);
    if (!existing) fail("DNA_CONFLICT_READ_UNAVAILABLE");
    return {
      ...existing, created: false,
      coachG: { message: "Your existing Wealth Blueprint has been restored." }
    };
  }

  return Object.freeze({read, createIfAbsent});
}
