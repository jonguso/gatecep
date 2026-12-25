/*
 * R4-R10E11G-R2 — isolated subscription administration HTTP adapter.
 *
 * UNMOUNTED. Injected service and authentication middleware only.
 * No database import, pool creation, migration, or REAL activation.
 */

import express from "express";
import { validatePlanRequest } from "./realSubscriptionExpiryPolicy.p9h29f.candidate.js";

const ACTIONS = Object.freeze({
  activate: "activate",
  suspend: "suspend",
  revoke: "revoke",
  "update-expiry": "updateExpiry"
});

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const OWN = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key);

function validBody(body, action) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) return false;

  const allowed = ["activate", "updateExpiry"].includes(action)
    ? ["targetUserId", "reason", "expiresAt", "planCode"]
    : ["targetUserId", "reason"];

  if (Object.keys(body).some(key => !allowed.includes(key))) {
    return false;
  }

  if (
    typeof body.targetUserId !== "string" ||
    !UUID.test(body.targetUserId) ||
    typeof body.reason !== "string" ||
    body.reason.trim().length < 8 ||
    body.reason.trim().length > 500
  ) return false;

  if (["activate", "updateExpiry"].includes(action)) {
    try {
      validatePlanRequest({ planCode: body.planCode, expiresAt: body.expiresAt });
    } catch {
      return false;
    }
  } else if (OWN(body, "expiresAt")) {
    return false;
  }

  return true;
}

// Local HOLD only. Never log request values, identities, tokens, SQL, or raw errors.
const LOCAL_SAFE_FAILURE_CODES = new Set(["ADAPTER_DEPENDENCIES_REQUIRED","ADMIN_AUTH_ORDER_INVALID","AUDIT_ACTION_INVALID","AUDIT_CONTRACT_INVALID","AUDIT_OPERATION_IDENTITY_INVALID","AUDIT_PERSISTENCE_UNCONFIRMED","AUTHORIZATION_SOURCE_CONFLICT","ENTITLEMENT_INSERT_FAILED","ENTITLEMENT_INVALID","ENTITLEMENT_LOCK_ORDER_INVALID","ENTITLEMENT_TIME_INVALID","ENTITLEMENT_UPDATE_CONFLICT","ENTITLEMENT_WINDOW_MUTATION_DENIED","EXPIRY_EDIT_INVALID","GRANT_REVOCATION_CONTRACT_INVALID","PERSISTED_ADMIN_REQUIRED","REAL_ADMIN_ACTION_INVALID","REAL_ADMIN_CANCELLED_TRANSITION_INVALID","REAL_ADMIN_CLOCK_INVALID","REAL_ADMIN_CLOCK_REQUIRED","REAL_ADMIN_ENTITLEMENT_INVALID","REAL_ADMIN_EXPIRY_REQUIRED","REAL_ADMIN_EXPIRY_WINDOW_EXCEEDED","REAL_ADMIN_NOOP_TRANSITION","REAL_ADMIN_PERSISTENCE_CONTRACT_INVALID","REAL_ADMIN_REASON_REQUIRED","REAL_ADMIN_REQUIRED","REAL_ADMIN_TARGET_INELIGIBLE","REAL_ADMIN_TARGET_INVALID","REAL_ADMIN_TRANSACTION_ADAPTER_REQUIRED","REAL_ADMIN_TRANSITION_UNSUPPORTED","REAL_ADMIN_VERSION_OVERFLOW","REVOCATION_TIME_INVALID","SAVE_CONTRACT_INVALID","TARGET_ID_INVALID","TARGET_INELIGIBLE","TEMPORARY_SUBSCRIPTION_WINDOW_INVALID","TIMESTAMP_INVALID","TRANSACTION_CALLBACK_REQUIRED","TRANSACTION_CLOCK_SKEW","TRANSACTION_INCOMPLETE","TRANSITION_UNSUPPORTED","VERSION_INVALID","VERSION_TRANSITION_INVALID","VERSION_UNSAFE","REAL_ENTITLEMENT_COMMIT_OUTCOME_UNCERTAIN","23502","23503","23505","23514","42501","42P01","42703","55P03","57014","40001","40P01","08006","08003"]);
function reportLocalAdminFailure(code, method) {
  if (process.env.NODE_ENV !== "development" ||
      process.env.UAT_RELEASE !== "HOLD" ||
      process.env.REAL_LOCAL_UAT_ENABLED !== "true" ||
      process.env.REAL_DEPLOYED_UAT_ENABLED !== "false" ||
      process.env.CI !== "false" ||
      ["RAILWAY_ENVIRONMENT","RAILWAY_PROJECT_ID","RAILWAY_ENVIRONMENT_ID","VERCEL"].some(key => process.env[key] !== undefined)) return;
  if (Object.values(ACTIONS).includes(method)) {
    console.warn("LOCAL_REAL_ADMIN_FAILURE=" + method + ":" +
      (LOCAL_SAFE_FAILURE_CODES.has(code) ? code : "UNCLASSIFIED"));
  }
}

