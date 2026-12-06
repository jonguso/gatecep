import { randomUUID } from "node:crypto";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireUuid(value, label) {
  if (
    typeof value !== "string" ||
    !UUID.test(value)
  ) {
    throw new Error(label + "_INVALID");
  }

  return value.toLowerCase();
}

function requireDate(value, label) {
  const date = value instanceof Date
    ? new Date(value.getTime())
    : new Date(value);

  if (!Number.isFinite(date.getTime())) {
    throw new Error(label + "_INVALID");
  }

  return date;
}

function normalizeRow(row) {
  if (!row) return null;

  return {
    id: row.id,
    userId: row.user_id,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at
  };
}

export function createAuthSessionRepository({
  query,
  now = () => new Date(),
  newId = randomUUID
} = {}) {
  if (typeof query !== "function") {
    throw new Error("QUERY_REQUIRED");
  }

  if (
    typeof now !== "function" ||
    typeof newId !== "function"
  ) {
    throw new Error("SESSION_DEPENDENCY_INVALID");
  }

  async function create({
    userId,
    expiresAt
  } = {}) {
    const owner = requireUuid(userId, "USER_ID");
    const id = requireUuid(newId(), "SESSION_ID");
    const issued = requireDate(now(), "ISSUED_AT");
    const expires = requireDate(expiresAt, "EXPIRES_AT");

    if (expires.getTime() <= issued.getTime()) {
      throw new Error("SESSION_EXPIRY_INVALID");
    }

    const result = await query(
      `INSERT INTO public.auth_sessions
         (id, user_id, issued_at, expires_at, revoked_at)
       VALUES ($1, $2, $3, $4, NULL)
       RETURNING
         id, user_id, issued_at, expires_at, revoked_at`,
      [id, owner, issued, expires]
    );

    if (result?.rows?.length !== 1) {
      throw new Error("SESSION_CREATE_FAILED");
    }

    const session = normalizeRow(result.rows[0]);

    if (
      session.id !== id ||
      session.userId !== owner ||
      session.revokedAt !== null
    ) {
      throw new Error("SESSION_CREATE_MISMATCH");
    }

    return session;
  }

  async function findValid({
    sessionId,
    userId
  } = {}) {
    const id = requireUuid(sessionId, "SESSION_ID");
    const owner = requireUuid(userId, "USER_ID");

    const result = await query(
      `SELECT
         id, user_id, issued_at, expires_at, revoked_at
       FROM public.auth_sessions
       WHERE id = $1
         AND user_id = $2
         AND revoked_at IS NULL
         AND issued_at <= CURRENT_TIMESTAMP
         AND expires_at > CURRENT_TIMESTAMP
       LIMIT 1`,
      [id, owner]
    );

    return normalizeRow(result?.rows?.[0] ?? null);
  }

  async function revoke({
    sessionId,
    userId
  } = {}) {
    const id = requireUuid(sessionId, "SESSION_ID");
    const owner = requireUuid(userId, "USER_ID");

    const result = await query(
      `UPDATE public.auth_sessions
       SET revoked_at = CURRENT_TIMESTAMP
       WHERE id = $1
         AND user_id = $2
         AND revoked_at IS NULL
       RETURNING id`,
      [id, owner]
    );

    return result?.rows?.length === 1;
  }

  async function revokeAll({
    userId
  } = {}) {
    const owner = requireUuid(userId, "USER_ID");

    const result = await query(
      `UPDATE public.auth_sessions
       SET revoked_at = CURRENT_TIMESTAMP
       WHERE user_id = $1
         AND revoked_at IS NULL`,
      [owner]
    );

    return Number(result?.rowCount ?? 0);
  }

  return Object.freeze({
    create,
    findValid,
    revoke,
    revokeAll
  });
}
