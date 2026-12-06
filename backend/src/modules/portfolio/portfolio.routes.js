import express from "express";

import { authRequired } from "../../middleware/authRequired.js";

import {
  createHolding,
  replaceAuthoritativePortfolioSnapshot,
  getUserPortfolio,
  getUserPortfolioAccounts
} from "./portfolio.service.js";

const router = express.Router();

router.put("/authoritative-snapshot", authRequired, (req, res) => {
  return res.status(403).json({
    ok: false,
    error: "VERIFIED_BROKER_UPLOAD_REQUIRED"
  });
});

router.get("/accounts", authRequired, async (req, res) => {
  try {
    const result = await getUserPortfolioAccounts(req.user.id);
    res.json(result);
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message
    });
  }
});

router.get("/", authRequired, async (req, res) => {
  try {
    const broker = req.query.broker;

    const result = await getUserPortfolio(req.user.id, { broker });

    res.json({
      ok: true,
      ...result
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message
    });
  }
});

router.post("/", authRequired, (req, res) => {
  return res.status(403).json({
    ok: false,
    error: "DIRECT_REAL_HOLDING_WRITE_DISABLED"
  });
});

export default router;
