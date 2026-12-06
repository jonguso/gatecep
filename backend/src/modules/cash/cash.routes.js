import express from "express";
import { authRequired } from "../../middleware/authRequired.js";

import {
  getCashSummary,
  saveCashBalance
} from "./cash.service.js";

const router = express.Router();

router.get("/", authRequired, async (req, res) => {
  try {
    const result = await getCashSummary(req.user.id);
    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

router.post("/", authRequired, (req, res) => {
  return res.status(403).json({
    ok: false,
    error: "DIRECT_REAL_CASH_WRITE_DISABLED"
  });
});

export default router;