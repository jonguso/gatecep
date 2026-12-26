// REAL current account evidence only. No scoring, valuation, account repair,
// writes, history generation or inference of historical returns.
import { isRealBrokerEligible } from "../broker-links/realBrokerEligibility.policy.js";

export const REAL_OPERATIONAL_EVIDENCE_PATH = "/user-portfolio/operational-evidence";
const EVIDENCE = "REAL_OPERATIONAL_ACCOUNT_EVIDENCE_V1";
const SOURCE = "AUTHORITATIVE_BROKER_SNAPSHOT";
const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const iso = v => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const text = v => typeof v === "string" && v.trim() && v.length <= 256 && !/[\x00-\x1f\x7f|]/.test(v);
const symbol = v => typeof v === "string" && /^[A-Z0-9][A-Z0-9 .&_-]{0,39}$/.test(v);
const decimal = (v,positive=false) => typeof v === "string" &&
  /^(?:0|[1-9]\d{0,13})(?:\.\d{1,6})?$/.test(v) &&
  (!positive || /[1-9]/.test(v));
const receipt = (v,checkedAt) => iso(v) && v <= checkedAt;
// Alias equivalence ONLY for documented broker names. Do not use partial
// substring matching, strip client punctuation/leading zeros, or merge raw pairs.
function account(broker, client) {
  if (!text(broker) || !text(client) || !isRealBrokerEligible(broker)) return null;
  const b=broker.trim().toUpperCase(), c=client.trim().toUpperCase();
  const canonical=["AIB","AIB-AXYS","AIB AXYS"].includes(b) ? "AIB" :
    ["ABC","ABC CAPITAL"].includes(b) ? "ABC" : b;
  return canonical+"|"+c;
}
function parseAccount(value) {
  if (typeof value !== "string" || value.length>256) return null;
  const raw=value.trim().toUpperCase(), parts=raw.split("|");
  if (parts.length!==2) return null;
  const canonical=account(...parts);
  return canonical ? {raw,canonical} : null;
}
function practice(value) {
  const b=typeof value==="string" ? value.split("|")[0].trim() : "";
  return !!b.replace(/[\s_-]+/g,"") && !isRealBrokerEligible(b);
}
function requireEvidence(condition) { if (!condition) throw Error("OPERATIONAL_EVIDENCE_UNAVAILABLE"); }
function checkedRows(rows,ownerId,max) {
  requireEvidence(Array.isArray(rows)&&rows.length<=max&&rows.every(r=>r&&r.ownerId===ownerId));
  return rows;
}

