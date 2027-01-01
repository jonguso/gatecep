import { API_URL } from "../../config/apiConfig";
import { userGetItem, userSetItem } from "../auth/userStorage";
import { canonicalSecuritySymbol } from "../../features/trading/securityIdentityService";

import { findCurrentNseSecurity } from "../../utils/nseSecurityMaster.js";
import { isSessionQuote } from "./nseQuoteFreshness.js";

const CACHE_KEY = "canonicalNseQuoteSnapshot";
const MIN_REFRESH_MS = 45 * 1000;
const MAX_STALE_MS = 24 * 60 * 60 * 1000;
const SYNTHETIC_SOURCE = /(demo|mock|fake|fallback|simulat|generated)/i;

let inFlight = null;
let memorySnapshot = null;

const clean = (value) => String(value ?? "").trim();
const symbol = (value) =>
  canonicalSecuritySymbol(
    clean(value).toUpperCase().replace(/\.NR$/i, "")
  );

export function nseProviderSymbol(value) {
  const canonical = symbol(value);
  return ({ EQT: "EQTY", IM: "IMH" })[canonical] || canonical;
}
const number = (value) => {
  const parsed = Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};

function ageMs(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? Date.now() - timestamp : Infinity;
}

// Conservative latest expected completed weekday EOD session.
// Exchange holidays require an independently verified calendar.
function expectedEodDate(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Nairobi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(now)
      .filter(part => part.type !== "literal")
      .map(part => [part.type, part.value])
  );

  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);

  const daysBack =
    parts.weekday === "Sun" ? 2 :
    parts.weekday === "Sat" ? 1 :
    minutes < 15 * 60 + 20
      ? parts.weekday === "Mon" ? 3 : 1
      : 0;

  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - daysBack);

  return date.toISOString().slice(0, 10);
}

function quoteStatus(snapshot, now = new Date()) {
  if (
    !snapshot ||
    !Array.isArray(snapshot.quotes) ||
    normalizeRows({ ...snapshot, data:snapshot.quotes }, now.getTime()).length === 0
  ) return "UNAVAILABLE";

  if (
    snapshot.valuationEligible !== true ||
    SYNTHETIC_SOURCE.test(String(snapshot.source || ""))
  ) return "UNAVAILABLE";

  const marketDate = snapshot.marketDate;

  if (
    typeof marketDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(marketDate)
  ) return "UNAVAILABLE";

  const parsedDate = new Date(`${marketDate}T12:00:00Z`);
  if (
    !Number.isFinite(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== marketDate
  ) return "UNAVAILABLE";

  const expectedDate = expectedEodDate(now);

  if (marketDate > expectedDate) return "UNAVAILABLE";

  return marketDate === expectedDate
    ? "EOD"
    : "STALE";
}

function normalizeRows(payload = {}, now=Date.now()) {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.prices)
      ? payload.prices
      : [];
  const map=new Map(),seen=new Set(),duplicates=new Set();
  for(const row of rows){
    const ticker = findCurrentNseSecurity(symbol(row?.symbol ?? row?.ticker ?? row?.code))?.symbol;
    if(!ticker)continue;
    if(seen.has(ticker)){duplicates.add(ticker);continue;}
    seen.add(ticker);
    const price = number(row?.lastPrice ?? row?.currentPrice ?? row?.price ?? row?.close);
    if(!(price>0)||!isSessionQuote(row,payload,now)||SYNTHETIC_SOURCE.test(String(row?.priceSource??"")))continue;
    map.set(ticker,{
      symbol: ticker,
      price,
      previousClose: number(row?.previousClose ?? row?.prevClose),
      change: number(row?.change),
      changePct: number(row?.changePct ?? row?.percentChange),
      quotedAt: row.quotedAt
    });
  }
  return [...map.values()].filter(q=>!duplicates.has(q.symbol));
}

function sourceName(payload = {}) {
  if (Array.isArray(payload)) return "NSE_PRICE_ENDPOINT";
  return clean(payload?.provider ?? payload?.source ?? payload?.priceSource ?? "NSE_PRICE_ENDPOINT");
}

export function buildNsePriceMap(snapshot = {}) {
  if(quoteStatus(snapshot)==="UNAVAILABLE")return {};
  return normalizeRows({...snapshot,data:snapshot?.quotes}).reduce((map, quote) => {
    map[quote.symbol] = {
      price: quote.price,
      lastPrice: quote.price,
      currentPrice: quote.price,
      quotedAt: quote.quotedAt,
      source: snapshot.source
    };
    return map;
  }, {});
}

