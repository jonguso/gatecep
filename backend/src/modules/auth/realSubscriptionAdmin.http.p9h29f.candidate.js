/*
 * R4-R10E11G-R2 — isolated subscription administration HTTP adapter.
 *
 * UNMOUNTED. Injected service and authentication middleware only.
 * No database import, pool creation, migration, or REAL activation.
 */

import express from "express";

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
    ? ["targetUserId", "reason", "expiresAt"]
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
    if (
      typeof body.expiresAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(body.expiresAt)
    ) return false;

    const date = new Date(body.expiresAt);

    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString() !== body.expiresAt
    ) return false;
  } else if (OWN(body, "expiresAt")) {
    return false;
  }

  return true;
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
              ? { expiresAt: req.body.expiresAt }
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
