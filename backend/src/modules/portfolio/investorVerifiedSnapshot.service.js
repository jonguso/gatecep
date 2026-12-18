import { verifyInvestorCdsFromBrokerSnapshot } from "../investor-profile/investorCdsIdentity.repository.js";
import {
  pool
} from "../../database/db.js";

import {
  extractAdminReconciliationEvidence
} from "../admin/adminReconciliationEvidenceExtraction.service.js";

import {
  verifyAdminReconciliationEvidenceIdentity
} from "../admin/adminReconciliationEvidenceIdentity.service.js";

import {
  deriveAdminValuationHoldings,
  deriveAdminCashBalance
} from "../admin/adminReconciliationEvidenceDerivation.service.js";

import {
  lockAdminReconciliationBrokerContext
} from "../admin/adminReconciliationTarget.service.js";

import {
  replaceUserPortfolioSnapshotWithQueryable
} from "./portfolio.repository.js";

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

function snapshotError(code, status = 400) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  return error;
}

function requireDocument(file) {
  if (
    !file ||
    !Buffer.isBuffer(file.buffer) ||
    file.buffer.length === 0 ||
    file.buffer.length > MAX_DOCUMENT_BYTES ||
    !file.originalname
  ) {
    throw snapshotError("BROKER_DOCUMENT_REQUIRED");
  }

  if (!/\.(pdf|csv|xls|xlsx)$/i.test(file.originalname)) {
    throw snapshotError("BROKER_DOCUMENT_FORMAT_UNSUPPORTED");
  }
}

async function extractDocument(file, reportType) {
  requireDocument(file);

  return extractAdminReconciliationEvidence({
    buffer: file.buffer,
    fileName: file.originalname,
    mimeType: file.mimetype,
    reportType
  });
}

function verifyDocument(broker, extraction, file) {
  const result = verifyAdminReconciliationEvidenceIdentity({
    broker,
    extraction,
    fileName: file.originalname
  });

  if (result?.identityVerified !== true) {
    throw snapshotError("BROKER_DOCUMENT_IDENTITY_MISMATCH");
  }

  return result;
}


function normalizeConfirmedHoldings(holdings) {
  if (
    !Array.isArray(holdings) ||
    holdings.length === 0 ||
    holdings.length > 10000
  ) {
    throw snapshotError("BROKER_SNAPSHOT_PREVIEW_INVALID");
  }

  const normalized = new Map();

  for (const holding of holdings) {
    const symbol = typeof holding?.symbol === "string"
      ? holding.symbol.trim().toUpperCase()
      : "";

    const quantity = holding?.quantity;
    const averagePrice = holding?.averagePrice;

    if (
      !symbol ||
      symbol.length > 100 ||
      normalized.has(symbol) ||
      typeof quantity !== "number" ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      typeof averagePrice !== "number" ||
      !Number.isFinite(averagePrice) ||
      averagePrice < 0
    ) {
      throw snapshotError("BROKER_SNAPSHOT_PREVIEW_INVALID");
    }

    normalized.set(symbol, {
      quantity,
      averagePrice
    });
  }

  return normalized;
}

function requireConfirmedPreview({
  confirmedPreview,
  brokerAccountKey,
  holdings,
  cashBalance
}) {
  if (
    !confirmedPreview ||
    typeof confirmedPreview !== "object" ||
    Array.isArray(confirmedPreview) ||
    Object.keys(confirmedPreview).some(
      key => ![
        "brokerAccountKey",
        "holdings",
        "cashBalance"
      ].includes(key)
    ) ||
    typeof confirmedPreview.brokerAccountKey !== "string" ||
    typeof confirmedPreview.cashBalance !== "number" ||
    !Number.isFinite(confirmedPreview.cashBalance) ||
    confirmedPreview.cashBalance < 0
  ) {
    throw snapshotError("BROKER_SNAPSHOT_PREVIEW_INVALID");
  }

  if (
    confirmedPreview.brokerAccountKey
      .trim().toUpperCase() !== brokerAccountKey
  ) {
    throw snapshotError(
      "BROKER_SNAPSHOT_PREVIEW_ACCOUNT_MISMATCH",
      409
    );
  }

  const expected = normalizeConfirmedHoldings(
    confirmedPreview.holdings
  );

  const derived = normalizeConfirmedHoldings(holdings);

  if (expected.size !== derived.size) {
    throw snapshotError(
      "BROKER_SNAPSHOT_PREVIEW_HOLDINGS_MISMATCH",
      409
    );
  }

  for (const [symbol, actual] of derived) {
    const reviewed = expected.get(symbol);

    if (
      !reviewed ||
      reviewed.quantity !== actual.quantity ||
      Math.abs(
        reviewed.averagePrice - actual.averagePrice
      ) > 0.000001
    ) {
      throw snapshotError(
        "BROKER_SNAPSHOT_PREVIEW_HOLDINGS_MISMATCH",
        409
      );
    }
  }

  if (
    Math.abs(
      confirmedPreview.cashBalance - cashBalance
    ) > 0.000001
  ) {
    throw snapshotError(
      "BROKER_SNAPSHOT_PREVIEW_CASH_MISMATCH",
      409
    );
  }
}

