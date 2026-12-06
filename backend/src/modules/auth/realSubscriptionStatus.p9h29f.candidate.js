import express from "express";

const REAL_SCOPE = "REAL_INVESTOR";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STATUSES = new Set([
  "ACTIVE",
  "SUSPENDED",
  "REVOKED",
  "EXPIRED"
]);

export function createRealSubscriptionStatusRouter({
  pool,
  authRequired,
  clock = () => Date.now()
}) {
  if (
    !pool ||
    typeof pool.query !== "function" ||
    typeof authRequired !== "function" ||
    typeof clock !== "function"
  ) {
    throw new Error("SUBSCRIPTION_STATUS_DEPENDENCIES_INVALID");
  }

  const router = express.Router();

  router.get(
    "/me",
    authRequired,
    async (req, res) => {
      res.set("Cache-Control", "no-store");

      const userId = req.user?.id;

      if (
        !UUID.test(userId || "") ||
        req.user?.role !== "USER" ||
        req.user?.status !== "ACTIVE"
      ) {
        return res.status(403).json({
          ok: false,
          code: "SUBSCRIPTION_STATUS_ACCESS_DENIED"
        });
      }

      try {
        const result = await pool.query(
          `
          SELECT
            status,
            expires_at
          FROM public.real_subscription_entitlements
          WHERE user_id = $1
            AND product_scope = $2
          LIMIT 1
          `,
          [userId, REAL_SCOPE]
        );

        const record = result.rows?.[0] || null;

        if (!record) {
          return res.status(200).json({
            ok: true,
            scope: REAL_SCOPE,
            status: "NONE",
            expiresAt: null
          });
        }

        const rawStatus =
          String(record.status || "")
            .trim()
            .toUpperCase();

        if (!STATUSES.has(rawStatus)) {
          throw new Error("INVALID_ENTITLEMENT_STATUS");
        }

        const expiry = record.expires_at
          ? new Date(record.expires_at)
          : null;

        if (
          !expiry ||
          !Number.isFinite(expiry.getTime())
        ) {
          throw new Error("INVALID_ENTITLEMENT_EXPIRY");
        }

        const now = clock();

        if (!Number.isFinite(now)) {
          throw new Error("INVALID_SUBSCRIPTION_CLOCK");
        }

        const status =
          rawStatus === "ACTIVE" &&
          expiry.getTime() <= now
            ? "EXPIRED"
            : rawStatus;

        return res.status(200).json({
          ok: true,
          scope: REAL_SCOPE,
          status,
          expiresAt: expiry.toISOString()
        });
      } catch {
        return res.status(503).json({
          ok: false,
          code: "SUBSCRIPTION_STATUS_UNAVAILABLE"
        });
      }
    }
  );

  return router;
}
