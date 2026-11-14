import { Router } from "express";

import * as controller from "./investorDNA.controller.js";
import { authRequired } from "../../middleware/authRequired.js";
import { requireRole } from "../../middleware/requireRole.js";

const router = Router();

router.use(authRequired, requireRole("USER"));

router.post("/", (req, res, next) => {
  if (
    req.body?.userId != null &&
    req.body.userId !== req.user.id
  ) {
    return res.status(403).json({
      ok: false,
      error: "INVESTOR_DNA_OWNER_MISMATCH"
    });
  }

  return controller.create(req, res, next);
});

router.get("/:userId", (req, res, next) => {
  if (req.params.userId !== req.user.id) {
    return res.status(403).json({
      ok: false,
      error: "INVESTOR_DNA_OWNER_MISMATCH"
    });
  }

  return controller.get(req, res, next);
});

router.patch("/:userId", (req, res, next) => {
  if (req.params.userId !== req.user.id) {
    return res.status(403).json({
      ok: false,
      error: "INVESTOR_DNA_OWNER_MISMATCH"
    });
  }

  return controller.update(req, res, next);
});

export default router;