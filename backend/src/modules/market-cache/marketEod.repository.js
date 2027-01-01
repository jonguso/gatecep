import crypto from "node:crypto";
import { pool } from "../../database/db.js";
import { qualifyEodRows, assertAutomaticEodSnapshot, minimumEodQuotes, validMarketDate, quoteInstant, CANONICAL_QUOTE_COUNT } from "./marketEodQuoteFreshness.js";
import { normalizeDatabaseMarketDate } from "./marketDate.js";

const numberOrNull = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const positiveNumberOrNull = (value) => {
  if (
    value === null ||
    value === undefined ||
    String(value).trim() === ""
  ) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) &&
    parsed > 0
    ? parsed
    : null;
};

export async function saveVerifiedEodSnapshot(snapshot = {}) {
  if (snapshot?.valuationEligible !== true) throw new Error("Only valuation-eligible market data can be persisted as verified EOD.");
  const marketDate=snapshot.marketDate;
  const generatedAt=new Date(quoteInstant(snapshot.generatedAt));
  if(!validMarketDate(marketDate)||!Number.isFinite(generatedAt.getTime())||generatedAt.getTime()>Date.now()+300000)
    throw Error("Verified EOD snapshot requires a valid market date and timestamp.");
  // Preserve the existing authorized manual EOD entry, but never silently substitute a timestamp.
  const qualification=snapshot.provider==="APIFY_NSE_KENYA_MARKET_DATA"
    ? assertAutomaticEodSnapshot(snapshot)
    : snapshot.provider==="APIFY_MANUAL_EOD"
      ? qualifyEodRows(snapshot.data,snapshot)
      : null;
  if(!qualification||qualification.count!==snapshot.data.length||qualification.count<minimumEodQuotes())
    throw Error("Verified EOD snapshot includes unqualified rows or provider.");
  const rows=qualification.data;

  const payloadHash = String(snapshot.checksum || "").trim()
    || crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Do not overwrite any legacy HFCK-bearing historical session, even on a forced
    // or manual re-collection of that date. New canonical sessions need no migration.
    const retired = await client.query(
      `SELECT s.id FROM public.market_eod_snapshots s
        WHERE s.provider = $1 AND s.market_date = $2 AND EXISTS
          (SELECT 1 FROM public.market_eod_quotes q WHERE q.snapshot_id = s.id AND upper(trim(q.symbol)) = 'HFCK')
        FOR UPDATE OF s`, ["LOCAL_VERIFIED_EOD",marketDate]);
    if(retired.rows.length)throw Error("Historical HFCK snapshot is preserved; same-date replacement held.");
    const saved = await client.query(
      `INSERT INTO public.market_eod_snapshots
        (provider, upstream_source, market_date, generated_at, coverage, quote_count, payload_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (provider, market_date) DO UPDATE SET
         upstream_source = EXCLUDED.upstream_source,
         generated_at = EXCLUDED.generated_at,
         collected_at = NOW(),
         coverage = EXCLUDED.coverage,
         quote_count = EXCLUDED.quote_count,
         payload_hash = EXCLUDED.payload_hash
       RETURNING id`,
      [
        "LOCAL_VERIFIED_EOD",
        snapshot.provider || snapshot.upstreamSource || "VERIFIED_UPSTREAM",
        marketDate,
        generatedAt.toISOString(),
        qualification.coverage,
        rows.length,
        payloadHash
      ]
    );
    const snapshotId = saved.rows[0].id;
    await client.query("DELETE FROM public.market_eod_quotes WHERE snapshot_id = $1", [snapshotId]);
    for (const row of rows) {
      await client.query(
        `INSERT INTO public.market_eod_quotes
          (snapshot_id, symbol, name, sector, price, previous_close, change_amount, change_percent,
           volume, turnover, bid, ask, shares_outstanding, market_cap, quoted_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          snapshotId,
          row.symbol,
          row.name || row.symbol,
          row.sector || "Unknown",
          row.price,
          numberOrNull(row.prevClose),
          numberOrNull(row.change),
          numberOrNull(row.changePct),
          numberOrNull(row.volume),
          numberOrNull(row.turnover),
          numberOrNull(row.bid),
          numberOrNull(row.ask),
          positiveNumberOrNull(row.sharesOutstanding),
          positiveNumberOrNull(row.marketCapitalization),
          row.quotedAt
        ]
      );
    }
    await client.query("COMMIT");
    return { snapshotId, marketDate, count: rows.length, payloadHash };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function readLatestVerifiedEodSnapshot() {
  const snapshotResult = await pool.query(
    `SELECT id, provider, upstream_source, market_date, generated_at, collected_at,
            coverage, quote_count, payload_hash
       FROM public.market_eod_snapshots
      ORDER BY market_date DESC, generated_at DESC
      LIMIT 1`
  );
  const snapshot = snapshotResult.rows[0];
  if (!snapshot) return null;
  const quoteResult = await pool.query(
    `SELECT symbol, name, sector, price, previous_close, change_amount, change_percent,
            volume, turnover, bid, ask, shares_outstanding, market_cap, quoted_at
       FROM public.market_eod_quotes
      WHERE snapshot_id = $1
      ORDER BY symbol`,
    [snapshot.id]
  );
  const storedRows = quoteResult.rows.map((row) => ({
    symbol: row.symbol,
    name: row.name,
    sector: row.sector,
    price: Number(row.price),
    lastPrice: Number(row.price),
    prevClose: numberOrNull(row.previous_close),
    change: numberOrNull(row.change_amount),
    changePct: numberOrNull(row.change_percent),
    volume: numberOrNull(row.volume),
    turnover: numberOrNull(row.turnover),
    bid: numberOrNull(row.bid),
    ask: numberOrNull(row.ask),
    sharesOutstanding: positiveNumberOrNull(row.shares_outstanding),
    marketCapitalization: positiveNumberOrNull(row.market_cap),
    quotedAt: row.quoted_at,
    priceSource: "LOCAL_VERIFIED_EOD",
    hasLivePrice: false
  }));
  const marketDate=normalizeDatabaseMarketDate(snapshot.market_date);
  let qualified;
  try{
    qualified=qualifyEodRows(storedRows,{marketDate,generatedAt:snapshot.generated_at},{allowRetired:true});
  }catch{
    qualified={data:[],count:0,pricedCount:0,unpricedCount:CANONICAL_QUOTE_COUNT,coverage:"PARTIAL_FRESH_MARKET"};
  }
  const minimum=snapshot.upstream_source==="APIFY_MANUAL_EOD"
    ? minimumEodQuotes()
    : Math.max(minimumEodQuotes(),CANONICAL_QUOTE_COUNT-1);
  // The historical database remains intact. This current read view alone excludes
  // retired identities and prices not belonging to the snapshot's market date.
  return {
    provider: "LOCAL_VERIFIED_EOD",
    upstreamSource: snapshot.upstream_source,
    valuationEligible: qualified.count>=minimum,
    coverage: qualified.coverage,
    marketDate,
    generatedAt: snapshot.generated_at,
    collectedAt: snapshot.collected_at,
    payloadHash: snapshot.payload_hash,
    pricedCount: qualified.pricedCount,
    unpricedCount: qualified.unpricedCount,
    count: qualified.count,
    data: qualified.data
  };
}
