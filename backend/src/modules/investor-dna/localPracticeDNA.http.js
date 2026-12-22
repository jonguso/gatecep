// Local UAT only: no deployment authorization, no Map/cache fallback.
import { lookup as resolveHost } from "node:dns/promises";

const loopback = new Set(["127.0.0.1", "::1"]);
const localNames = new Set(["localhost", ...loopback]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const invalidInput = new Set([
  "DNA_INVALID_INPUT", "DNA_UNEXPECTED_FIELD", "DNA_INVALID_GOAL",
  "DNA_INVALID_TIMEHORIZON", "DNA_INVALID_MARKETDROP",
  "DNA_INVALID_CONTRIBUTION", "DNA_INVALID_EXPERIENCE", "DNA_INVALID_AMOUNT"
]);
function unavailable() {
  const err = new Error("PRACTICE_DNA_LOCAL_DATABASE_REQUIRED");
  err.code = "PRACTICE_DNA_LOCAL_DATABASE_REQUIRED";
  return err;
}

export function createLocalPracticeDNAQuery({ pool, env = process.env, lookup = resolveHost }) {
  return async function query(text, params) {
    if (env.NODE_ENV !== "development" || env.UAT_RELEASE !== "HOLD" ||
        env.RAILWAY_ENVIRONMENT != null || env.RAILWAY_PROJECT_ID != null ||
        env.RAILWAY_ENVIRONMENT_ID != null || env.VERCEL != null ||
        env.CI === "true" || env.PGSERVICE || env.PGSERVICEFILE || env.PGHOSTADDR) {
      throw unavailable();
    }
    const options = pool?.options || {};
    const host = String(options.host || "").toLowerCase();
    if (!localNames.has(host) || Number(options.port || 5432) !== 5432 ||
        options.database !== "gatecep_trader" || options.connectionString) {
      throw unavailable();
    }
    const addresses = await lookup(host, { all: true });
    if (!addresses.length || addresses.some(row => !loopback.has(row.address))) {
      throw unavailable();
    }
    const client = await pool.connect();
    try {
      const identity = await client.query(`
        SELECT current_database() AS database_name,
               host(inet_server_addr()) AS server_address,
               inet_server_port() AS server_port
      `);
      const row = identity.rows?.[0];
      if (identity.rows?.length !== 1 || row.database_name !== "gatecep_trader" ||
          row.server_port !== 5432 || !addresses.some(a => a.address === row.server_address)) {
        throw unavailable();
      }
      return await client.query(text, params);
    } finally {
      client.release();
    }
  };
}

function errorResponse(res, status, code, message = code) {
  return res.status(status).json({ok:false, code, error:message});
}

export function createPracticeDNAHandlers({ service }) {
  function owner(req, res, pathOwner = false) {
    const id = req.user?.id;
    if (typeof id !== "string" || !uuid.test(id)) {
      errorResponse(res, 401, "DNA_AUTHENTICATED_OWNER_REQUIRED");
      return null;
    }
    if (pathOwner && req.params?.userId !== id) {
      errorResponse(res, 403, "INVESTOR_DNA_OWNER_MISMATCH");
      return null;
    }
    return id;
  }

  async function create(req, res) {
    const id = owner(req, res);
    if (!id) return;
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return errorResponse(res, 400, "DNA_INVALID_INPUT");
    }
    if (req.body.userId != null && req.body.userId !== id) {
      return errorResponse(res, 403, "INVESTOR_DNA_OWNER_MISMATCH");
    }
    // Compatibility with the original route: an explicitly matching userId
    // may be present, but it never supplies the authoritative owner.
    const {userId: ignoredOwner, ...payload} = req.body;
    try {
      const result = await service.createIfAbsent(id, payload);
      return res.status(result.created ? 201 : 200).json({ok:true,...result});
    } catch (err) {
      if (invalidInput.has(err?.code)) return errorResponse(res, 400, err.code);
      return errorResponse(res, 503, "PRACTICE_DNA_UNAVAILABLE");
    }
  }

  async function get(req, res) {
    const id = owner(req, res, true);
    if (!id) return;
    try {
      const result = await service.read(id);
      if (result === null) {
        return errorResponse(res, 404, "PRACTICE_DNA_NOT_FOUND", "Investor DNA not found");
      }
      return res.json({ok:true,...result});
    } catch {
      return errorResponse(res, 503, "PRACTICE_DNA_UNAVAILABLE");
    }
  }

  async function update(req, res) {
    if (!owner(req, res, true)) return;
    // No active app PATCH consumer was found. The old arbitrary-field Map
    // merge cannot safely update an authoritative persistent record.
    res.set("Allow", "GET");
    return errorResponse(res, 405, "PRACTICE_DNA_EDIT_NOT_YET_AUTHORIZED");
  }

  return Object.freeze({create,get,update});
}
