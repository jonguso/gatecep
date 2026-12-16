import { readRealGrant } from "../auth/realGrantSession.uat01j3";
import { readProductMode } from "../auth/realProductModeSession.uat01k1";
import {
  clearBrokerUploadAccountDocuments
} from "./brokerUploadDocumentSession";


import { userGetItem, userSetItem } from "../../services/auth/userStorage";
import { getStoredAccessToken } from "../auth/storage/authStorage";
import { loadPortfolio, savePortfolio } from "../../services/portfolio/portfolioStore";
import { replaceAuthoritativeBrokerPortfolio } from "../../services/portfolio/uploadPortfolioApi";
import { loadUnifiedPortfolio } from "../../services/portfolio/unifiedPortfolioApi";
import { refreshCanonicalRealPortfolioSnapshot } from "../../services/portfolio/portfolioSnapshotTrigger";
import { addBrokerSyncAuditEvent } from "./brokerSyncAuditStore";
import { isVerifiedRealBrokerMirror } from "./brokerSyncService";
import {
  loadBrokerAccountEvidence,
  removeBrokerAccountEvidence
} from "./brokerAccountEvidenceStore";

function money(value) {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

function holdingsValue(holdings = []) {
  return money(holdings.reduce((sum, item) => sum + Number(item?.marketValue ?? item?.value ?? 0), 0));
}

export async function loadAuthoritativeBrokerSnapshotPreview({
  brokerAccountKey
} = {}) {
  const normalizedAccountKey =
    String(brokerAccountKey || "").trim().toUpperCase();

  if (!normalizedAccountKey) {
    return null;
  }
  const mirror = await loadBrokerAccountEvidence(normalizedAccountKey);
  if (!isVerifiedRealBrokerMirror(mirror) || mirror?.cashEvidenceAvailable !== true) return null;

  const currentHoldings = await loadPortfolio({ revalue: false });
  const currentCash = money(await userGetItem("availableCash"));
  const nextHoldings = Array.isArray(mirror.holdings) ? mirror.holdings : [];

  return {
    mirror,
    current: { holdingsCount: currentHoldings.length, holdingsValue: holdingsValue(currentHoldings), cash: currentCash },
    next: { holdingsCount: nextHoldings.length, holdingsValue: holdingsValue(nextHoldings), cash: money(mirror.cashBalance) }
  };
}

export async function adoptVerifiedBrokerSnapshot({
  brokerAccountKey,
  confirmedPreview
} = {}) {
  const preview = confirmedPreview;

  if (
    !preview?.mirror ||
    !preview?.current ||
    !preview?.next ||
    !isVerifiedRealBrokerMirror(preview.mirror) ||
    preview.mirror.cashEvidenceAvailable !== true
  ) {
    throw new Error(
      "Verified valuation and matching cash evidence are required."
    );
  }

  const { mirror, current, next } = preview;

  const normalizedAccountKey = String(
    brokerAccountKey || ""
  ).trim().toUpperCase();

  if (
    !normalizedAccountKey ||
    String(mirror.brokerAccountKey || "")
      .trim().toUpperCase() !== normalizedAccountKey
  ) {
    throw new Error(
      "The confirmed broker account has changed."
    );
  }

  const token = await getStoredAccessToken();
  const grant = token ? readRealGrant(token) : null;

  if (
    !token ||
    readProductMode(token) !== "REAL" ||
    !grant
  ) {
    throw new Error(
      "Reauthenticate to REAL before confirming replacement."
    );
  }

  async function requireSameAuthorization() {
    const currentToken = await getStoredAccessToken();

    if (
      currentToken !== token ||
      readProductMode(token) !== "REAL" ||
      readRealGrant(token) !== grant
    ) {
      throw new Error(
        "REAL authorization changed after replacement."
      );
    }
  }

  const holdings = mirror.holdings.map(holding => ({
    symbol: String(holding.symbol || "")
      .trim().toUpperCase(),
    quantity: Number(holding.quantity),
    averagePrice: Number(holding.averagePrice)
  }));

  if (
    !holdings.length ||
    holdings.length !== next.holdingsCount ||
    holdings.some(holding =>
      !holding.symbol ||
      !Number.isFinite(holding.quantity) ||
      holding.quantity <= 0 ||
      !Number.isFinite(holding.averagePrice) ||
      holding.averagePrice < 0
    ) ||
    !Number.isFinite(next.cash) ||
    next.cash < 0
  ) {
    throw new Error(
      "The confirmed holdings or cash preview is invalid."
    );
  }

  await requireSameAuthorization();

  let replacement;

  try {
    replacement = await replaceAuthoritativeBrokerPortfolio({
      brokerAccountKey: normalizedAccountKey,
      confirmedPreview: {
        brokerAccountKey: normalizedAccountKey,
        holdings,
        cashBalance: next.cash
      }
    });
  } catch (error) {
    if (error?.code === "BROKER_SNAPSHOT_OUTCOME_UNKNOWN") {
      clearBrokerUploadAccountDocuments(
        normalizedAccountKey
      );
    }

    throw error;
  }

  // A successful response establishes server commitment.
  // Never restore previous holdings after this boundary.

  const adoptedAt = new Date().toISOString();

  try {
    await requireSameAuthorization();

    clearBrokerUploadAccountDocuments(
      normalizedAccountKey
    );

    if (
      Number(replacement.count) !== holdings.length ||
      replacement.brokerAccountKey !== normalizedAccountKey ||
      !Number.isFinite(replacement.cashBalance) ||
      Math.abs(replacement.cashBalance - next.cash) > 0.000001
    ) {
      throw new Error(
        "The committed replacement response requires verification."
      );
    }

    const canonicalPortfolio = await loadUnifiedPortfolio({
      broker: "ALL"
    });

    await requireSameAuthorization();

    const combinedAvailableCash =
      Number(canonicalPortfolio?.availableCash);

    if (
      canonicalPortfolio?.ok !== true ||
      !Array.isArray(canonicalPortfolio.holdings) ||
      !Number.isFinite(combinedAvailableCash)
    ) {
      throw new Error(
        "Canonical portfolio refresh is unavailable."
      );
    }

    await savePortfolio(canonicalPortfolio.holdings);

    await requireSameAuthorization();

    await userSetItem(
      "availableCash",
      String(combinedAvailableCash)
    );

    await requireSameAuthorization();

    await removeBrokerAccountEvidence(
      normalizedAccountKey
    );

    await requireSameAuthorization();

    await userSetItem("LatestAuthoritativeBrokerSnapshot", JSON.stringify({
      adoptedAt,
      brokerId: mirror.brokerId,
      tradingAccount: mirror.tradingAccount,
      cdsNumber: mirror.cdsNumber,
      brokerAccountKey: mirror.brokerAccountKey,
      valuationFileName: mirror.evidenceFileName || mirror.fileName,
      cashFileName: mirror.cashEvidenceFileName,
      holdingsCount: next.holdingsCount,
      holdingsValue: next.holdingsValue,
      cashBalance: next.cash
    }));
    await addBrokerSyncAuditEvent({
      type: "BROKER_SNAPSHOT_ADOPTED",
      broker: mirror.brokerId || mirror.broker,
      accountName: mirror.accountName,
      status: "ADOPTED",
      classification: "BROKER_SOURCE_OF_TRUTH",
      brokerTotal: next.holdingsValue + next.cash,
      gatecepTotal: current.holdingsValue + current.cash,
      difference: next.holdingsValue + next.cash - current.holdingsValue - current.cash,
      cashDifference: next.cash - current.cash,
      holdingsCount: next.holdingsCount,
      matched: 0,
      mismatched: 0,
      missingAtBroker: 0,
      extraAtBroker: 0,
      issues: []
    });
    await requireSameAuthorization();

    await refreshCanonicalRealPortfolioSnapshot({
      reason: "AUTHORITATIVE_BROKER_SNAPSHOT_ADOPTED"
    });

    await requireSameAuthorization();

    return {
      committed: true,
      refreshed: true,
      adoptedAt,
      ...next,
      availableCash: combinedAvailableCash
    };
  } catch {
    return {
      committed: true,
      refreshed: false,
      adoptedAt,
      ...next,
      message:
        "Broker replacement was committed. " +
        "Refresh your REAL portfolio before continuing. " +
        "Do not submit the replacement again."
    };
  }
}
