// Native observation only. No database, publication, portfolio, cache or provider writes.
import { NSE_SECURITIES, getSecurityBySymbol } from "../../data/nseSecurityMaster.js";
import { fetchDirectMarketSource, assessDirectMarketShadow } from "../../services/marketData/NseDirectMarketShadow.mjs";
import { getNairobiMarketClock, isEodCollectionDue } from "./marketEodPolicy.js";

const SOURCE_FLAGS = Object.freeze({
  MANSA_MARKETS: "NSE_DIRECT_MANSA_ACCESS_APPROVED",
  MARKETLENS360: "NSE_DIRECT_MARKETLENS_ACCESS_APPROVED"
});
const canonicalSymbols = new Set(NSE_SECURITIES.map(security => security.symbol));
const RETRY_MS = 60 * 60 * 1000;
const isEnabled = env => env.NSE_DIRECT_SHADOW_ENABLED === "true";
const permitted = (env, source) => isEnabled(env) && env[SOURCE_FLAGS[source]] === "true";
const copy = value => structuredClone(value);
const protection = Object.freeze({ valuationEligible: false, publicationAuthorized: false, authority: "PRIVATE_SHADOW_ONLY" });

// Reference input is only the existing cache, not a newly fetched quote or DB write.
function referenceIndex(snapshot, date) {
  const reference = { status: "NO_SAME_SESSION_VERIFIED_REFERENCE", rows: new Map() };
  if (snapshot?.provider !== "LOCAL_VERIFIED_EOD" || snapshot.valuationEligible !== true ||
      snapshot.marketDate !== date || !Array.isArray(snapshot.data) || snapshot.data.length > 250) return reference;
  const seen = new Set(), duplicates = new Set();
  for (const row of snapshot.data) {
    const symbol = getSecurityBySymbol(row?.symbol)?.symbol;
    if (!canonicalSymbols.has(symbol)) continue;
    if (seen.has(symbol)) duplicates.add(symbol);
    seen.add(symbol);
    const price = row.price;
    if (typeof price === "number" && Number.isFinite(price) && price > 0 &&
        (row.marketDate == null || row.marketDate === date)) reference.rows.set(symbol, price);
  }
  for (const symbol of duplicates) reference.rows.delete(symbol);
  if (reference.rows.size) reference.status = "SAME_SESSION_LOCAL_VERIFIED_EOD";
  return reference;
}

function compareReference(parsed, reference, date) {
  const counts = { EXACT_REPORTED_PRICE: 0, DIFFERENT_REPORTED_PRICE: 0, NOT_COMPARABLE: 0 };
  for (const row of parsed?.rows ?? []) {
    const expected = reference.rows.get(row.symbol);
    if (parsed?.metadata?.dateDisagreement || row.marketDate !== date ||
        row.active === false || row.rowStale === true ||
        typeof row.reportedPrice !== "number" || !Number.isFinite(row.reportedPrice) ||
        row.reportedPrice <= 0 || expected === undefined) counts.NOT_COMPARABLE++;
    else counts[row.reportedPrice === expected ? "EXACT_REPORTED_PRICE" : "DIFFERENT_REPORTED_PRICE"]++;
  }
  return counts;
}

