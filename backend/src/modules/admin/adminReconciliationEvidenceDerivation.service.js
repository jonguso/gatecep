function reconciliationError(
  status,
  code,
  message
) {
  const error =
    new Error(message);

  error.status = status;
  error.code = code;

  return error;
}

function requireVerifiedExtraction(
  extraction,
  identityVerification,
  expectedReportType
) {
  if (
    identityVerification?.identityVerified !== true
  ) {
    throw reconciliationError(
      409,
      "RECONCILIATION_EVIDENCE_IDENTITY_UNVERIFIED",
      "Broker evidence identity must be verified before it can become authoritative."
    );
  }

  const reportType =
    String(
      extraction?.reportType || ""
    )
      .trim()
      .toLowerCase();

  if (
    reportType !==
    expectedReportType
  ) {
    throw reconciliationError(
      409,
      "RECONCILIATION_EVIDENCE_REPORT_TYPE_INVALID",
      `Expected ${expectedReportType} broker evidence.`
    );
  }

  if (
    !Array.isArray(extraction?.rows) ||
    extraction.rows.length === 0
  ) {
    throw reconciliationError(
      422,
      "RECONCILIATION_EVIDENCE_ROWS_REQUIRED",
      "Verified broker evidence must contain structured rows."
    );
  }

  return extraction.rows;
}

function finiteNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim();

  if (
    !/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(normalized)
  ) {
    return null;
  }

  const result = Number(
    normalized.replaceAll(",", "")
  );

  return Number.isFinite(result)
    ? result
    : null;
}


function readValuationField(row, aliases) {
  const normalize = value =>
    String(value).trim().toLowerCase()
      .replace(/[^a-z0-9]/g, "");

  const accepted = new Set(aliases.map(normalize));

  const matches = Object.entries(row || {})
    .filter(([key, value]) =>
      accepted.has(normalize(key)) &&
      value !== undefined &&
      value !== null &&
      String(value).trim() !== ""
    );

  if (!matches.length) return undefined;

  const first = matches[0][1];

  for (const [, value] of matches.slice(1)) {
    if (
      String(value).trim() !== String(first).trim() &&
      (
        finiteNumber(value) === null ||
        finiteNumber(first) === null ||
        finiteNumber(value) !== finiteNumber(first)
      )
    ) {
      throw reconciliationError(
        422,
        "RECONCILIATION_VALUATION_FIELD_CONFLICT",
        "Broker valuation contains conflicting equivalent fields."
      );
    }
  }

  return first;
}

function readOptionalValuationNumber(row, aliases) {
  const raw = readValuationField(row, aliases);

  if (raw === undefined) return null;

  const value = finiteNumber(raw);

  if (value === null || value < 0) {
    throw reconciliationError(
      422,
      "RECONCILIATION_VALUATION_PRICE_INVALID",
      "Broker valuation contains an invalid market price or value."
    );
  }

  return value;
}

