/*
 * GateCEP legacy logout compatibility exports.
 *
 * C78CH-R8B4
 *
 * Authentication transitions must pass through
 * AuthContext's trusted Practice authentication bridge.
 *
 * These legacy entry points intentionally fail closed.
 *
 * Never clear owner-bound Practice or real broker data
 * through a broad storage-prefix deletion.
 */

function requireAuthoritativeLogout() {
  throw new Error(
    "AUTH_CONTEXT_LOGOUT_REQUIRED"
  );
}

export async function logout() {
  requireAuthoritativeLogout();
}

export async function logoutAndClearDemoData() {
  requireAuthoritativeLogout();
}
