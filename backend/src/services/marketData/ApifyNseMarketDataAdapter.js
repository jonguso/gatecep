import axios from "axios";
import { normalizeApifyNseRows, resolveApifyAsOf, resolveApifySource } from "./ApifyNseNormalizer.js";
import { assertFreshApifyNseQuote, normalizeApifyActorId } from "./ApifyNsePolicy.js";
import { NSE_SECURITIES } from "../../data/nseSecurityMaster.js";
import { qualifyEodRows, quoteMarketDate, minimumEodQuotes } from "../../modules/market-cache/marketEodQuoteFreshness.js";

const clean = (value) => String(value ?? "").trim();

export function buildApifyNseQuoteInput() {
  return {
    dataset: "quote",
    exchangeCode: "NSE",
    tickers: NSE_SECURITIES.map((security) =>
      clean(security.apifyTicker || security.symbol)
    ).filter(Boolean)
  };
}

function configuration() {
  const token = clean(process.env.APIFY_API_TOKEN);
  const actorId = normalizeApifyActorId(
    process.env.APIFY_ACTOR_ID || "mansalabs/african-stock-market-data"
  );
  if (!token) throw new Error("APIFY_API_TOKEN is required for APIFY_NSE market data.");
  let input = {};
  try {
    input = JSON.parse(process.env.APIFY_ACTOR_INPUT_JSON || "{}");
  } catch {
    throw new Error("APIFY_ACTOR_INPUT_JSON must be valid JSON.");
  }
  return { token, actorId, input };
}

const adapter = {
  async getPrices() {
    const { token, actorId } = configuration();
    const input = buildApifyNseQuoteInput();
    const runTimeoutSeconds = Math.min(300, Math.max(30, Number(process.env.APIFY_RUN_TIMEOUT_SECONDS || 180)));
    const response = await axios.post(
      `https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/run-sync-get-dataset-items`,
      input,
      {
        params: {
          format: "json",
          timeout: runTimeoutSeconds,
          maxItems: Number(process.env.APIFY_MAX_ITEMS || 500),
          maxTotalChargeUsd: Number(process.env.APIFY_MAX_TOTAL_CHARGE_USD || 0.40)
        },
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        timeout: (runTimeoutSeconds + 15) * 1000
      }
    );
    const payload = response.data || [];
    const asOf = resolveApifyAsOf(payload);
    assertFreshApifyNseQuote(asOf);
    const data = normalizeApifyNseRows(payload);
    if (!data.length) throw new Error("Apify NSE Actor returned no usable quote rows.");
    const provider = "APIFY_NSE_KENYA_MARKET_DATA";
    const inputRows = Array.isArray(payload)
      ? payload.filter((row) => !row?.exchange || String(row.exchange).toUpperCase() === "NSE").length
      : 0;
    const categories = [...new Set((Array.isArray(payload) ? payload : []).map((row) => row?.category).filter(Boolean))];
    const marketDate=quoteMarketDate(asOf);
    const qualification=qualifyEodRows(data,{marketDate,generatedAt:asOf});
    const fullIdentity=data.length===inputRows&&!categories.length&&
      qualification.canonicalObservedSymbols.length===NSE_SECURITIES.length;
    const eligible=fullIdentity&&qualification.count>=Math.max(minimumEodQuotes(),NSE_SECURITIES.length-1);
    return {
      provider,upstreamSource:resolveApifySource(payload),valuationEligible:eligible,
      coverage:fullIdentity?qualification.coverage:"PARTIAL_RANKED_MARKET",
      canonicalCoverage:fullIdentity?"FULL_CANONICAL_MARKET":"PARTIAL_CANONICAL_MARKET",
      canonicalObservedSymbols:qualification.canonicalObservedSymbols,
      canonicalCount:qualification.canonicalCount,pricedCount:qualification.pricedCount,
      unpricedCount:qualification.unpricedCount,categories,generatedAt:asOf,marketDate,
      count:qualification.count,data:qualification.data.map(row=>({...row,priceSource:provider}))
    };
  }
};

export default adapter;