export function isNseMarketSessionOpen(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false
  }).formatToParts(date).reduce((result, item) => ({ ...result, [item.type]: item.value }), {});
  if (["Sat", "Sun"].includes(parts.weekday)) return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= 9 * 60 && minutes <= 15 * 60 + 30;
}

async function readCache() {
  if (memorySnapshot) return memorySnapshot;
  try {
    const raw = await userGetItem(CACHE_KEY);
    memorySnapshot = raw ? JSON.parse(raw) : null;
  } catch {
    memorySnapshot = null;
  }
  return memorySnapshot;
}

async function fetchSnapshot() {
  const response = await fetch(`${API_URL}/prices?t=${Date.now()}`);
  if (!response.ok) throw new Error("NSE market-price request failed.");
  const payload = await response.json();
  const source = sourceName(payload);
  if (SYNTHETIC_SOURCE.test(source) || payload?.valuationEligible !== true) {
    const error = new Error("Only a verified market provider can value a REAL portfolio.");
    error.code = "UNVERIFIED_PRICE_SOURCE";
    throw error;
  }
  const quotes = normalizeRows(payload);
  if (!quotes.length) throw new Error("The NSE market feed returned no usable prices.");
  const snapshot = {
    status: "STALE",
    source,
    valuationEligible: true,
    marketDate: payload?.marketDate || null,
    generatedAt: payload?.generatedAt || null,
    receivedAt: new Date().toISOString(),
    quotes
  };
  snapshot.status = quoteStatus(snapshot);
  memorySnapshot = snapshot;
  await userSetItem(CACHE_KEY, JSON.stringify(snapshot));
  return snapshot;
}

export async function loadCanonicalNseQuotes({ force = false } = {}) {
  const stored = await readCache();
  const cached=stored?{...stored,quotes:normalizeRows({...stored,data:stored.quotes})}:null;
  if (!force && cached && ageMs(cached.receivedAt) < MIN_REFRESH_MS) {
    return { ...cached, status: quoteStatus(cached) };
  }
  if (!inFlight) inFlight = fetchSnapshot().finally(() => { inFlight = null; });
  try {
    return await inFlight;
  } catch (error) {
    if (cached && quoteStatus(cached)!=="UNAVAILABLE" && ageMs(cached.receivedAt) <= MAX_STALE_MS) {
      return { ...cached, status: "STALE", error: error?.message || "Market prices are temporarily unavailable." };
    }
    return {
      status: "UNAVAILABLE", source: null, generatedAt: null, receivedAt: null, quotes: [],
      error: error?.message || "Market prices are unavailable."
    };
  }
}

export function overlayCanonicalNseQuotes(holdings = [], snapshot = {}) {
  // Verified EOD eligibility is independent of session freshness.
  const classifiedStatus = quoteStatus(snapshot);
  const eligible =
    classifiedStatus === "EOD" || classifiedStatus === "STALE";
  const valuationStatus =
    eligible && snapshot?.status === "STALE"
      ? "STALE"
      : classifiedStatus;
  const priceMap = eligible ? buildNsePriceMap(snapshot) : {};
  let updatedCount = 0;
  const enriched = (Array.isArray(holdings) ? holdings : []).map((holding) => {
    const ticker = findCurrentNseSecurity(symbol(holding?.symbol ?? holding?.ticker ?? holding?.code))?.symbol;
    const quote = priceMap[ticker];
    if (!quote || !Number.isFinite(quote.price) || quote.price <= 0) {
      return { ...holding, marketPriceStatus: "BROKER_VALUATION" };
    }
    const quantity = number(holding?.quantity ?? holding?.qty ?? holding?.shares) || 0;
    updatedCount += 1;
    return {
      ...holding,
      brokerMarketPrice: number(holding?.marketPrice ?? holding?.price),
      brokerMarketValue: number(holding?.marketValue ?? holding?.currentValue),
      marketPrice: quote.price,
      price: quote.price,
      marketValue: quantity * quote.price,
      currentValue: quantity * quote.price,
      marketPriceStatus: valuationStatus,
      marketPriceSource: snapshot?.source,
      marketPriceUpdatedAt: quote.quotedAt
    };
  });
  return { holdings: enriched, updatedCount, totalCount: enriched.length };
}
