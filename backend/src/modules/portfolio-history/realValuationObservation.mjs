// Private contract only. Input must be read by a future trusted server writer
// in ONE consistent transaction, never from a request body or mobile storage.
import { createHash } from "node:crypto";
const SOURCE = "AUTHORITATIVE_BROKER_SNAPSHOT";
const PROVIDER = "LOCAL_VERIFIED_EOD";
const PRACTICE = new Set(["GDB","GATECEP DEMO BROKER","GATECEP-DEMO",
  "GATECEP_PRACTICE","GATECEP PRACTICE","GATECEP PRACTICE BROKER",
  "GATECEP BROKER","PRACTICE","PRACTICE BROKER","SIM","SIMULATION","SIMULATION BROKER"]);
const sha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const hash = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const iso = v => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const day = v => new Date(Date.parse(v)+3*3600000).toISOString().slice(0,10); // Nairobi UTC+03
const scale=1000000n;
class Reject extends Error {}
function requireTrue(condition, reason) { if (!condition) throw new Reject(reason); }
function decimal(v, positive=false) {
  requireTrue(typeof v==="string" && /^(?:0|[1-9]\d{0,13})(?:\.\d{1,6})?$/.test(v), "INVALID_DECIMAL");
  const [whole,fraction=""]=v.split(".");
  const units=BigInt(whole)*scale+BigInt(fraction.padEnd(6,"0"));
  requireTrue(!positive || units>0n,"NONPOSITIVE_EVIDENCE");
  return units;
}
const cents = (units, divisor) => (units+divisor/2n)/divisor;
const money = v => {
  requireTrue(v>=0n && v<10n**20n,"MONEY_OUT_OF_RANGE");
  return (v/100n).toString()+"."+String(v%100n).padStart(2,"0");
};
const compare=(a,b)=>a<b?-1:a>b?1:0;
const sortRows = rows => rows.sort((a,b)=>compare(JSON.stringify(a),JSON.stringify(b)));
function account(v) {
  requireTrue(typeof v==="string" && v.length<=256 && !/[\x00-\x1f\x7f]/.test(v),"INVALID_ACCOUNT_KEY");
  const [broker,...parts]=v.trim().toUpperCase().split("|");
  requireTrue(broker.trim() && parts.length===1 && parts[0].trim() && !PRACTICE.has(broker.trim()),"NON_REAL_ACCOUNT");
  // Deliberately no implicit account alias merge.
  return v.trim().toUpperCase();
}
function symbol(v) {
  requireTrue(typeof v==="string" && /^[A-Z0-9][A-Z0-9 .&_-]{0,39}$/.test(v),"INVALID_CANONICAL_SYMBOL");
  return v;
}
function receipt(v, observedAt) {
  requireTrue(iso(v) && v<=observedAt,"INVALID_SOURCE_RECEIPT");
  return v;
}
// No historical date argument, return series, market-price fallback, or user writes.
// expectedAccounts is an independently established complete account inventory
// for the selected owner from the trusted snapshot authority (not a filtered join).
export function planRealValuationObservation(input, observedAt) {
  try {
    requireTrue(input && input.product==="REAL" && uuid(input.ownerId),"INVALID_REAL_SCOPE");
    requireTrue(iso(observedAt),"INVALID_OBSERVATION_CLOCK");
    const {ownerId,expectedAccounts,holdings,cash,snapshot,quotes}=input;
    requireTrue(Array.isArray(expectedAccounts)&&expectedAccounts.length>0&&Array.isArray(holdings)&&Array.isArray(cash)&&Array.isArray(quotes),"MISSING_SOURCE_EVIDENCE");
    requireTrue(expectedAccounts.length<=1000&&holdings.length<=100000&&cash.length<=1000&&quotes.length<=100000,"EVIDENCE_LIMIT_EXCEEDED");
    const accounts=new Set(expectedAccounts.map(account));
    requireTrue(accounts.size===expectedAccounts.length,"DUPLICATE_ACCOUNT");
    requireTrue(snapshot && snapshot.provider===PROVIDER && snapshot.coverage==="FULL_MARKET" &&
      typeof snapshot.id==="string" && /^[1-9]\d{0,18}$/.test(snapshot.id) &&
      BigInt(snapshot.id)<=9223372036854775807n && hash(snapshot.payloadHash),"INVALID_VERIFIED_EOD");
    requireTrue(snapshot.marketDate===day(observedAt),"EOD_NOT_CURRENT_NAIROBI_DAY");
    requireTrue(iso(snapshot.generatedAt)&&iso(snapshot.collectedAt)&&snapshot.generatedAt<=snapshot.collectedAt&&snapshot.collectedAt<=observedAt && day(snapshot.generatedAt)===snapshot.marketDate,"INVALID_EOD_TIMES");
    requireTrue(Number.isSafeInteger(snapshot.quoteCount)&&snapshot.quoteCount>0&&snapshot.quoteCount===quotes.length,"EOD_QUOTE_COUNT_MISMATCH");
    const prices=new Map();
    for (const q of quotes) {
      requireTrue(q && q.snapshotId===snapshot.id,"MIXED_EOD_SNAPSHOT");
      const sym=symbol(q.symbol);
      requireTrue(!prices.has(sym),"DUPLICATE_EOD_SYMBOL");
      const price=decimal(q.price,true);
      requireTrue(iso(q.quotedAt)&&q.quotedAt<=observedAt&&day(q.quotedAt)===snapshot.marketDate,"INVALID_QUOTE_TIME");
      prices.set(sym,{price,quotedAt:q.quotedAt});
    }
    const seenHoldings=new Set(),holdingAccounts=new Set(),cashAccounts=new Set(),bySymbol=new Map();
    const heldEvidence=[],cashEvidence=[];
    let holdingsProduct=0n,totalCash=0n;
    for (const h of holdings) {
      requireTrue(h&&h.ownerId===ownerId&&h.source===SOURCE,"HOLDING_SCOPE_OR_SOURCE_MISMATCH");
      const key=account(h.accountKey),sym=symbol(h.symbol);
      requireTrue(accounts.has(key),"UNEXPECTED_HOLDING_ACCOUNT");
      const unique=JSON.stringify([key,sym]);
      requireTrue(!seenHoldings.has(unique),"DUPLICATE_HOLDING");
      seenHoldings.add(unique); holdingAccounts.add(key);
      const qty=decimal(h.quantity,true),q=prices.get(sym);
      requireTrue(q,"HELD_SYMBOL_EOD_UNAVAILABLE");
      const sourceReceivedAt=receipt(h.updatedAt,observedAt);
      holdingsProduct+=qty*q.price;
      bySymbol.set(sym,(bySymbol.get(sym)??0n)+qty);
      heldEvidence.push([key,sym,qty.toString(),sourceReceivedAt,q.price.toString(),q.quotedAt]);
    }
    for (const c of cash) {
      requireTrue(c&&c.ownerId===ownerId&&c.source===SOURCE&&c.currency==="KES","CASH_SCOPE_OR_SOURCE_MISMATCH");
      const key=account(c.accountKey);
      requireTrue(accounts.has(key),"UNEXPECTED_CASH_ACCOUNT");
      requireTrue(!cashAccounts.has(key),"DUPLICATE_CASH");
      cashAccounts.add(key);
      const amount=decimal(c.cashBalance);
      totalCash+=amount;
      cashEvidence.push([key,amount.toString(),receipt(c.updatedAt,observedAt)]);
    }
    // A missing row is not zero. A cash-only account needs a separate explicit
    // empty-holdings authority; the current rows alone cannot establish that.
    requireTrue(holdingAccounts.size===accounts.size&&cashAccounts.size===accounts.size,"INCOMPLETE_ACCOUNT_EVIDENCE");
    const holdingsCents=cents(holdingsProduct,scale*scale/100n),cashCents=cents(totalCash,scale/100n);
    const components=[...bySymbol.entries()].sort((a,b)=>compare(a[0],b[0])).map(([sym,qty])=>({
      symbol:sym,quantityMicrounits:qty.toString(),priceMicrounits:prices.get(sym).price.toString(),quotedAt:prices.get(sym).quotedAt
    }));
    const evidenceHash=sha(["REAL_VALUATION_V1",ownerId,snapshot.id,snapshot.marketDate,snapshot.payloadHash,
      snapshot.generatedAt,snapshot.collectedAt,[...accounts].sort(compare),sortRows(heldEvidence),sortRows(cashEvidence)]);
    return {status:"READY",observation:{
      ownerId,marketDate:snapshot.marketDate,observedAt,provider:PROVIDER,
      eodSnapshotId:snapshot.id,eodPayloadHash:snapshot.payloadHash,evidenceHash,
      eodGeneratedAt:snapshot.generatedAt,eodCollectedAt:snapshot.collectedAt,
      holdingsValue:money(holdingsCents),availableCash:money(cashCents),netWorth:money(holdingsCents+cashCents),
      accountCount:accounts.size,holdingCount:holdings.length,quoteCount:snapshot.quoteCount,
      valuationComponents:components,method:"CURRENT_VERIFIED_SNAPSHOT_AT_SAME_DAY_EOD_V1"
    }};
  } catch (error) {
    if (error instanceof Reject) return {status:"UNAVAILABLE",reason:error.message};
    throw error;
  }
}
