import express from "express";

const SCOPE = "REAL_INVESTOR";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STATUSES = new Set([
  "ACTIVE",
  "SUSPENDED",
  "REVOKED",
  "EXPIRED"
]);

export function createRealSubscriptionAdminStatusRouter({
  pool,
  authRequired,
  requireAdmin,
  clock = () => Date.now()
} = {}) {
  if (
    !pool ||
    typeof pool.query !== "function" ||
    typeof authRequired !== "function" ||
    typeof requireAdmin !== "function" ||
    typeof clock !== "function"
  ) {
    throw new Error("ADMIN_SUBSCRIPTION_STATUS_DEPENDENCIES_INVALID");
  }

  const router = express.Router();

  router.get(
    "/:targetUserId",
    authRequired,
    requireAdmin,
    async (req, res) => {
      res.set("Cache-Control", "no-store");

      if (
        req.user?.role !== "ADMIN" ||
        req.user?.status !== "ACTIVE" ||
        !UUID.test(req.user?.id || "")
      ) {
        return res.status(403).json({
          ok: false,
          code: "REAL_ADMIN_REQUIRED"
        });
      }

      const targetUserId = req.params.targetUserId;

      if (!UUID.test(targetUserId || "")) {
        return res.status(400).json({
          ok: false,
          code: "REAL_ADMIN_TARGET_INVALID"
        });
      }

      try {
        const target = await pool.query(
          `SELECT id, role, status
             FROM public.auth_users
            WHERE id = $1`,
          [targetUserId]
        );

        const user = target.rows?.[0];

        if (
          !user ||
          user.role !== "USER" ||
          user.status !== "ACTIVE"
        ) {
          return res.status(409).json({
            ok: false,
            code: "REAL_ADMIN_TARGET_INELIGIBLE"
          });
        }

        const result = await pool.query(
          `SELECT status, expires_at
             FROM public.real_subscription_entitlements
            WHERE user_id = $1
              AND product_scope = $2
            LIMIT 1`,
          [targetUserId, SCOPE]
        );

        const record = result.rows?.[0] || null;

        if (!record) {
          return res.status(200).json({
            ok: true,
            targetUserId,
            scope: SCOPE,
            status: "NONE",
            expiresAt: null
          });
        }

        const rawStatus =
          String(record.status || "").trim().toUpperCase();

        if (!STATUSES.has(rawStatus)) {
          throw new Error("ENTITLEMENT_STATUS_INVALID");
        }

        const expiry = new Date(record.expires_at);

        if (!Number.isFinite(expiry.getTime())) {
          throw new Error("ENTITLEMENT_EXPIRY_INVALID");
        }

        const now = clock();

        if (!Number.isFinite(now)) {
          throw new Error("SUBSCRIPTION_CLOCK_INVALID");
        }

        const status =
          rawStatus === "ACTIVE" &&
          expiry.getTime() <= now
            ? "EXPIRED"
            : rawStatus;

        return res.status(200).json({
          ok: true,
          targetUserId,
          scope: SCOPE,
          status,
          expiresAt: expiry.toISOString()
        });
      } catch {
        return res.status(503).json({
          ok: false,
          code: "REAL_ADMIN_STATUS_UNAVAILABLE"
        });
      }
    }
  );

  return router;
}
