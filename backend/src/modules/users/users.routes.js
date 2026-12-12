import { updateAccountContacts } from "./accountContact.service.js";
import express from "express";
import { authRequired } from "../../middleware/authRequired.js";

const router = express.Router();

router.get("/me", authRequired, (req, res) => {
  return res.json({
    ok: true,
    user: req.user
  });
});


router.patch("/me/contacts", authRequired, async (req, res) => {
  if (process.env.ACCOUNT_CONTACT_EDIT_ENABLED !== "true") {
    return res.status(503).json({
      ok: false,
      error: "CONTACT_EDIT_DISABLED"
    });
  }

  if (
    req.user?.role !== "USER" ||
    req.user?.status !== "ACTIVE" ||
    req.authSession?.userId !== req.user?.id
  ) {
    return res.status(403).json({
      ok: false,
      error: "CONTACT_UPDATE_UNAUTHORIZED"
    });
  }

  try {
    const result = await updateAccountContacts({
      userId: req.user.id,
      sessionId: req.authSession.id,
      payload: req.body
    });

    return res.json(result);
  } catch (error) {
    const allowed = new Set([
      "CONTACT_UPDATE_INVALID",
      "INVALID_EMAIL",
      "INVALID_PHONE_NUMBER",
      "PASSWORD_REQUIRED",
      "PASSWORD_INVALID",
      "PASSWORD_REAUTH_LOCKED",
      "CONTACT_ALREADY_REGISTERED",
      "CONTACT_EDITOR_STALE",
      "CONTACT_UPDATE_UNAUTHORIZED"
    ]);

    if (allowed.has(error?.code)) {
      return res.status(error.status || 400).json({
        ok: false,
        error: error.code
      });
    }

    return res.status(503).json({
      ok: false,
      error: "CONTACT_UPDATE_UNAVAILABLE"
    });
  }
});

export default router;