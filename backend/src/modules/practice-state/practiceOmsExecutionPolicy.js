// GateCEP's existing server-side NSE universe, not a client-provided flag.
import { NSE_SECURITIES } from "../../data/nseSecurityMaster.js";
import { createPracticeOmsAccountingKernel } from "./practiceOmsAccountingKernel.candidate.js";
import { validatePracticeOmsRaw, omsRequire } from "./practiceOmsState.repository.candidate.js";
import { isActiveOrder } from "./practiceOmsLifecycle.candidate.js";

const normalize = value => String(value || "").toUpperCase().replace(/\s+/g,"").replace(/[^A-Z0-9]/g,"").trim();
export function isCurrentPracticeSecurity(symbol) {
  const key=normalize(symbol);
  return !!key && Array.isArray(NSE_SECURITIES) && NSE_SECURITIES.some(item=>
    [item.symbol,...(Array.isArray(item.aliases)?item.aliases:[])].some(value=>normalize(value)===key));
}
const review=new Set(["DRAFT","REVIEW","PENDING"]);
const fillable=new Set(["ROUTED","BROKER_RECEIVED","PARTIAL_FILL"]);
const isPrepared=o=>o.status==="QUEUED"&&o.practiceHandoffConfirmed!==true;
const inFlight=o=>(o.status==="QUEUED"&&o.practiceHandoffConfirmed===true)||fillable.has(o.status)||o.status==="BROKER_SELECTED";

// Runs INSIDE the existing account/OMS lock, after both expected revisions
// were checked. No economic write and no alternate accounting implementation.
export async function enforcePracticeOmsExecutionPolicy(owner,{state,oms},command) {
  if(!["PREPARE","CONFIRM_PREPARED","QUEUE","FILL"].includes(command.type))return;
  const execution=validatePracticeOmsRaw(owner,oms.executionRaw);
  omsRequire(execution?.id===command.executionId,"PRACTICE_OMS_EXECUTION_REQUIRED");
  const orders=execution.orders, selected=new Set(command.orderIds);
  const portfolio=JSON.parse(state.snapshot.practicePortfolio);
  if(command.type==="PREPARE"||command.type==="CONFIRM_PREPARED"){
    const prepared=orders.filter(isPrepared),chosen=orders.filter(o=>selected.has(o.id));
    omsRequire(!orders.some(inFlight),"PRACTICE_OMS_RESUME_REQUIRED");
    if(command.type==="PREPARE"){
      omsRequire(chosen.length===1&&selected.size===1&&(review.has(chosen[0].status)||isPrepared(chosen[0])),
        "PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
    }else{
      omsRequire(prepared.length>0&&selected.size===prepared.length&&prepared.every(o=>selected.has(o.id)),
        "PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
    }
    // Reserve/check the entire proposed prepared subset under both DB locks.
    // No cash or share mutation until confirmed routing and settlement.
    const proposed=orders.filter(o=>isPrepared(o)||selected.has(o.id));
    const kernel=createPracticeOmsAccountingKernel({owner,withPracticePortfolioTransaction:async()=>{
      throw new Error("PRACTICE_OMS_PREFLIGHT_WRITE_FORBIDDEN");
    }});
    const result=kernel.preflightPracticeExecutionOrders({orders:proposed,practicePortfolio:portfolio});
    omsRequire(result?.ok===true,"INSUFFICIENT_PRACTICE_CASH");
    return;
  }
  if(command.type==="QUEUE"){
    omsRequire(!orders.some(isPrepared),"PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
    const active=orders.filter(o=>isActiveOrder(o.status));
    // The investor's existing confirmed handoff queues the whole review.
    omsRequire(active.every(o=>review.has(o.status)||o.status==="QUEUED"),
      "PRACTICE_OMS_RESUME_REQUIRED");
    omsRequire(active.every(o=>selected.has(o.id)),"PRACTICE_OMS_COMPLETE_REVIEW_REQUIRED");
    const kernel=createPracticeOmsAccountingKernel({owner,withPracticePortfolioTransaction:async()=>{
      throw new Error("PRACTICE_OMS_PREFLIGHT_WRITE_FORBIDDEN");
    }});
    // Equivalent aggregate check to Orders Review, now using the locked ledger.
    const result=kernel.preflightPracticeExecutionOrders({orders:active,practicePortfolio:portfolio});
    omsRequire(result?.ok===true,"INSUFFICIENT_PRACTICE_CASH");
    return;
  }
  // Routing is non-economic. Do not settle a subset while the same confirmed
  // execution still has queued or fillable orders omitted from the batch.
  omsRequire(!orders.some(o=>o.status==="QUEUED"&&o.practiceHandoffConfirmed===true),"PRACTICE_OMS_ROUTING_REQUIRED");
  const pending=orders.filter(o=>fillable.has(o.status));
  omsRequire(pending.every(o=>selected.has(o.id)),"PRACTICE_OMS_COMPLETE_FILL_BATCH_REQUIRED");
  for(const order of pending) {
    if(order.side==="BUY" && !portfolio.practiceSettlements?.[order.id]?.applied)
      omsRequire(isCurrentPracticeSecurity(order.symbol),"PRACTICE_SECURITY_NOT_CURRENTLY_AVAILABLE");
  }
  // The existing P3 calculator now performs its canonical aggregate preflight,
  // settlement and durable idempotency verification in this same transaction.
}
