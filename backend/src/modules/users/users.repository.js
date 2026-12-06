import { pool } from "../../database/db.js";

const USER_FIELDS = `
  id,
  email,
  username,
  first_name AS "firstName",
  last_name AS "lastName",
  phone_number AS "phoneNumber",
  email_verified_at AS "emailVerifiedAt",
  phone_verified_at AS "phoneVerifiedAt",
  role,
  status,
  password_hash AS "passwordHash",
  created_at AS "createdAt",
  updated_at AS "updatedAt"
`;

export async function createUser(user) {
  const result = await pool.query(
    `
      INSERT INTO public.auth_users (
        id,
        email,
        username,
        first_name,
        last_name,
        phone_number,
        password_hash,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
      RETURNING ${USER_FIELDS}
    `,
    [
      user.id,
      user.email,
      user.username,
      user.firstName,
      user.lastName,
      user.phoneNumber,
      user.passwordHash
    ]
  );

  return result.rows[0];
}

export async function findUserByUsername(username) {
  const result = await pool.query(
    `
      SELECT ${USER_FIELDS}
      FROM public.auth_users
      WHERE LOWER(BTRIM(username)) = LOWER(BTRIM($1))
      LIMIT 1
    `,
    [username]
  );

  return result.rows[0] || null;
}

export async function findUserByEmail(email) {
  const result = await pool.query(
    `
      SELECT ${USER_FIELDS}
      FROM public.auth_users
      WHERE LOWER(BTRIM(email)) = LOWER(BTRIM($1))
      LIMIT 1
    `,
    [email]
  );

  return result.rows[0] || null;
}

export async function findUserById(id) {
  const result = await pool.query(
    `
      SELECT ${USER_FIELDS}
      FROM public.auth_users
      WHERE id = $1
      LIMIT 1
    `,
    [id]
  );

  return result.rows[0] || null;
}

export async function listUsersForAdmin() {
  const result = await pool.query(
    `
      SELECT
        id,
        email,
        username,
        role,
        status,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM public.auth_users
      ORDER BY created_at DESC, id ASC
    `
  );

  return result.rows;
}
