import { brokerExecutionFillIdentity } from "../broker-sync/brokerExecutionFillIdentity.js";
import {
  loadCombinedBrokerTransactionHistoryEvidence
} from "./brokerTransactionHistoryEvidenceStore.js";

function parseArray(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try { const value = JSON.parse(raw); return Array.isArray(value) ? value : []; } catch { return []; }
}

function hasExplicitHistoricalExecutionClassification(
  row = {}
) {
  return (
    typeof row.historicalExecutionState === "string" &&
    row.historicalExecutionState.trim().length > 0 &&
    typeof row.executionConfirmed === "boolean" &&
    typeof row.fifoEligible === "boolean" &&
    typeof row.canAffectFifo === "boolean"
  );
}

export function isCompletedLotExecution(row = {}) {
  /*
   * Classified historical broker evidence has already passed
   * the authoritative historical execution policy:
   *
   *   Total Traded Quantity proves execution.
   *   fifoEligible / canAffectFifo prove FIFO readiness.
   *
   * Order Status is descriptive for this evidence and must not
   * re-gate an execution that the historical policy classified
   * as FIFO-ready.
   */
  if (
    hasExplicitHistoricalExecutionClassification(row)
  ) {
    return (
      row.executionConfirmed === true &&
      row.historicalExecutionState === "EXECUTED_READY" &&
      row.fifoEligible === true &&
      row.canAffectFifo === true
    );
  }

  /*
   * Legacy/live compatibility:
   *
   * Evidence without the explicit historical classification
   * shape retains the pre-existing status-driven completion
   * predicate.
   */
  const status =
    String(
      row.status ||
      row.orderStatus ||
      ""
    )
      .trim()
      .toUpperCase();

  return [
    "FULLY TRADED",
    "PARTIALLY TRADED",
    "FILLED",
    "COMPLETED",
    "SETTLED"
  ].some(
    (accepted) =>
      status.includes(accepted)
  )
    && String(row.symbol || "").trim()
    && ["BUY", "SELL", "B", "S"].includes(
      String(
        row.side ||
        row.type ||
        ""
      ).toUpperCase()
    )
    && Number(
      row.quantity ||
      row.filledQuantity ||
      row.tradedQuantity
    ) > 0
    && Number(
      row.price ||
      row.averagePrice ||
      row.executionPrice
    ) > 0
    && String(
      row.executionDate ||
      row.date ||
      row.createdAt ||
      ""
    ).trim();
}

export async function loadBrokerLotHistoryEvidence({
  brokerAccountKey = null
} = {}) {
  const evidence =
    await loadCombinedBrokerTransactionHistoryEvidence();

  const normalizedAccountKey =
    String(brokerAccountKey || "")
      .trim()
      .toUpperCase();

  const combined = [
    ...evidence.verified,
    ...evidence.unverified
  ].filter(
    (row) =>
      !normalizedAccountKey ||
      String(row?.brokerAccountKey || "")
        .trim()
        .toUpperCase() === normalizedAccountKey
  );

  const seen = new Set();

  const records =
    combined
      .filter(
      (row) =>
        row?.canAffectFifo !== false &&
        row?.fifoEligible !== false
    )
    .filter(isCompletedLotExecution)
      .filter((row) => {
        const accountKey = String(
          row?.brokerAccountKey ||
          "LEGACY_UNSCOPED"
        )
          .trim()
          .toUpperCase();

        const fillKey =
          brokerExecutionFillIdentity(row) ||
          String(
            row.id ||
            `${row.date}-${row.symbol}-${row.side}-${row.quantity}-${row.price}`
          );

        const key = `${accountKey}::${fillKey}`;

        if (seen.has(key)) return false;

        seen.add(key);
        return true;
      });

  return {
    ready: records.length > 0,
    brokerAccountKey:
      normalizedAccountKey || null,
    records,
    completedCount: records.length,
    symbols: [
      ...new Set(
        records.map(
          (row) =>
            String(row.symbol).toUpperCase()
        )
      )
    ],
    accountCount: new Set(
      records
        .map((row) => row?.brokerAccountKey)
        .filter(Boolean)
    ).size,
    legacyUnscopedCount:
      records.filter(
        (row) => !row?.brokerAccountKey
      ).length,
    analyticsOnlyCount:
      records.filter(
        (row) =>
          row.canAffectRealPortfolio !== true
      ).length
  };
}

// RELEASE-07I-FIFO-11D: active REAL FIFO reads server history, never the
// compatibility projection. No hydration, append, reset or storage write.
export function canonicalFifoAccountKey(value) {
  const parts = String(value ?? "").trim().toUpperCase().split("|");
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) return "";
  const broker = parts[0].trim();
  const canonical = ["AIB", "AIB AXYS", "AIB-AXYS"].includes(broker)
    ? "AIB"
    : ["ABC", "ABC CAPITAL"].includes(broker) ? "ABC" : broker;
  return canonical + "|" + parts[1].trim();
}