export function deriveAdminValuationHoldings({
  extraction,
  identityVerification
} = {}) {
  const rows =
    requireVerifiedExtraction(
      extraction,
      identityVerification,
      "valuation"
    );

  const holdings =
    rows.map(
      (row, index) => {
        const symbol =
          String(
            readValuationField(row, [
              "Security",
              "Symbol",
              "Security Code",
              "Counter",
              "Ticker",
              "Share Code",
              "Stock",
              "Instrument"
            ]) || ""
          )
            .trim()
            .toUpperCase();

        const quantity =
          finiteNumber(
            readValuationField(row, [
              "Quantity",
              "Qty",
              "Shares",
              "Units",
              "Qty Held",
              "No. of Shares",
              "Number of Shares"
            ])
          );

        const averagePrice =
          finiteNumber(
            readValuationField(row, [
              "Avg.Price",
              "Avg Price",
              "Average Price",
              "Weighted Average Price",
              "WAP",
              "Cost Price",
              "Book Price",
              "Purchase Price",
              "Buying Price",
              "Avg Cost"
            ])
          );

        if (
          !symbol ||
          quantity === null ||
          quantity <= 0 ||
          averagePrice === null ||
          averagePrice < 0
        ) {
          throw reconciliationError(
            422,
            "RECONCILIATION_VALUATION_ROW_INVALID",
            `Valuation row ${index + 1} is not safe for authoritative replacement.`
          );
        }

                const uploadedMarketPrice =
          readOptionalValuationNumber(row, [
            "Market Price",
            "Current Price",
            "Price",
            "Last Price",
            "Closing Price",
            "Unit Price",
            "Market Rate"
          ]);

        const uploadedMarketValue =
          readOptionalValuationNumber(row, [
            "Market Value",
            "Current Value",
            "Value",
            "Valuation",
            "Holding Value",
            "Current Valuation",
            "Market Valuation",
            "Total Value"
          ]);

        const marketPrice =
          uploadedMarketPrice !== null
            ? uploadedMarketPrice
            : uploadedMarketValue !== null
              ? uploadedMarketValue / quantity
              : null;

        const marketValue =
          uploadedMarketValue !== null
            ? uploadedMarketValue
            : marketPrice !== null
              ? quantity * marketPrice
              : null;

        const result = {
          symbol,
          quantity,
          averagePrice
        };

        if (marketPrice !== null) {
          if (!Number.isFinite(marketPrice)) {
            throw reconciliationError(
              422,
              "RECONCILIATION_VALUATION_PRICE_INVALID",
              "Derived broker market price is invalid."
            );
          }

          result.marketPrice = marketPrice;
        }

        if (marketValue !== null) {
          if (!Number.isFinite(marketValue)) {
            throw reconciliationError(
              422,
              "RECONCILIATION_VALUATION_VALUE_INVALID",
              "Derived broker market value is invalid."
            );
          }

          result.marketValue = marketValue;
          result.profitLoss =
            marketValue - quantity * averagePrice;

          if (!Number.isFinite(result.profitLoss)) {
            throw reconciliationError(
              422,
              "RECONCILIATION_VALUATION_VALUE_INVALID",
              "Derived broker profit or loss is invalid."
            );
          }
        }

        return result;
      }
    );

  if (
    holdings.length === 0
  ) {
    throw reconciliationError(
      422,
      "RECONCILIATION_VALUATION_EMPTY",
      "Valuation evidence contains no authoritative holdings."
    );
  }

  return holdings;
}

