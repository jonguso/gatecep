/**
 * Verify the current database account before any
 * investor-only transaction operation.
 *
 * The caller must supply its existing transaction client.
 */
export async function assertActiveInvestor(client, userId) {
  if (!userId) {
    const error = new Error(
      "Authenticated investor identity is required."
    );
    error.code = "INVESTOR_AUTH_REQUIRED";
    error.status = 401;
    throw error;
  }

  const result = await client.query(
    `
      SELECT role, status
      FROM public.auth_users
      WHERE id = $1
      FOR SHARE
    `,
    [userId]
  );

  if (result.rows.length !== 1) {
    const error = new Error(
      "Authenticated investor account not found."
    );
    error.code = "INVESTOR_AUTH_REQUIRED";
    error.status = 401;
    throw error;
  }

  const role = String(result.rows[0].role || "")
    .trim()
    .toUpperCase();

  const status = String(result.rows[0].status || "")
    .trim()
    .toUpperCase();

  if (status !== "ACTIVE") {
    const error = new Error(
      "This investor account is disabled."
    );
    error.code = "ACCOUNT_DISABLED";
    error.status = 403;
    throw error;
  }

  if (role !== "USER") {
    const error = new Error(
      "Investor permissions are required."
    );
    error.code = "INVESTOR_ROLE_REQUIRED";
    error.status = 403;
    throw error;
  }

  return true;
}
