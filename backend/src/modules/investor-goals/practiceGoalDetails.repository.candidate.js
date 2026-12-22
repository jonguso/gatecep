// Candidate: injected query only; no pool, route, runtime or global state.
// The eventual authenticated controller must derive ownerId from req.user.id.
// This repository cannot read or mutate REAL rows or portfolio/account state.
import { randomUUID } from "node:crypto";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const MAX_REVISION = 2147483647;
const MAX_AMOUNT = 999999999999.99;
const FIELDS = ["id", "name", "targetAmount", "targetDate", "expectedRevision"];

export class PracticeGoalError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const require = (value, code) => {
  if (!value) throw new PracticeGoalError(code);
};

function owner(value) {
  require(typeof value === "string" && UUID.test(value), "PRACTICE_GOAL_OWNER_REQUIRED");
  return value;
}

function goalId(value) {
  require(typeof value === "string" && KEY.test(value), "PRACTICE_GOAL_ID_INVALID");
  return value;
}

function name(value) {
  require(typeof value === "string", "PRACTICE_GOAL_NAME_INVALID");
  const normalized = value.trim();
  require(normalized.length >= 1 && normalized.length <= 120 &&
    !/[\u0000-\u001f\u007f]/.test(normalized), "PRACTICE_GOAL_NAME_INVALID");
  return normalized;
}

function amount(value) {
  require(typeof value === "number" || typeof value === "string", "PRACTICE_GOAL_AMOUNT_INVALID");
  require(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(String(value)),
    "PRACTICE_GOAL_AMOUNT_INVALID");
  const numeric = Number(value);
  require(Number.isFinite(numeric) && numeric > 0 && numeric <= MAX_AMOUNT,
    "PRACTICE_GOAL_AMOUNT_INVALID");
  return numeric;
}

// PostgreSQL NUMERIC(18,4)::text preserves storage scale. Accept only zero
// padding beyond two decimal places; never round away a nonzero fractional cent.
// The external command validator remains strict and continues to use amount().
function storedAmount(value) {
  return amount(typeof value === "string"
    ? value.replace(/(\.\d{2})0+$/, "$1") : value);
}

function date(value) {
  require(typeof value === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value),
    "PRACTICE_GOAL_DATE_INVALID");
  const parsed = new Date(value + "T00:00:00.000Z");
  require(Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value,
    "PRACTICE_GOAL_DATE_INVALID");
  return value;
}

export function validatePracticeGoalCommand(input) {
  require(input && Object.getPrototypeOf(input) === Object.prototype &&
    Object.keys(input).length === FIELDS.length &&
    Object.keys(input).every(k => FIELDS.includes(k)),
    "PRACTICE_GOAL_FIELDS_INVALID");
  require(Number.isInteger(input.expectedRevision) &&
    input.expectedRevision >= 0 && input.expectedRevision < MAX_REVISION,
    "PRACTICE_GOAL_REVISION_INVALID");
  return {
    id: goalId(input.id),
    name: name(input.name),
    targetAmount: amount(input.targetAmount),
    targetDate: date(input.targetDate),
    expectedRevision: input.expectedRevision
  };
}

const projection = `user_id, product_scope, goal_key, goal_name,
  target_amount::text AS target_amount,
  to_char(target_date, 'YYYY-MM-DD') AS target_date,
  goal_revision, updated_at AT TIME ZONE 'UTC' AS updated_at`;
const listSql = `SELECT ${projection} FROM public.user_goals
  WHERE user_id = $1 AND product_scope = 'PRACTICE'
  ORDER BY goal_key`;
const insertSql = `INSERT INTO public.user_goals
  (id, user_id, product_scope, goal_key, goal_name, target_amount,
    target_date, goal_revision, created_at, updated_at)
  VALUES ($1, $2, 'PRACTICE', $3, $4, $5, $6, 1,
    timezone('UTC', now()), timezone('UTC', now()))
  ON CONFLICT (user_id, product_scope, goal_key) DO NOTHING
  RETURNING ${projection}`;
const updateSql = `UPDATE public.user_goals SET
  goal_name = $3, target_amount = $4, target_date = $5,
  goal_revision = goal_revision + 1,
  updated_at = timezone('UTC', now())
  WHERE user_id = $1 AND product_scope = 'PRACTICE'
    AND goal_key = $2 AND goal_revision = $6
  RETURNING ${projection}`;

function decode(row, expectedOwner) {
  require(row && row.user_id === expectedOwner && row.product_scope === "PRACTICE",
    "PRACTICE_GOAL_ROW_SCOPE_INVALID");
  try {
    const revision = row.goal_revision;
    require(Number.isInteger(revision) && revision >= 1 && revision <= MAX_REVISION,
      "PRACTICE_GOAL_ROW_INVALID");
    const timestamp = new Date(row.updated_at);
    require(row.updated_at && Number.isFinite(timestamp.getTime()), "PRACTICE_GOAL_ROW_INVALID");
    return {
      id: goalId(row.goal_key), name: name(row.goal_name),
      targetAmount: storedAmount(row.target_amount), targetDate: date(row.target_date),
      currency: "KES", priority: "MEDIUM",
      source: "SERVER_PRACTICE_GOALS", revision, updatedAt: timestamp.toISOString()
    };
  } catch {
    throw new PracticeGoalError("PRACTICE_GOAL_ROW_INVALID");
  }
}

export function createPracticeGoalRepository({ query }) {
  require(typeof query === "function", "PRACTICE_GOAL_QUERY_REQUIRED");
  async function run(sql, values) {
    let result;
    try {
      result = await query(sql, values);
    } catch {
      throw new PracticeGoalError("PRACTICE_GOALS_UNAVAILABLE");
    }
    require(Array.isArray(result?.rows), "PRACTICE_GOALS_UNAVAILABLE");
    return result.rows;
  }
  return {
    async list(ownerId) {
      const id = owner(ownerId);
      const rows = await run(listSql, [id]);
      const goals = rows.map(row => decode(row, id));
      require(new Set(goals.map(g => g.id)).size === goals.length, "PRACTICE_GOAL_ROW_INVALID");
      return { ownerId: id, productScope: "PRACTICE", goals };
    },
    async save(ownerId, input) {
      const id = owner(ownerId);
      const goal = validatePracticeGoalCommand(input);
      const fields = [goal.id, goal.name, goal.targetAmount, goal.targetDate];
      const rows = goal.expectedRevision === 0
        ? await run(insertSql, [randomUUID(), id, ...fields])
        : await run(updateSql, [id, ...fields, goal.expectedRevision]);
      require(rows.length !== 0, "PRACTICE_GOAL_REVISION_CONFLICT");
      require(rows.length === 1, "PRACTICE_GOAL_ROW_INVALID");
      const saved = decode(rows[0], id);
      require(saved.id === goal.id && saved.name === goal.name &&
        saved.targetAmount === goal.targetAmount && saved.targetDate === goal.targetDate &&
        saved.revision === goal.expectedRevision + 1, "PRACTICE_GOAL_ROW_INVALID");
      return { ownerId: id, productScope: "PRACTICE", goal: saved };
    }
  };
}