export function deriveAdminCashBalance({
  extraction,
  identityVerification
} = {}) {
  const rows =
    requireVerifiedExtraction(
      extraction,
      identityVerification,
      "cash"
    );


  // Prefer explicitly identified Ledger Balance evidence.
  // Do not substitute available funds or pending payments.

  const ledgerRows = [];

  for (const [index, row] of rows.entries()) {
    const fields = Object.entries(row || {})
      .filter(([key]) =>
        String(key)
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "") === "ledgerbalance"
      );

    if (!fields.length) continue;

    const populated = fields.filter(([, value]) =>
      value !== undefined &&
      value !== null &&
      String(value).trim() !== ""
    );

    if (!populated.length) continue;

    const balances = populated.map(([, value]) =>
      finiteNumber(value)
    );

    if (
      balances.some(value =>
        value === null || value < 0
      ) ||
      new Set(balances).size !== 1
    ) {
      throw reconciliationError(
        422,
        "RECONCILIATION_LEDGER_BALANCE_INVALID",
        "Explicit Ledger Balance evidence is invalid or conflicting."
      );
    }

    const dateText = String(row?.Date || "").trim();

    const timestamp = dateText
      ? Date.parse(dateText)
      : null;

    if (
      dateText &&
      !Number.isFinite(timestamp)
    ) {
      throw reconciliationError(
        422,
        "RECONCILIATION_LEDGER_DATE_INVALID",
        "Ledger Balance evidence contains an invalid date."
      );
    }

    ledgerRows.push({
      index,
      timestamp,
      balance: balances[0],
      particulars: String(row?.Particulars || "")
    });
  }

  if (ledgerRows.length) {
    const allDated = ledgerRows.every(row =>
      Number.isFinite(row.timestamp)
    );

    let selected;

    if (allDated) {
      selected = ledgerRows.reduce(
        (current, candidate) =>
          candidate.timestamp > current.timestamp ||
          (
            candidate.timestamp === current.timestamp &&
            candidate.index > current.index
          )
            ? candidate
            : current
      );
    } else {
      // Undated or mixed-date evidence is accepted only
      // when every explicit Ledger Balance agrees.

      if (
        new Set(
          ledgerRows.map(row => row.balance)
        ).size !== 1 ||
        ledgerRows.some(row =>
          /\bDr\b/i.test(row.particulars)
        )
      ) {
        throw reconciliationError(
          422,
          "RECONCILIATION_LEDGER_BALANCE_AMBIGUOUS",
          "Ledger Balance evidence cannot be resolved safely."
        );
      }

      selected = ledgerRows[ledgerRows.length - 1];
    }

   if (/\bDr\b/i.test(selected.particulars)) {
      throw reconciliationError(
        422,
        "RECONCILIATION_LEDGER_BALANCE_DIRECTION_UNSAFE",
        "A debit Ledger Balance cannot become available cash."
      );
    }

    return selected.balance;
  }

  /*
   * Broker statements provide authoritative closing cash.
   * Historical cash movements are supporting information,
   * not independently reconciled transactions.
   */

  const isPopulated = value =>
    value !== undefined &&
    value !== null &&
    String(value).trim() !== "";

  const substantiveRows = rows.filter(row =>
    Object.values(row || {}).some(isPopulated)
  );

  const closingRow =
    substantiveRows[substantiveRows.length - 1];

  if (!closingRow) {
    throw reconciliationError(
      422,
      "RECONCILIATION_CASH_BALANCE_UNAVAILABLE",
      "Cash evidence does not contain a closing balance."
    );
  }

  const balanceFields = Object.entries(closingRow)
    .filter(([key, value]) =>
      String(key)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "") === "balance" &&
      isPopulated(value)
    );

  if (!balanceFields.length) {
    throw reconciliationError(
      422,
      "RECONCILIATION_CASH_BALANCE_UNAVAILABLE",
      "The final statement row has no closing balance."
    );
  }

  const particulars =
    String(closingRow.Particulars || "");

  const particularsCredit =
    /\bCr\b/i.test(particulars);

  const particularsDebit =
    /\bDr\b/i.test(particulars);

  const closingBalances = balanceFields.map(
    ([, rawValue]) => {
      const raw = String(rawValue).trim();

      const suffix = raw.match(/\s*(Cr|Dr)$/i);

      const direction = suffix
        ? suffix[1].toLowerCase()
        : "";

      const numericText = suffix
        ? raw.slice(0, suffix.index).trim()
        : raw;

      const balance = finiteNumber(numericText);

      if (balance === null || balance < 0) {
        throw reconciliationError(
          422,
          "RECONCILIATION_CASH_ROW_INVALID",
          "The final statement balance is invalid."
        );
      }

      const hasCreditMarker =
        direction === "cr" || particularsCredit;

      const hasDebitMarker =
        direction === "dr" || particularsDebit;

      if (
        hasDebitMarker ||
        (balance !== 0 && !hasCreditMarker)
      ) {
        throw reconciliationError(
          422,
          "RECONCILIATION_CASH_BALANCE_DIRECTION_UNSAFE",
          "The closing cash balance has an unsafe or unverified direction."
        );
      }

      return balance;
    }
  );

  if (new Set(closingBalances).size !== 1) {
    throw reconciliationError(
      422,
      "RECONCILIATION_CASH_BALANCE_AMBIGUOUS",
      "The final statement row contains conflicting balances."
    );
  }

  return closingBalances[0];
}
