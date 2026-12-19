import { canonicalFifoAccountKey, isCompletedLotExecution, loadCanonicalFifoContext } from "./brokerLotHistoryEvidenceService.js";
import { buildHistoricalSecurityLotLedger } from "./historicalSecurityLotLedgerService.js";
import { normalizeTransactionDateEvidence } from "./transactionDateNormalizationService.js";
import { canonicalSecuritySymbol } from "./securityIdentityService.js";

const EPSILON = 0.000001;
const n = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const text = value => String(value ?? "").trim();
const accountOf = row => canonicalFifoAccountKey(row?.brokerAccountKey || row?.broker);

function sideOf(row) {
  const side = text(row.side || row.type).toUpperCase();
  if (side === "B" || side.includes("BUY")) return "BUY";
  if (side === "S" || side.includes("SELL")) return "SELL";
  return side || "UNKNOWN";
}

export function buildTransactionLedgerReconciliation({
  verified = [], unverified = [], holdings = [], authorityAccountKeys = [],
  unavailableAccountKeys = []
} = {}) {
  const trusted = new Set(authorityAccountKeys.map(canonicalFifoAccountKey));
  const raw = [...verified, ...unverified];
  const groups = new Map();
  const seen = new Set();
  const groupFor = (symbol, brokerAccountKey) => {
    const key = JSON.stringify([symbol, brokerAccountKey]);
    if (!groups.has(key)) groups.set(key, {
      symbol, brokerAccountKey, brokerQuantity: 0, sourceRows: [], rows: []
    });
    return groups.get(key);
  };

  for (const holding of holdings) {
    const symbol = canonicalSecuritySymbol(holding.symbol || holding.ticker);
    const group = groupFor(symbol, accountOf(holding));
    group.brokerQuantity += n(holding.quantity ?? holding.qty ?? holding.shares);
  }

  raw.forEach((row, sourceIndex) => {
    const symbol = canonicalSecuritySymbol(row.canonicalSymbol || row.symbol);
    const brokerAccountKey = accountOf(row);
    const group = groupFor(symbol, brokerAccountKey);
    const date = normalizeTransactionDateEvidence(row);
    const side = sideOf(row);
    const quantity = n(row.quantity || row.filledQuantity || row.tradedQuantity);
    const price = n(row.price || row.averagePrice || row.executionPrice);
    const executionId = text(row.exchangeOrderNo || row.exchangeOrderNumber || row.exchangeOrderId);
    const identity = JSON.stringify([brokerAccountKey, executionId]);
    const reasons = [];
    if (!brokerAccountKey || !trusted.has(brokerAccountKey)) reasons.push("CANONICAL_HISTORY_UNAVAILABLE");
    if (!executionId || seen.has(identity)) reasons.push("INVALID_OR_DUPLICATE_EXECUTION_ID");
    if (executionId) seen.add(identity);
    if (!symbol || !date.executionDate || !["BUY", "SELL"].includes(side) ||
        !(quantity > 0) || !(price > 0) || row.canAffectFifo === false ||
        row.fifoEligible === false || row.executionConfirmed === false || !isCompletedLotExecution(row)) {
      reasons.push("EXECUTION_NOT_FIFO_READY");
    }
    const fifoIncluded = reasons.length === 0;
    group.sourceRows.push(row);
    group.rows.push({
      id: executionId || `ROW-${sourceIndex}`, sourceIndex, brokerAccountKey,
      rawSymbol: text(row.rawSymbol || row.symbol), symbol, canonicalSymbol: symbol,
      rawDate: date.rawExecutionDate, date: date.executionDate,
      executionDate: date.executionDate, rawExecutionDate: date.rawExecutionDate,
      settlementDate: date.settlementDate,
      dateNormalizationMethod: date.executionDateMethod,
      effectiveDate: date.executionDate,
      side, quantity, price,
      status: text(row.status || row.orderStatus).toUpperCase() || "UNKNOWN",
      brokerReference: row.brokerReference || row.id || executionId || null,
      fifoIncluded, canonicalEligible: fifoIncluded, exclusionReasons: reasons
    });
  });

  const bySymbol = new Map();
  for (const group of groups.values()) {
    const { symbol, brokerAccountKey, brokerQuantity } = group;
    let runningQuantity = 0;
    const rows = group.rows.sort((a,b) =>
      text(a.executionDate).localeCompare(text(b.executionDate)) || a.sourceIndex-b.sourceIndex
    ).map(row => {
      if (row.fifoIncluded) runningQuantity += row.side === "SELL" ? -row.quantity : row.quantity;
      return { ...row, runningQuantity: row.fifoIncluded ? runningQuantity : null };
    });
    // Reconstruct the actual open lots, including historic sales. Equality of
    // signed totals alone is not sufficient when a historical sale was unmatched.
    const ledger = buildHistoricalSecurityLotLedger({
      symbol, transactions: group.sourceRows, currentQuantity: brokerQuantity,
      strictCanonical: true
    });
    const hasAuthority = Boolean(brokerAccountKey) && trusted.has(brokerAccountKey);
    // Empty, established history is valid only for a zero position.
    const closedEmpty = !group.sourceRows.length && Math.abs(brokerQuantity) <= EPSILON;
    const reconciled = hasAuthority && rows.every(row => row.fifoIncluded) &&
      (ledger.available || closedEmpty) && Math.abs(runningQuantity - brokerQuantity) <= EPSILON;
    const account = {
      brokerAccountKey: brokerAccountKey || "UNSCOPED",
      brokerQuantity, ledgerQuantity: runningQuantity, difference: runningQuantity - brokerQuantity,
      reconciled, status: reconciled ? "RECONCILED" : !hasAuthority ? "CANONICAL_HISTORY_UNAVAILABLE" :
        rows.some(row => !row.fifoIncluded) ? "EXECUTION_EVIDENCE_GAP" : ledger.status,
      excludedCount: rows.filter(row => !row.fifoIncluded).length, rows
    };
    if (!bySymbol.has(symbol)) bySymbol.set(symbol, []);
    bySymbol.get(symbol).push(account);
  }
  const securities = [...bySymbol.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([symbol, accounts]) => {
    const brokerQuantity = accounts.reduce((sum, row) => sum + row.brokerQuantity, 0);
    const ledgerQuantity = accounts.reduce((sum, row) => sum + row.ledgerQuantity, 0);
    const reconciled = accounts.every(row => row.reconciled);
    const rows = accounts.flatMap(row => row.rows).sort((a,b) =>
      text(a.executionDate).localeCompare(text(b.executionDate)) || a.sourceIndex-b.sourceIndex);
    return {
      symbol, canonicalSymbol: symbol, accounts, brokerQuantity, ledgerQuantity,
      difference: ledgerQuantity - brokerQuantity, reconciled,
      status: reconciled ? "RECONCILED" : "NOT_RECONCILED",
      includedCount: rows.filter(row => row.fifoIncluded).length,
      excludedCount: rows.filter(row => !row.fifoIncluded).length, rows
    };
  });
  const rows = securities.flatMap(item => item.rows);
  return {
    version: "CANONICAL_FIFO_RECONCILIATION_V1",
    evidenceDriven: true, readOnly: true, mutatesRealPortfolio: false,
    mutatesPracticePortfolio: false, securities, rows, unavailableAccountKeys,
    summary: {
      securityCount: securities.length,
      reconciledCount: securities.filter(item => item.reconciled).length,
      gapCount: securities.filter(item => !item.reconciled).length,
      evidenceRowCount: rows.length,
      fifoIncludedCount: rows.filter(row => row.fifoIncluded).length,
      excludedOrRestrictedCount: rows.filter(row => !row.fifoIncluded).length
    }
  };
}

export async function loadTransactionLedgerReconciliation() {
  const context = await loadCanonicalFifoContext();
  return buildTransactionLedgerReconciliation({
    verified: context.records,
    holdings: context.holdings,
    authorityAccountKeys: context.accountKeys,
    unavailableAccountKeys: context.unavailableAccountKeys
  });
}
