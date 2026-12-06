import express from "express";
import { authRequired } from "../../middleware/authRequired.js";

const router = express.Router();

/*
 * GATECEP-MFA-12M6U
 *
 * Legacy broker API execution is retired.
 *
 * REAL broker portfolios are read-only for trading.
 * Practice BUY/SELL uses the isolated GDB Practice OMS.
 *
 * These routes must never dispatch to the legacy
 * Gatecep Demo Broker adapter.
 *
 * Broker document-upload workflows are unaffected.
 */

function retiredBrokerApi(req, res) {
  res.status(410).json({
    ok: false,
    error: "BROKER_API_RETIRED",
    message:
      "Legacy broker API execution is unavailable. " +
      "Practice trading uses GateCEP Demo Broker (GDB). " +
      "Real broker portfolios are updated through verified uploads."
  });
}

router.get(
  "/:brokerId/sync",
  authRequired,
  retiredBrokerApi
);

router.post(
  "/:brokerId/orders",
  authRequired,
  retiredBrokerApi
);

router.post(
  "/:brokerId/settle",
  authRequired,
  retiredBrokerApi
);

export default router;
