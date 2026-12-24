import { Router } from "express";

import * as controller from "./investorDNA.controller.js";
import { getPracticeState } from "../practice-state/practiceAccountState.controller.js";
import { postPracticeFunding } from "../practice-state/practiceFunding.controller.js";
import { getPracticeOms, postPracticeOmsCommand } from "../practice-state/practiceOms.controller.js";
import { getPracticeGoals, postPracticeGoal } from "../investor-goals/practiceGoals.controller.js";
import { getPracticeStarter, postPracticeStarter } from "../practice-state/practiceStarter.controller.js";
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

// Read-only Practice recovery; no REAL grant.
router.get("/:userId/practice-state", getPracticeState);
// Local, explicitly enabled virtual funding only. No arbitrary snapshot writer.
router.post("/:userId/practice-state/funding", postPracticeFunding);
// Local Practice OMS, same authenticated owner and exact command authority.
router.get("/:userId/practice-state/oms", getPracticeOms);
router.post("/:userId/practice-state/oms/command", postPracticeOmsCommand);

// Dedicated first-time Practice setup, only in the explicitly opted-in local HOLD runtime.
// The handlers independently recheck owner, role, connected database and quote authority.
if (process.env.PRACTICE_DEPLOYED_PERSISTENCE_ENABLED === "true" ||
    (process.env.PRACTICE_LOCAL_STARTER_ENABLED === "true" &&
    process.env.NODE_ENV === "development" && process.env.UAT_RELEASE === "HOLD" &&
    process.env.REAL_DEPLOYED_UAT_ENABLED !== "true")) {
  router.get("/:userId/practice-state/starter", getPracticeStarter);
  router.post("/:userId/practice-state/starter", postPracticeStarter);
}

// Local opt-in Practice goal details; no REAL goal or portfolio mutation.
router.get("/:userId/practice-goals", getPracticeGoals);
router.post("/:userId/practice-goals", postPracticeGoal);

export default router;