export async function commitInvestorVerifiedSnapshot({
  authenticatedUserId,
  brokerLinkId,
  valuationFile,
  cashFile,
  confirmed,
  confirmedPreview
}) {
  const userId = String(authenticatedUserId || "").trim();
  const linkId = String(brokerLinkId || "").trim();

  if (!userId || !linkId || confirmed !== true) {
    throw snapshotError("BROKER_REPLACEMENT_CONFIRMATION_REQUIRED");
  }

  requireDocument(valuationFile);
  requireDocument(cashFile);

  if (valuationFile.buffer.equals(cashFile.buffer)) {
    throw snapshotError("DISTINCT_BROKER_DOCUMENTS_REQUIRED");
  }

  // Extract before acquiring database locks.
  const valuationExtraction = await extractDocument(
    valuationFile,
    "valuation"
  );

  const cashExtraction = await extractDocument(
    cashFile,
    "cash"
  );

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const context = await lockAdminReconciliationBrokerContext(
      {
        targetUserId: userId,
        brokerLinkId: linkId
      },
      client
    );

    const broker = context.broker;
    const brokerAccountKey = String(
      context.brokerAccountKey || ""
    ).trim().toUpperCase();

    if (
      !broker ||
      !/^(AIB|ABC)\|[^|]+$/.test(brokerAccountKey)
    ) {
      throw snapshotError("REAL_BROKER_ACCOUNT_REQUIRED", 403);
    }

    const valuationIdentity = verifyDocument(
      broker,
      valuationExtraction,
      valuationFile
    );

    const cashIdentity = verifyDocument(
      broker,
      cashExtraction,
      cashFile
    );

    const holdings = deriveAdminValuationHoldings({
      extraction: valuationExtraction,
      identityVerification: valuationIdentity
    });

    const cashBalance = deriveAdminCashBalance({
      extraction: cashExtraction,
      identityVerification: cashIdentity
    });

    if (
      !Array.isArray(holdings) ||
      holdings.length === 0 ||
      typeof cashBalance !== "number" ||
      !Number.isFinite(cashBalance) ||
      cashBalance < 0
    ) {
      throw snapshotError("BROKER_DOCUMENT_VALUES_INVALID");
    }

    requireConfirmedPreview({
      confirmedPreview,
      brokerAccountKey,
      holdings,
      cashBalance
    });

    const saved = await replaceUserPortfolioSnapshotWithQueryable(
      userId,
      brokerAccountKey,
      holdings,
      cashBalance,
      client
    );

    if (
      !Array.isArray(saved?.holdings) ||
      saved.holdings.length !== holdings.length ||
      saved.holdings.some(row => !row) ||
      new Set(
        saved.holdings.map(row =>
          String(row.symbol || "").trim().toUpperCase()
        )
      ).size !== holdings.length ||
      saved.holdings.some(row =>
        !String(row.symbol || "").trim()
      ) ||
      typeof saved.cashBalance !== "number" ||
      !Number.isFinite(saved.cashBalance) ||
      saved.cashBalance !== cashBalance
    ) {
      throw snapshotError(
        "BROKER_SNAPSHOT_PERSISTENCE_MISMATCH",
        409
      );
    }

    await verifyInvestorCdsFromBrokerSnapshot({
      context,
      valuationIdentity,
      cashIdentity
    }, client);

    await client.query("COMMIT");

    return {
      ok: true,
      replacementMode: "AUTHORITATIVE_BROKER_SNAPSHOT",
      brokerAccountKey,
      holdingsCount: saved.holdings.length,
      cashBalance: saved.cashBalance
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
