import { query } from "../../database/db.js";
import { createProductionSessionAdapterCandidate } from "./productionSessionAdapter.r10aP6c.candidate.js";

function requiredSecret() {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== "string" || secret.length < 32 || secret === "dev-access-secret") {
    throw new Error("JWT_SECRET_CONFIGURATION_INVALID");
  }
  return secret;
}

// Construct lazily: registration routes can load without accessing PostgreSQL.
let instance;
function getSession() {
  if (!instance) instance = createProductionSessionAdapterCandidate({
    query,
    secret: requiredSecret()
  });
  return instance;
}

export const productionSession = Object.freeze({
  issue: (...args) => getSession().issue(...args),
  authenticate: (...args) => getSession().authenticate(...args),
  revokeSession: (...args) => getSession().revokeSession(...args),
  revokeAllSessions: (...args) => getSession().revokeAllSessions(...args)
});