// One bounded in-process runner, called by the existing market scheduler.
// Keep last successful source evidence separate from latest attempt; never merge dates/providers.
export function createNativeMarketShadowCollector({
  env = process.env,
  now = () => new Date(),
  fetchImpl = (...args) => globalThis.fetch(...args),
  log = summary => console.log("Native market shadow:", JSON.stringify(summary))
} = {}) {
  let inFlight = false, lastAttemptMs = null, latest = null;
  const lastSuccessful = Object.create(null);
  const skip = reason => ({ status: reason, ...protection, updated: false });
  const status = () => copy({
    enabled: isEnabled(env),
    approvedSources: Object.keys(SOURCE_FLAGS).filter(source => permitted(env, source)),
    running: inFlight,
    latest,
    lastSuccessful,
    ...protection
  });
  async function runIfDue(referenceSnapshot = null) {
    if (!isEnabled(env)) return skip("DISABLED");
    const sources = Object.keys(SOURCE_FLAGS).filter(source => permitted(env, source));
    if (!sources.length) return skip("SOURCE_ACCESS_REVIEW_REQUIRED");
    if (inFlight) return skip("COLLECTION_IN_PROGRESS");
    const at = now();
    if (!(at instanceof Date) || !Number.isFinite(at.getTime())) return skip("INVALID_CLOCK");
    // Use the established Nairobi EOD schedule; weekends and before-close checks do no work.
    // Invalid cutoff configuration must not trigger collection.
    const hour = Number(process.env.MARKET_EOD_COLLECTION_HOUR || 15);
    const minute = Number(process.env.MARKET_EOD_COLLECTION_MINUTE || 20);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 ||
        !Number.isInteger(minute) || minute < 0 || minute > 59) return skip("INVALID_EOD_POLICY");
    if (!isEodCollectionDue({ now: at, latestMarketDate: null })) return skip("NOT_DUE");
    if (lastAttemptMs !== null && at.getTime() - lastAttemptMs < RETRY_MS) return skip("RETRY_WINDOW");
    const date = getNairobiMarketClock(at).date;
    const reference = referenceIndex(referenceSnapshot, date);
    inFlight = true;
    lastAttemptMs = at.getTime();
    try {
      const observations = Object.create(null), results = Object.create(null);
      // Sequential bounded HTTPS GET requests. Per-source errors never abort other approved sources.
      for (const source of sources) {
        if (!permitted(env, source)) {
          results[source] = { status: "ACCESS_HELD" };
          continue;
        }
        try {
          const parsed = await fetchDirectMarketSource(source, { sourceAccessApproved: true, fetchImpl });
          if (!permitted(env, source)) {
            results[source] = { status: "ACCESS_HELD" };
            continue;
          }
          observations[source] = parsed;
          results[source] = {
            status: "OBSERVED_NOT_VERIFIED", retrievedAt: parsed.retrievedAt,
            receivedRows: parsed.receivedRows, mappedRows: parsed.rows.length,
            unsupportedRows: parsed.unsupportedRows, discardedRows: parsed.discardedRows,
            duplicateCount: parsed.duplicateSymbols.length,
            sourceDate: parsed.metadata.marketDate ?? null,
            dateDisagreement: parsed.metadata.dateDisagreement === true,
            referenceComparison: compareReference(parsed, reference, date)
          };
        } catch {
          results[source] = { status: "SOURCE_FETCH_OR_PARSE_FAILED" };
        }
      }
      // Revoked access must not populate a current comparison after an asynchronous request.
      for (const source of sources) if (!permitted(env, source)) {
        delete observations[source];
        results[source] = { status: "ACCESS_HELD" };
      }
      for (const [source, parsed] of Object.entries(observations)) lastSuccessful[source] = copy(parsed);
      const comparison = assessDirectMarketShadow({
        mansa: observations.MANSA_MARKETS ?? null, marketLens: observations.MARKETLENS360 ?? null,
        expectedMarketDate: date
      });
      const success = Object.keys(observations).length;
      const summary = {
        status: success === 0 ? "FAILED_OR_HELD" : success === sources.length ? "OBSERVED" : "PARTIAL",
        checkedAt: at.toISOString(), expectedMarketDate: date,
        referenceStatus: reference.status, referenceCount: reference.rows.size,
        sources: results, crossSourceCounts: comparison.counts,
        ...protection
      };
      latest = { summary, observations, comparison };
      // Only aggregate diagnostics; no source HTML, credentials, internal URLs or prices in logs.
      try { log(copy(summary)); } catch { /* diagnostics must never affect collection */ }
      return { ...copy(summary), updated: success > 0 };
    } finally {
      inFlight = false;
    }
  }
  return { runIfDue, getStatus: status };
}

const runner = createNativeMarketShadowCollector();
export const collectNativeMarketShadowIfDue = snapshot => runner.runIfDue(snapshot);
export const getNativeMarketShadowStatus = () => runner.getStatus();