// Inputs are the trusted server's own consistent-read rows, not request data.
export function summarizeRealOperationalEvidence({ownerId,checkedAt,links,holdings,cash,history}) {
  requireEvidence(uuid(ownerId)&&iso(checkedAt));
  checkedRows(links,ownerId,1000);checkedRows(holdings,ownerId,100000);
  checkedRows(cash,ownerId,1000);checkedRows(history,ownerId,1000);
  const active=new Map(), rawGroups=new Map(), groupsByCanonical=new Map(), historyByKey=new Map();
  let activeLinks=0, unkeyedSnapshotRows=0;
  const linkIds=new Set();
  for(const l of links) {
    requireEvidence(l.status==="ACTIVE" && uuid(l.linkId) && !linkIds.has(l.linkId));
    linkIds.add(l.linkId);
    if(practice(l.broker)) continue;
    activeLinks++;
    const key=account(l.broker,l.clientNumber);
    if(!key)continue; // invalid active link remains in the denominator, never matched.
    const matches=active.get(key)??[];matches.push(l.linkId);active.set(key,matches);
  }
  for(const [kind,rows] of [["holdings",holdings],["cash",cash]]) {
    for(const row of rows) {
      if(practice(row.accountKey)||/PRACTICE/i.test(row.source??""))continue;
      const identity=parseAccount(row.accountKey);
      if(!identity){unkeyedSnapshotRows++;continue;}
      if(!rawGroups.has(identity.raw)){
        const group={canonical:identity.canonical,holdings:[],cash:[]};
        rawGroups.set(identity.raw,group);
        const keys=groupsByCanonical.get(identity.canonical)??[];
        keys.push(identity.raw);groupsByCanonical.set(identity.canonical,keys);
      }
      rawGroups.get(identity.raw)[kind].push(row);
    }
  }
  for(const row of history){
    requireEvidence(uuid(row.linkId)&&typeof row.accountKey==="string"&&typeof row.hasReady==="boolean");
    const key=JSON.stringify([row.linkId,row.accountKey]);
    requireEvidence(!historyByKey.has(key));historyByKey.set(key,row.hasReady);
  }
  let completeLinks=0, readyHistoryAccounts=0;
  for(const group of rawGroups.values()){
    const matching=active.get(group.canonical)??[];
    if(matching.length!==1||groupsByCanonical.get(group.canonical).length!==1)continue;
    if(group.holdings.length===0||group.cash.length!==1)continue;
    const symbols=new Set();
    const validHoldings=group.holdings.every(h=>{
      if(h.source!==SOURCE||!symbol(h.symbol)||!decimal(h.quantity,true)||!receipt(h.updatedAt,checkedAt)||symbols.has(h.symbol))return false;
      symbols.add(h.symbol);return true;
    });
    const c=group.cash[0];
    if(!validHoldings||c.source!==SOURCE||c.currency!=="KES"||!decimal(c.cashBalance)||!receipt(c.updatedAt,checkedAt))continue;
    completeLinks++;
    // Canonical execution-history key comes from the exact owned link.
    // An unrelated alias, stale generation or a different link cannot satisfy it.
    if(historyByKey.get(JSON.stringify([matching[0],group.canonical]))===true)readyHistoryAccounts++;
  }
  const snapshotGroups=rawGroups.size;
  const linksNeedingReview=activeLinks-completeLinks, groupsNeedingReview=snapshotGroups-completeLinks;
  const status=linksNeedingReview||groupsNeedingReview||unkeyedSnapshotRows ? "REVIEW_REQUIRED" :
    completeLinks ? "MATCHED" : "NO_ACCOUNT_EVIDENCE";
  return {ok:true,productScope:"REAL",evidence:EVIDENCE,status,checkedAt,
    activeLinks,snapshotGroups,completeLinks,linksNeedingReview,groupsNeedingReview,unkeyedSnapshotRows,readyHistoryAccounts};
}

