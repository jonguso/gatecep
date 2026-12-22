// Candidate: injected query only; no pool, route, runtime or global state.
// The eventual authenticated controller must derive ownerId from req.user.id.
// This repository cannot read or mutate PRACTICE rows or portfolio/account state.
import { randomUUID } from "node:crypto";
import { validatePracticeGoalCommand } from "./practiceGoalDetails.repository.candidate.js";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_REVISION = 2147483647;

export class RealGoalError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const require = (value, code) => {
  if (!value) throw new RealGoalError(code);
};

function owner(value) {
  require(typeof value === "string" && UUID.test(value), "REAL_GOAL_OWNER_REQUIRED");
  return value;
}

// Reuse the established amount, calendar-date, name and revision validator.
export function validateRealGoalCommand(input) {
  try {
    return validatePracticeGoalCommand(input);
  } catch (error) {
    if (typeof error?.code === "string" && error.code.startsWith("PRACTICE_GOAL_")) {
      throw new RealGoalError(error.code.replace(/^PRACTICE_GOAL_/, "REAL_GOAL_"));
    }
    throw new RealGoalError("REAL_GOAL_FIELDS_INVALID");
  }
}
function storedGoalFields(row) {
  const amount = typeof row.target_amount === "string"
    ? row.target_amount.replace(/(\.\d{2})0+$/, "$1") : row.target_amount;
  return validateRealGoalCommand({
    id: row.goal_key, name: row.goal_name, targetAmount: amount,
    targetDate: row.target_date, expectedRevision: 0
  });
}

const projection = `user_id, product_scope, goal_key, goal_name,
  target_amount::text AS target_amount,
  to_char(target_date, 'YYYY-MM-DD') AS target_date,
  goal_revision, updated_at AT TIME ZONE 'UTC' AS updated_at`;
const listSql = `SELECT ${projection} FROM public.user_goals
  WHERE user_id = $1 AND product_scope = 'REAL'
  ORDER BY goal_key`;
const insertSql = `INSERT INTO public.user_goals
  (id, user_id, product_scope, goal_key, goal_name, target_amount,
    target_date, goal_revision, created_at, updated_at)
  VALUES ($1, $2, 'REAL', $3, $4, $5, $6, 1,
    timezone('UTC', now()), timezone('UTC', now()))
  ON CONFLICT (user_id, product_scope, goal_key) DO NOTHING
  RETURNING ${projection}`;
const updateSql = `UPDATE public.user_goals SET
  goal_name = $3, target_amount = $4, target_date = $5,
  goal_revision = goal_revision + 1,
  updated_at = timezone('UTC', now())
  WHERE user_id = $1 AND product_scope = 'REAL'
    AND goal_key = $2 AND goal_revision = $6
  RETURNING ${projection}`;

function decode(row, expectedOwner) {
  require(row && row.user_id === expectedOwner && row.product_scope === "REAL",
    "REAL_GOAL_ROW_SCOPE_INVALID");
  try {
    const revision = row.goal_revision;
    require(Number.isInteger(revision) && revision >= 1 && revision <= MAX_REVISION,
      "REAL_GOAL_ROW_INVALID");
    const timestamp = new Date(row.updated_at);
    require(row.updated_at && Number.isFinite(timestamp.getTime()), "REAL_GOAL_ROW_INVALID");
    const fields = storedGoalFields(row);
    return {
      id: fields.id, name: fields.name,
      targetAmount: fields.targetAmount, targetDate: fields.targetDate,
      currency: "KES", priority: "MEDIUM",
      source: "SERVER_REAL_GOALS", revision, updatedAt: timestamp.toISOString()
    };
  } catch {
    throw new RealGoalError("REAL_GOAL_ROW_INVALID");
  }
}

export function createRealGoalRepository({ query }) {
  require(typeof query === "function", "REAL_GOAL_QUERY_REQUIRED");
  async function run(sql, values) {
    let result;
    try {
      result = await query(sql, values);
    } catch {
      throw new RealGoalError("REAL_GOALS_UNAVAILABLE");
    }
    require(Array.isArray(result?.rows), "REAL_GOALS_UNAVAILABLE");
    return result.rows;
  }
  return {
    async list(ownerId) {
      const id = owner(ownerId);
      const rows = await run(listSql, [id]);
      const goals = rows.map(row => decode(row, id));
      require(new Set(goals.map(g => g.id)).size === goals.length, "REAL_GOAL_ROW_INVALID");
      return { ownerId: id, productScope: "REAL", goals };
    },
    async save(ownerId, input) {
      const id = owner(ownerId);
      const goal = validateRealGoalCommand(input);
      const fields = [goal.id, goal.name, goal.targetAmount, goal.targetDate];
      const rows = goal.expectedRevision === 0
        ? await run(insertSql, [randomUUID(), id, ...fields])
        : await run(updateSql, [id, ...fields, goal.expectedRevision]);
      require(rows.length !== 0, "REAL_GOAL_REVISION_CONFLICT");
      require(rows.length === 1, "REAL_GOAL_ROW_INVALID");
      const saved = decode(rows[0], id);
      require(saved.id === goal.id && saved.name === goal.name &&
        saved.targetAmount === goal.targetAmount && saved.targetDate === goal.targetDate &&
        saved.revision === goal.expectedRevision + 1, "REAL_GOAL_ROW_INVALID");
      return { ownerId: id, productScope: "REAL", goal: saved };
    }
  };
}
