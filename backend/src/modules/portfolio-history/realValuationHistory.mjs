// Server-owned prospective observations. No connection at import/construction.
// No request-triggered writes. One immutable aggregate observation/owner/EOD date.
import { planRealValuationObservation } from "./realValuationObservation.mjs";
import { normalizeBroker } from "../../utils/normalizeBroker.js";
import { isRealBrokerEligible } from "../broker-links/realBrokerEligibility.policy.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BATCH = 100;
const READ_LIMIT = 180;
const SOURCE = "REAL_PORTFOLIO_VALUATION_OBSERVATIONS_V1";
const PROVIDER = "LOCAL_VERIFIED_EOD";
const ISO = col => `to_char(${col} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const DAY = "(transaction_timestamp() AT TIME ZONE 'Africa/Nairobi')::date";
// Same persisted identity and entitlement conditions as REAL access; the worker
// has no investor login session, and cannot mint or bypass an interactive grant.
const ELIGIBLE = `u.role='USER' AND u.status='ACTIVE'
 AND u.email_verified_at <= transaction_timestamp()
 AND u.phone_verified_at <= transaction_timestamp()
 AND e.product_scope='REAL_INVESTOR' AND e.status='ACTIVE'
 AND e.version BETWEEN 1 AND 9007199254740991
 AND e.starts_at <= transaction_timestamp()
 AND e.expires_at > transaction_timestamp() AND e.revoked_at IS NULL`;
const ELIGIBLE_JOIN = `FROM public.auth_users u JOIN public.real_subscription_entitlements e
 ON e.user_id=u.id AND e.product_scope='REAL_INVESTOR'`;

const SQL = Object.freeze({
  marketReady: `SELECT 1 FROM public.market_eod_snapshots
    WHERE provider='LOCAL_VERIFIED_EOD' AND market_date=(statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
    AND coverage='FULL_MARKET' LIMIT 1`,
  selectOwners: `SELECT u.id::text AS "ownerId" ${ELIGIBLE_JOIN}
    WHERE ${ELIGIBLE} AND ($1::uuid IS NULL OR u.id>$1::uuid)
    AND NOT EXISTS (SELECT 1 FROM public.real_portfolio_valuation_observations o
      WHERE o.owner_id=u.id AND o.market_date=${DAY})
    ORDER BY u.id LIMIT ${BATCH}`,
  clock: `SELECT ${ISO("transaction_timestamp()")} AS "observedAt", to_char(${DAY},'YYYY-MM-DD') AS "marketDate"`,
  lockOwner: `SELECT u.id::text AS "ownerId" ${ELIGIBLE_JOIN}
    WHERE u.id=$1::uuid AND ${ELIGIBLE} FOR SHARE OF u,e`,
  existing: `SELECT 1 FROM public.real_portfolio_valuation_observations
    WHERE owner_id=$1::uuid AND market_date=$2::date LIMIT 1`,
  links: `SELECT user_id::text AS "ownerId",broker,client_number AS "clientNumber",status
    FROM public.user_broker_links WHERE user_id=$1::uuid AND status='ACTIVE' LIMIT 1001`,
  holdings: `SELECT user_id::text AS "ownerId",broker AS "accountKey",symbol,
    trim_scale(quantity)::text AS quantity,source,${ISO("updated_at")} AS "updatedAt"
    FROM public.user_portfolios WHERE user_id=$1::uuid LIMIT 100001`,
  cash: `SELECT user_id::text AS "ownerId",broker AS "accountKey",currency,
    trim_scale(cash_balance)::text AS "cashBalance",source,${ISO("updated_at")} AS "updatedAt"
    FROM public.user_cash_balances WHERE user_id=$1::uuid LIMIT 1001`,
  market: `SELECT id::text AS id,provider,coverage,to_char(market_date,'YYYY-MM-DD') AS "marketDate",
    ${ISO("generated_at")} AS "generatedAt",${ISO("collected_at")} AS "collectedAt",
    quote_count AS "quoteCount",payload_hash AS "payloadHash"
    FROM public.market_eod_snapshots WHERE provider='LOCAL_VERIFIED_EOD'
    AND market_date=$1::date LIMIT 2`,
  quotes: `SELECT snapshot_id::text AS "snapshotId",symbol,trim_scale(price)::text AS price,
    ${ISO("quoted_at")} AS "quotedAt" FROM public.market_eod_quotes
    WHERE snapshot_id=$1::bigint LIMIT 100001`,
  insert: `INSERT INTO public.real_portfolio_valuation_observations
    (owner_id,market_date,observed_at,provider,valuation_method,eod_snapshot_id,eod_payload_hash,
     evidence_hash,eod_generated_at,eod_collected_at,holdings_value,available_cash,
     account_count,holding_count,quote_count,valuation_components)
    SELECT $1::uuid,$2::date,$3::timestamptz,$4,$5,$6::bigint,$7,$8,$9::timestamptz,$10::timestamptz,
      $11::numeric,$12::numeric,$13::integer,$14::integer,$15::integer,$16::jsonb
    WHERE $2::date=(clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
    AND EXISTS (SELECT 1 ${ELIGIBLE_JOIN} WHERE u.id=$1::uuid AND ${ELIGIBLE}
      AND e.expires_at>clock_timestamp())
    ON CONFLICT (owner_id,market_date) DO NOTHING RETURNING 1`,
  read: `WITH eligible AS (
      SELECT u.id ${ELIGIBLE_JOIN} WHERE u.id=$1::uuid AND ${ELIGIBLE}
    )
    SELECT v."marketDate",v."observedAt",v."holdingsValue",v."availableCash",v."netWorth"
    FROM eligible a LEFT JOIN LATERAL (
      SELECT to_char(market_date,'YYYY-MM-DD') AS "marketDate",${ISO("observed_at")} AS "observedAt",
        holdings_value::text AS "holdingsValue",available_cash::text AS "availableCash",net_worth::text AS "netWorth"
      FROM public.real_portfolio_valuation_observations
      WHERE owner_id=a.id AND market_date<=${DAY} AND observed_at<=transaction_timestamp()
      ORDER BY market_date DESC LIMIT ${READ_LIMIT+1}
    ) v ON true ORDER BY v."marketDate" DESC NULLS LAST`
});

// Use the same canonical broker alias authority as the authoritative replacement
// writer. A canonical alias may prove link identity but never merge holdings/cash.
function canonicalAccount(broker, clientNumber) {
  if (typeof broker !== "string" || typeof clientNumber !== "string") return null;
  const b=broker.trim().toUpperCase(), c=clientNumber.trim().toUpperCase();
  if (!b || !c || b.includes("|") || c.includes("|") || /[\x00-\x1f\x7f]/.test(b+c)) return null;
  if (!isRealBrokerEligible(b)) return null;
  return normalizeBroker(b)+"|"+c;
}
function parseAccount(value) {
  if (typeof value !== "string" || value.length>256) return null;
  const key=value.trim().toUpperCase();
  const parts=key.split("|");
  if (parts.length!==2) return null;
  const canonical=canonicalAccount(...parts);
  return canonical ? {key,canonical} : null;
}
function knownPracticeBroker(value) {
  const b=typeof value==="string" ? value.split("|")[0].trim() : "";
  return !!b && !isRealBrokerEligible(b);
}
function accountInventory(ownerId, links, holdings, cash) {
  if (links.length>1000 || holdings.length>100000 || cash.length>1000) return null;
  const active=new Set(), raw=new Map();
  for (const l of links) {
    if (l.ownerId!==ownerId || l.status!=="ACTIVE") return null;
    if (knownPracticeBroker(l.broker)) continue;
    const key=canonicalAccount(l.broker,l.clientNumber);
    if (!key || active.has(key)) return null;
    active.add(key);
  }
  const keptH=[],keptC=[];
  for(const [rows,result] of [[holdings,keptH],[cash,keptC]]) {
    for (const r of rows) {
      if (r.ownerId!==ownerId) return null;
      if (knownPracticeBroker(r.accountKey) || /PRACTICE/i.test(r.source??"")) continue;
      const account=parseAccount(r.accountKey);
      if (!account || !active.has(account.canonical)) return null;
      const earlier=raw.get(account.canonical);
      if (earlier && earlier!==account.key) return null;
      raw.set(account.canonical,account.key);
      result.push({...r,accountKey:account.key});
    }
  }
  if (!active.size || active.size!==raw.size) return null;
  return {expectedAccounts:[...raw.values()],holdings:keptH,cash:keptC};
}
function rows(result) {
  if (!Array.isArray(result?.rows)) throw Error("INVALID_DATABASE_RESULT");
  return result.rows;
}

async function captureOwner(pool, ownerId, enabled) {
  if (!enabled()) return "DISABLED";
  if (!UUID.test(ownerId)) return "INVALID_OWNER";
  const db=await pool.connect();
  let inTransaction=false, discard=false;
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    inTransaction=true;
    await db.query("SET LOCAL statement_timeout='8s'");
    await db.query("SET LOCAL lock_timeout='2s'");
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    const time=rows(await db.query(SQL.clock));
    if (time.length!==1) throw Error("OBSERVATION_CLOCK_UNAVAILABLE");
    const {observedAt,marketDate}=time[0];
    const owner=rows(await db.query(SQL.lockOwner,[ownerId]));
    let result="NOT_ELIGIBLE";
    if (owner.length===1 && owner[0].ownerId===ownerId) {
      if(rows(await db.query(SQL.existing,[ownerId,marketDate])).length) result="ALREADY_CAPTURED";
      else {
        const market=rows(await db.query(SQL.market,[marketDate]));
        if (market.length!==1) result="SAME_DAY_EOD_UNAVAILABLE";
        else {
          const links=rows(await db.query(SQL.links,[ownerId]));
          const holdings=rows(await db.query(SQL.holdings,[ownerId]));
          const cash=rows(await db.query(SQL.cash,[ownerId]));
          const inventory=accountInventory(ownerId,links,holdings,cash);
          if (!inventory) result="INCOMPLETE_ACCOUNT_INVENTORY";
          else {
            const quotes=rows(await db.query(SQL.quotes,[market[0].id]));
            const planned=planRealValuationObservation({product:"REAL",ownerId,...inventory,snapshot:market[0],quotes},observedAt);
            if (planned.status!=="READY") result=planned.reason;
            else if (!enabled()) result="DISABLED";
            else {
              const o=planned.observation;
              const inserted=await db.query(SQL.insert,[o.ownerId,o.marketDate,o.observedAt,o.provider,o.method,
                o.eodSnapshotId,o.eodPayloadHash,o.evidenceHash,o.eodGeneratedAt,o.eodCollectedAt,o.holdingsValue,
                o.availableCash,o.accountCount,o.holdingCount,o.quoteCount,JSON.stringify(o.valuationComponents)]);
              result=inserted.rowCount===1?"CAPTURED":"DUPLICATE_OR_CAPTURE_WINDOW_CLOSED";
            }
          }
        }
      }
    }
    await db.query("COMMIT");
    inTransaction=false;
    return result;
  } catch {
    if(inTransaction)try{await db.query("ROLLBACK");inTransaction=false;}catch{discard=true;}
    return "CAPTURE_FAILED";
  } finally {db.release(discard);}
}

// Only mounted as an opt-in callback on the existing market scheduler.
// The cursor rotates failed/incomplete owners rather than starving later owners.
export function createRealValuationHistoryWorker({pool,enabled=()=>false,log=()=>{}}={}) {
  if (typeof pool?.query!=="function" || typeof pool?.connect!=="function" || typeof enabled!=="function") throw Error("HISTORY_WORKER_DEPENDENCIES_INVALID");
  let busy=false,cursor=null;
  return async function runValuationHistoryCycle() {
    if(!enabled())return {status:"DISABLED"};
    if(busy)return {status:"BUSY"};
    busy=true;
    try {
      if(!rows(await pool.query(SQL.marketReady)).length) return {status:"SAME_DAY_EOD_UNAVAILABLE"};
      let owners=rows(await pool.query(SQL.selectOwners,[cursor]));
      if(!owners.length&&cursor!==null){cursor=null;owners=rows(await pool.query(SQL.selectOwners,[null]));}
      const counts={};
      for(const row of owners) {
        if(!enabled())break;
        const outcome=await captureOwner(pool,row.ownerId,enabled);
        counts[outcome]=(counts[outcome]??0)+1;
        if(UUID.test(row.ownerId))cursor=row.ownerId;
      }
      if(owners.length<BATCH)cursor=null;
      const totals={status:"COMPLETE",selected:owners.length,counts};
      log(totals); // only aggregate reason counts, no account identifiers or amounts.
      return totals;
    } catch {log({status:"UNAVAILABLE"});return {status:"UNAVAILABLE"};}
    finally{busy=false;}
  };
}

export function createRealValuationHistoryReadHandler({pool,enabled=()=>false}={}) {
  if(typeof pool?.query!=="function"||typeof enabled!=="function")throw Error("HISTORY_READ_DEPENDENCIES_INVALID");
  return async function readValuationHistory(req,res) {
    res.set("Cache-Control","no-store");
    const identity=req.user,session=req.authSession,access=req.realAccess;
    if(!enabled())return res.status(503).json({ok:false,code:"REAL_VALUATION_HISTORY_HELD"});
    if(!identity || !UUID.test(identity.id) || identity.role!=="USER" || identity.status!=="ACTIVE"
       || !session?.id || session.userId!==identity.id || access?.scope!=="REAL_INVESTOR"
       || access.userId!==identity.id || access.sessionId!==session.id) {
      return res.status(403).json({ok:false,code:"REAL_STEP_UP_REQUIRED"});
    }
    // Fixed owner from the verified request, no user/date/account/query override.
    if(Object.keys(req.query??{}).length) return res.status(400).json({ok:false,code:"HISTORY_QUERY_NOT_SUPPORTED"});
    try {
      const records=rows(await pool.query(SQL.read,[identity.id]));
      if(!enabled())return res.status(503).json({ok:false,code:"REAL_VALUATION_HISTORY_HELD"});
      if(!records.length)return res.status(403).json({ok:false,code:"REAL_STEP_UP_REQUIRED"});
      const list=records[0].marketDate===null?[]:records.slice(0,READ_LIMIT).map(r=>({
        marketDate:r.marketDate,observedAt:r.observedAt,holdingsValue:r.holdingsValue,
        availableCash:r.availableCash,netWorth:r.netWorth
      }));
      return res.status(200).json({ok:true,scope:"REAL_INVESTOR",source:SOURCE,
        status:list.length?"AVAILABLE":"EMPTY",observations:list,hasMore:records.length>READ_LIMIT});
    }catch{return res.status(503).json({ok:false,code:"REAL_VALUATION_HISTORY_UNAVAILABLE"});}
  };
}
