import express from "express";

const router = express.Router();

// REAL-AUTH-07L-A2:
// Legacy unauthenticated broker-link creation is retired.
// Canonical broker accounts remain under authenticated /user-brokers.
router.post("/", (_req, res) => {
  return res.status(410).json({
    ok: false,
    code: "LEGACY_BROKER_LINK_RETIRED"
  });
});

export default router;