function errorStatus(code) {
  if (code === "REAL_ADMIN_REQUIRED") return 403;

  if (
    code === "REAL_ADMIN_TARGET_INVALID" ||
    code === "REAL_ADMIN_ACTION_INVALID" ||
    code === "REAL_ADMIN_REASON_REQUIRED" ||
    code === "REAL_ADMIN_EXPIRY_REQUIRED" ||
    code === "REAL_ADMIN_EXPIRY_INVALID" ||
    code === "REAL_ADMIN_EXPIRY_NOT_FUTURE" ||
    code === "REAL_ADMIN_EXPIRY_WINDOW_EXCEEDED" ||
    code === "REAL_ADMIN_PLAN_INVALID" ||
    code === "REAL_ADMIN_PLAN_EXPIRY_FORBIDDEN" ||
    code === "CLIENT_OPERATION_ID_FORBIDDEN" ||
    code === "INVALID_ACTOR_ID" ||
    code === "INVALID_TARGET_ID" ||
    code === "ACTOR_TARGET_COLLISION" ||
    code === "ACTION_INVALID" ||
    code === "REASON_INVALID" ||
    code === "EXPIRY_INVALID" ||
    code === "EXPIRY_NOT_APPLICABLE"
  ) return 400;

  if (
    code === "REAL_ADMIN_TARGET_INELIGIBLE" ||
    code === "REAL_ADMIN_ENTITLEMENT_INVALID" ||
    code === "REAL_ADMIN_CANCELLED_TRANSITION_INVALID" ||
    code === "REAL_ADMIN_NOOP_TRANSITION" ||
    code === "REAL_ADMIN_EXPIRY_UNCHANGED" ||
    code === "REAL_ADMIN_EXPIRY_TARGET_INELIGIBLE" ||
    code === "REAL_ADMIN_PLAN_TRANSITION_INVALID" ||
    code === "REAL_ADMIN_TRANSITION_UNSUPPORTED"
  ) return 409;

  return 503;
}

export function createRealSubscriptionAdminHttpRouter({
  service,
  authRequired,
  requireAdmin
} = {}) {
  if (
    !service ||
    Object.values(ACTIONS).some(
      method => typeof service[method] !== "function"
    ) ||
    typeof authRequired !== "function" ||
    typeof requireAdmin !== "function"
  ) {
    throw new Error("REAL_ADMIN_HTTP_DEPENDENCIES_REQUIRED");
  }

  const router = express.Router();

  for (const [path, method] of Object.entries(ACTIONS)) {
    router.post(
      "/" + path,
      authRequired,
      requireAdmin,
      async (req, res) => {
        if (
          req.user?.role !== "ADMIN" ||
          req.user?.status !== "ACTIVE" ||
          typeof req.user?.id !== "string" ||
          !UUID.test(req.user.id)
        ) {
          return res.status(403).json({
            ok: false,
            code: "REAL_ADMIN_REQUIRED"
          });
        }

        if (!validBody(req.body, method)) {
          return res.status(400).json({
            ok: false,
            code: "REAL_ADMIN_REQUEST_INVALID"
          });
        }

        try {
          const result = await service[method]({
            actor: {
              id: req.user.id,
              role: req.user.role,
              status: req.user.status
            },
            targetUserId: req.body.targetUserId,
            reason: req.body.reason,
            ...(["activate", "updateExpiry"].includes(method)
              ? { expiresAt: req.body.expiresAt, planCode: req.body.planCode }
              : {})
          });

          return res.status(200).json({
            ok: true,
            result
          });
        } catch (error) {
          const code =
            typeof error?.code === "string"
              ? error.code
              : "REAL_ADMIN_OPERATION_UNAVAILABLE";

          reportLocalAdminFailure(code, method);
          const status = errorStatus(code);

          return res.status(status).json({
            ok: false,
            code: status === 503
              ? "REAL_ADMIN_OPERATION_UNAVAILABLE"
              : code
          });
        }
      }
    );
  }

  return router;
}
