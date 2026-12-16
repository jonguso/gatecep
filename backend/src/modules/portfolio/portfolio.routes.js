import express from "express";
import multer from "multer";

import {
  commitInvestorVerifiedSnapshot
} from "./investorVerifiedSnapshot.service.js";

import { authRequired } from "../../middleware/authRequired.js";

import {
  createHolding,
  replaceAuthoritativePortfolioSnapshot,
  getUserPortfolio,
  getUserPortfolioAccounts
} from "./portfolio.service.js";

const router = express.Router();

const snapshotUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 2,
    fields: 3,
    parts: 6,
    fieldSize: 2 * 1024 * 1024
  }
}).fields([
  { name: "valuation", maxCount: 1 },
  { name: "cash", maxCount: 1 }
]);

function requireSnapshotRealAccess(req, res, next) {
  const access = req.realAccess;

  if (
    req.user?.role !== "USER" ||
    req.user?.status !== "ACTIVE" ||
    !req.user?.id ||
    !req.authSession?.id ||
    req.authSession.userId !== req.user.id ||
    access?.scope !== "REAL_INVESTOR" ||
    access.userId !== req.user.id ||
    access.sessionId !== req.authSession.id
  ) {
    return res.status(403).json({
      ok: false,
      code: "REAL_STEP_UP_REQUIRED"
    });
  }

  if (!req.is("multipart/form-data")) {
    return res.status(415).json({
      ok: false,
      code: "VERIFIED_BROKER_DOCUMENTS_REQUIRED"
    });
  }

  return next();
}

function parseSnapshotDocuments(req, res, next) {
  snapshotUpload(req, res, error => {
    if (error) {
      return res.status(
        error.code === "LIMIT_FILE_SIZE" ? 413 : 400
      ).json({
        ok: false,
        code: "BROKER_DOCUMENT_UPLOAD_INVALID"
      });
    }

    return next();
  });
}

router.put(
  "/authoritative-snapshot",
  authRequired,
  requireSnapshotRealAccess,
  parseSnapshotDocuments,
  async (req, res) => {
    const body = req.body || {};

    const allowedFields = new Set([
      "brokerLinkId",
      "confirmed",
      "confirmedPreview"
    ]);

    if (
      Object.keys(body).some(
        key => !allowedFields.has(key)
      ) ||
      typeof body.brokerLinkId !== "string" ||
      !body.brokerLinkId.trim() ||
      body.confirmed !== "true" ||
      typeof body.confirmedPreview !== "string" ||
      !body.confirmedPreview.trim()
    ) {
      return res.status(400).json({
        ok: false,
        code: "BROKER_SNAPSHOT_CONFIRMATION_INVALID"
      });
    }

    const valuationFiles = req.files?.valuation;
    const cashFiles = req.files?.cash;

    if (
      valuationFiles?.length !== 1 ||
      cashFiles?.length !== 1
    ) {
      return res.status(400).json({
        ok: false,
        code: "PAIRED_BROKER_DOCUMENTS_REQUIRED"
      });
    }

    let confirmedPreview;

    try {
      confirmedPreview = JSON.parse(
        body.confirmedPreview
      );
    } catch {
      return res.status(400).json({
        ok: false,
        code: "BROKER_SNAPSHOT_PREVIEW_INVALID"
      });
    }

    try {
      const result = await commitInvestorVerifiedSnapshot({
        authenticatedUserId: req.user.id,
        brokerLinkId: body.brokerLinkId,
        valuationFile: valuationFiles[0],
        cashFile: cashFiles[0],
        confirmed: true,
        confirmedPreview
      });

      return res.status(200).json({
        ...result,
        count: result.holdingsCount
      });
    } catch (error) {
      const status = Number(error?.status);

      const expectedStatus = [
        400, 403, 404, 409, 413, 415, 422
      ].includes(status);

      const safeCode =
        expectedStatus &&
        typeof error?.code === "string" &&
        /^[A-Z][A-Z0-9_]{2,100}$/.test(error.code)
          ? error.code
          : "BROKER_SNAPSHOT_REPLACEMENT_UNAVAILABLE";

      return res.status(
        expectedStatus ? status : 503
      ).json({
        ok: false,
        code: safeCode
      });
    }
  }
);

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
