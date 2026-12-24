// Default-off Railway UAT planning authority. Never a general REAL route bypass.
// No local database, public proxy, user-supplied connection, or local UAT fallback.
import { isIP } from "node:net";

const code = "REAL_DEPLOYED_PLANNING_TARGET_REQUIRED";
function fail() {
  const error = new Error(code);
  error.code = code;
  throw error;
}
const nonempty = value => typeof value === "string" && value.trim().length > 0;
export function assertDeployedPlanningEnabled(env, pool) {
  const project = env.RAILWAY_PROJECT_ID;
  const environment = env.RAILWAY_ENVIRONMENT_ID;
  if (env.REAL_DEPLOYED_PLANNING_ENABLED !== "true" ||
      env.REAL_ACCESS_ENABLED !== "true" ||
      env.REAL_DEPLOYED_UAT_ENABLED !== "true" ||
      env.REAL_LOCAL_UAT_ENABLED !== "false" ||
      env.NODE_ENV !== "production" || env.UAT_RELEASE !== "AUTHORIZED" ||
      env.VERCEL != null || !nonempty(project) || !nonempty(environment) ||
      project !== env.GATECEP_UAT_PROJECT_ID ||
      environment !== env.GATECEP_UAT_ENVIRONMENT_ID ||
      env.PGSERVICE || env.PGSERVICEFILE || env.PGHOSTADDR) fail();

  // The handler checks activation; the transaction checks its actual shared pool.
  if (!pool) return;
  const configured = env.DATABASE_URL;
  if (!nonempty(configured) || pool.options?.connectionString !== configured) fail();
  let url;
  try { url = new URL(configured); } catch { fail(); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.railway\.internal$/.test(url.hostname) ||
      (url.port !== "" && url.port !== "5432") ||
      url.pathname !== "/railway" || url.search || url.hash ||
      !url.username || !url.password) fail();
  return url.hostname;
}

function privateAddress(ip) {
  if (typeof ip !== "string") return null;
  if (isIP(ip) === 4) {
    const [a,b] = ip.split(".").map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ? ip : null;
  }
  if (isIP(ip) === 6 && !ip.includes("%")) {
    const canonical = new URL("http://[" + ip + "]/").hostname.slice(1,-1);
    return /^f[cd][0-9a-f]{2}:/.test(canonical) ? canonical : null;
  }
  return null;
}
export function assertDeployedPlanningAddresses(addresses) {
  if (!Array.isArray(addresses) || !addresses.length ||
      addresses.some(item => !privateAddress(item?.address))) fail();
}
export function assertDeployedPlanningTarget(target, addresses, write) {
  assertDeployedPlanningAddresses(addresses);
  if (!Array.isArray(target) || target.length !== 1) fail();
  const row = target[0];
  const address = privateAddress(row?.server_address);
  if (row?.database_name !== "railway" || row.server_port !== 5432 ||
      row.read_only !== (write ? "off" : "on") || !address ||
      !addresses.some(item => privateAddress(item.address) === address)) fail();
}