const ISO = col => `to_char(${col} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
export const OPERATIONAL_READ_SQL = Object.freeze({
  eligible: `SELECT u.id::text AS "ownerId", ${ISO("transaction_timestamp()")} AS "checkedAt"
    FROM public.auth_users u JOIN public.real_subscription_entitlements e ON e.user_id=u.id
    WHERE u.id=$1::uuid AND u.role='USER' AND u.status='ACTIVE'
    AND u.email_verified_at<=transaction_timestamp() AND u.phone_verified_at<=transaction_timestamp()
    AND e.product_scope='REAL_INVESTOR' AND e.status='ACTIVE' AND e.version BETWEEN 1 AND 9007199254740991
    AND e.starts_at<=transaction_timestamp() AND e.expires_at>transaction_timestamp() AND e.revoked_at IS NULL LIMIT 2`,
  links: `SELECT user_id::text AS "ownerId",id::text AS "linkId",broker,client_number AS "clientNumber",status
    FROM public.user_broker_links WHERE user_id=$1::uuid AND status='ACTIVE' LIMIT 1001`,
  holdings: `SELECT user_id::text AS "ownerId",broker AS "accountKey",symbol,
    trim_scale(quantity)::text AS quantity,source,${ISO("updated_at")} AS "updatedAt"
    FROM public.user_portfolios WHERE user_id=$1::uuid LIMIT 100001`,
  cash: `SELECT user_id::text AS "ownerId",broker AS "accountKey",currency,
    trim_scale(cash_balance)::text AS "cashBalance",source,${ISO("updated_at")} AS "updatedAt"
    FROM public.user_cash_balances WHERE user_id=$1::uuid LIMIT 1001`,
  history: `SELECT a.user_id::text AS "ownerId",a.broker_link_id::text AS "linkId",a.broker_account_key AS "accountKey",
    EXISTS(SELECT 1 FROM public.investor_broker_transaction_history h
      WHERE h.user_id=a.user_id AND h.broker_link_id=a.broker_link_id AND h.broker_account_key=a.broker_account_key
      AND h.authority_generation=a.current_generation AND h.historical_execution_state='READY'
      AND h.execution_confirmed IS TRUE AND h.fifo_eligible IS TRUE AND h.can_affect_fifo IS TRUE
      AND h.execution_date<=(transaction_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
      AND h.execution_price>0 AND h.execution_price<'Infinity'::numeric
      AND h.total_traded_quantity>0 AND h.total_traded_quantity<'Infinity'::numeric
      AND h.side IN ('BUY','SELL') AND btrim(coalesce(h.symbol,''))<>'') AS "hasReady"
    FROM public.investor_broker_transaction_history_authority a
    JOIN public.user_broker_links l ON l.user_id=a.user_id AND l.id=a.broker_link_id AND l.status='ACTIVE'
    WHERE a.user_id=$1::uuid AND a.current_generation>=1 LIMIT 1001`
});
function resultRows(result){requireEvidence(Array.isArray(result?.rows));return result.rows;}
export function createRealOperationalEvidenceReadHandler({pool,enabled=()=>false}={}) {
  if(typeof pool?.connect!=="function"||typeof enabled!=="function")throw Error("OPERATIONAL_READ_DEPENDENCIES_INVALID");
  return async function readOperationalEvidence(req,res){
    res.set("Cache-Control","no-store");
    const id=req.user,session=req.authSession,access=req.realAccess;
    if(!enabled())return res.status(503).json({ok:false,code:"REAL_OPERATIONAL_EVIDENCE_HELD"});
    if(req.method!=="GET"||req.path!==REAL_OPERATIONAL_EVIDENCE_PATH||
      !id||!uuid(id.id)||id.role!=="USER"||id.status!=="ACTIVE"||!session?.id||
      session.userId!==id.id||access?.scope!=="REAL_INVESTOR"||access.userId!==id.id||access.sessionId!==session.id)
      return res.status(403).json({ok:false,code:"REAL_STEP_UP_REQUIRED"});
    if(Object.keys(req.query??{}).length||Object.keys(req.body??{}).length)
      return res.status(400).json({ok:false,code:"OPERATIONAL_EVIDENCE_QUERY_NOT_SUPPORTED"});
    let db, transaction=false, discard=false, status=503, body={ok:false,code:"REAL_OPERATIONAL_EVIDENCE_UNAVAILABLE"};
    try{
      db=await pool.connect();
      // Same PostgreSQL snapshot for account links, holdings, cash and history.
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");transaction=true;
      await db.query("SET LOCAL statement_timeout = '5s'");
      await db.query("SET LOCAL lock_timeout = '2s'");
      const read=async sql=>resultRows(await db.query(sql,[id.id]));
      const eligible=await read(OPERATIONAL_READ_SQL.eligible);
      if(eligible.length!==1||eligible[0].ownerId!==id.id){
        status=403;body={ok:false,code:"REAL_STEP_UP_REQUIRED"};
      }else{
        const links=await read(OPERATIONAL_READ_SQL.links),holdings=await read(OPERATIONAL_READ_SQL.holdings);
        const cash=await read(OPERATIONAL_READ_SQL.cash),history=await read(OPERATIONAL_READ_SQL.history);
        body=summarizeRealOperationalEvidence({ownerId:id.id,checkedAt:eligible[0].checkedAt,links,holdings,cash,history});
        status=200;
      }
    }catch{status=503;body={ok:false,code:"REAL_OPERATIONAL_EVIDENCE_UNAVAILABLE"};}
    finally{
      if(db){
        if(transaction){try{await db.query("ROLLBACK");}catch{discard=true;status=503;body={ok:false,code:"REAL_OPERATIONAL_EVIDENCE_UNAVAILABLE"};}}
        else discard=true;
        db.release(discard);
      }
    }
    if(!enabled())return res.status(503).json({ok:false,code:"REAL_OPERATIONAL_EVIDENCE_HELD"});
    return res.status(status).json(body);
  };
}
