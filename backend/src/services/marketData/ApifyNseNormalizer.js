import { applySecurityMaster } from "../../data/nseSecurityMaster.js";
import { quoteInstant } from "../../modules/market-cache/marketEodQuoteFreshness.js";

const clean = (value) => String(value ?? "").trim();
const numeric = (value) => {
  const parsed = Number(String(value ?? "").replace(/,/g, "").replace(/[^0-9.+-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};

const positiveNumericOrNull = (value) => {
  if (
    value === null ||
    value === undefined ||
    String(value).trim() === ""
  ) {
    return null;
  }

  const parsed = numeric(value);

  return parsed !== null &&
    parsed > 0
    ? parsed
    : null;
};

function candidateRows(payload) {
  if (!Array.isArray(payload)) return [];
  if (payload.length !== 1) return payload;
  const item = payload[0] || {};
  for (const key of ["data", "prices", "quotes", "items", "results", "stocks", "securities"]) {
    if (Array.isArray(item[key])) return item[key];
  }
  return payload;
}

function isNseRow(row = {}) {
  const exchange = clean(row?.exchange ?? row?.market ?? row?.exchangeCode).toUpperCase();
  return !exchange || exchange === "NSE" || exchange === "NAIROBI SECURITIES EXCHANGE";
}

// Prefer explicit upstream quote fields. A malformed preferred field stays invalid.
export function explicitApifyQuoteAt(row) {
  const value=clean(row?.quotedAt ?? row?.last_updated ?? row?.quoteTime ?? row?.asOf ??
    row?.updatedAt ?? row?.timestamp ?? row?.marketDate ?? row?.market_date);
  const t=quoteInstant(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : "";
}
export function resolveApifyAsOf(payload) {
  const dates=candidateRows(payload).filter(isNseRow).map(explicitApifyQuoteAt).filter(Boolean).sort();
  return dates.at(-1) || "";
}

export function resolveApifySource(payload) {
  const first = Array.isArray(payload) ? payload[0] || {} : payload || {};
  return clean(first.source ?? first.provider ?? first.dataSource ?? "NSE Kenya Market Data");
}

export function normalizeApifyNseRows(payload) {
  return candidateRows(payload).filter(isNseRow).map((row) => {
    const symbol = clean(row?.symbol ?? row?.ticker ?? row?.code ?? row?.securityCode ?? row?.counter ?? row?.security)
      .toUpperCase().replace(/\.(NR|NSE)$/i, "");
    const price = numeric(row?.lastPrice ?? row?.currentPrice ?? row?.marketPrice ?? row?.price ?? row?.price_kes ?? row?.close ?? row?.lastTradedPrice);
    if (!symbol || !(price > 0)) return null;
    const quotedAt = explicitApifyQuoteAt(row);
    return applySecurityMaster({
      ...row,
      symbol,
      price,
      lastPrice: price,
      prevClose: numeric(row?.prevClose ?? row?.previousClose ?? row?.previousPrice),
      change: numeric(row?.change ?? row?.priceChange),
      changePct: numeric(row?.changePct ?? row?.change_pct ?? row?.percentChange ?? row?.percentageChange),
      volume: numeric(row?.volume ?? row?.sharesTraded),
      turnover: numeric(row?.turnover ?? row?.valueTraded),
      bid: numeric(row?.bid ?? row?.bestBid),
      ask: numeric(row?.ask ?? row?.bestAsk),
      sharesOutstanding: positiveNumericOrNull(
        row?.shares_outstanding ??
        row?.sharesOutstanding
      ),
      marketCapitalization: positiveNumericOrNull(
        row?.market_cap ??
        row?.marketCapitalization ??
        row?.marketCap
      ),
      quotedAt,
      exchange: "NSE",
      hasLivePrice: true
    });
  }).filter(Boolean);
}