async function loadFifoSession() {
  const [{ getStoredAccessToken }, { readRealGrant }, { readProductMode }] =
    await Promise.all([
      import("../auth/storage/authStorage.js"),
      import("../auth/realGrantSession.uat01j3"),
      import("../auth/realProductModeSession.uat01k1")
    ]);
  const token = await getStoredAccessToken();
  const grant = token ? readRealGrant(token) : null;
  if (!token || readProductMode(token) !== "REAL" || !grant) {
    throw new Error("REAL_STEP_UP_REQUIRED");
  }
  return async () => {
    const current = await getStoredAccessToken();
    if (current !== token || readProductMode(current) !== "REAL" ||
        readRealGrant(current) !== grant) {
      throw new Error("REAL_STEP_UP_REQUIRED");
    }
  };
}

export async function loadCanonicalFifoEvidence() {
  const requireSameSession = await loadFifoSession();
  const [{ getUserBrokers }, { loadCanonicalBrokerTransactionHistory },
    { mapCanonicalHistoryToVerifiedEvidence }] = await Promise.all([
      import("../brokers/api/userBrokerApi.js"),
      import("../transactions/api/transactionHistoryApi.js"),
      import("../transactions/api/transactionHistoryCanonicalHydrationMapper.js")
    ]);

  const result = await getUserBrokers();
  await requireSameSession();
  if (result?.source !== "CLOUD" || !Array.isArray(result.brokers)) {
    throw new Error("Authenticated server broker links are unavailable.");
  }

  const links = result.brokers
    .filter(row => String(row?.status || "").toUpperCase() === "ACTIVE")
    .map(row => ({
      id: String(row?.id || "").trim(),
      key: canonicalFifoAccountKey(
        String(row?.broker || "") + "|" + String(row?.clientNumber || "")
      )
    }));
  if (links.some(row => !row.id || !row.key) ||
      new Set(links.map(row => row.id)).size !== links.length ||
      new Set(links.map(row => row.key)).size !== links.length) {
    throw new Error("Authenticated broker account identity is ambiguous.");
  }

  const results = await Promise.all(links.map(async ({ id, key }) => {
    try {
      await requireSameSession();
      const canonical = await loadCanonicalBrokerTransactionHistory({ brokerLinkId: id });
      if (canonical?.brokerLinkId !== id ||
          canonicalFifoAccountKey(canonical.brokerAccountKey) !== key ||
          canonical.authorityEstablished !== true ||
          !Array.isArray(canonical.history) ||
          canonical.count !== canonical.history.length) {
        throw new Error("Canonical transaction authority is unavailable.");
      }
      const mapped = mapCanonicalHistoryToVerifiedEvidence({
        brokerAccountKey: canonical.brokerAccountKey,
        history: canonical.history
      });
      if (!Array.isArray(mapped) || mapped.length !== canonical.count) {
        throw new Error("Canonical transaction mapping is incomplete.");
      }
      const ids = new Set();
      const records = mapped.map(row => {
        const id = String(row?.exchangeOrderNo || row?.exchangeOrderNumber ||
          row?.exchangeOrderId || "").trim();
        if ((row?.brokerAccountKey && canonicalFifoAccountKey(row.brokerAccountKey) !== key) ||
            !id || ids.has(id)) {
          throw new Error("Canonical transaction identity is invalid or duplicated.");
        }
        ids.add(id);
        return { ...row, brokerAccountKey: key };
      });
      await requireSameSession();
      return { key, available: true, records };
    } catch {
      // A failed link contributes no rows; never substitute a browser cache.
      return { key, available: false, records: [] };
    }
  }));
  await requireSameSession();
  return {
    source: "AUTHENTICATED_CANONICAL_FIFO_V1",
    records: results.flatMap(row => row.records),
    accountKeys: results.filter(row => row.available).map(row => row.key),
    unavailableAccountKeys: results.filter(row => !row.available).map(row => row.key)
  };
}

export async function loadCanonicalFifoContext() {
  const requireSameSession = await loadFifoSession();
  const { getRealPortfolio } = await import("../portfolio/api/realReadOnlyApi.uat01j3");
  const [portfolio, evidence] = await Promise.all([
    getRealPortfolio({ broker: "ALL" }),
    loadCanonicalFifoEvidence()
  ]);
  await requireSameSession();
  if (!Array.isArray(portfolio?.holdings)) {
    throw new Error("Verified REAL holdings are unavailable.");
  }
  return { holdings: portfolio.holdings, ...evidence };
}
