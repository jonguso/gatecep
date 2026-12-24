import express from "express";
import { authRequired } from "../../middleware/authRequired.js";
import { requireRole } from "../../middleware/requireRole.js";

import {
  getBrokerLinks,
  getBrokerCdsProfile,
  addBrokerLink
} from "./brokerLinks.service.js";

const router = express.Router();

router.get("/", authRequired, requireRole("USER"), async (req, res) => {
  try {
    const brokers = await getBrokerLinks(req.user.id);

    const includeCdsProfile = req.query?.includeCdsProfile === "1";
    const cdsProfile = includeCdsProfile
      ? await getBrokerCdsProfile(req.user.id)
      : null;

    res.json({
      ok: true,
      brokers,
      ...(includeCdsProfile ? { cdsProfile } : {})
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message
    });
  }
});

router.post("/", authRequired, requireRole("USER"), async (req, res) => {
  try {
    // Pass only the server-bound request context, never authority from the JSON body.
    const access = req.realAccess;
    const session = req.authSession;
    const realAuthority = access?.userId === req.user.id &&
      access.scope === "REAL_INVESTOR" && session?.userId === req.user.id &&
      access.sessionId === session.id
      ? { userId: req.user.id, scope: access.scope, sessionId: session.id, token: req.get("X-Real-Grant") }
      : null;
    const broker = await addBrokerLink(req.user.id, req.body, realAuthority);

    res.json({
      ok: true,
      broker
    });
  } catch (error) {
    if ([
      "REAL_BROKER_REQUIRED",
      "PRACTICE_BROKER_NOT_ALLOWED"
    ].includes(error.code)) {
      return res.status(400).json({
        ok: false,
        code: error.code,
        error: error.message
      });
    }

    if (error.code === "BROKER_IDENTITY_REQUIRED") {
      return res.status(400).json({
        ok: false,
        code: error.code,
        error: error.message
      });
    }

    if (error.code === "INVESTOR_PROFILE_REQUIRED") {
      return res.status(404).json({
        ok: false,
        code: error.code,
        error: error.message
      });
    }

    if ([
      "BROKER_CDS_REQUIRED",
      "BROKER_CDS_CONFLICT",
      "BROKER_LINK_IDENTITY_CONFLICT"
    ].includes(error.code)) {
      return res.status(409).json({
        ok: false,
        code: error.code,
        error: error.message
      });
    }

    res.status(500).json({
      ok: false,
      error: error.message
    });
  }
});

export default router;
