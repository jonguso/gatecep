// Trusted local-UAT candidate. Commands identify persisted GDB orders; the
// browser cannot supply fills, counters, cash, holdings or history.
import {isDeepStrictEqual} from "node:util";
import {createPracticeOmsAccountingKernel} from "./practiceOmsAccountingKernel.candidate.js";
import {normalizeExecution,normalizeOrder,isClosedOrder,ORDER_STATUS} from "./practiceOmsLifecycle.candidate.js";
import {validatePracticeSnapshot,practiceSnapshotDigest} from "./practiceAccountState.repository.candidate.js";
import {validatePracticeOmsRaw,practiceOmsDigest,validOmsId,omsRequire} from "./practiceOmsState.repository.candidate.js";
const P="practicePortfolio",T="practiceSimulatedTrades",H="practiceExecutionHistory";
const eligible=new Set([ORDER_STATUS.ROUTED,ORDER_STATUS.BROKER_RECEIVED,ORDER_STATUS.PARTIAL_FILL]);
const same=isDeepStrictEqual;
const list=(raw)=>{if(raw===null)return [];const a=JSON.parse(raw);omsRequire(Array.isArray(a),"PRACTICE_OMS_HISTORY_INVALID");return a;};

export function validateOmsSettlementCommand(input){
  omsRequire(input&&typeof input==="object"&&!Array.isArray(input),"PRACTICE_OMS_COMMAND_INVALID");
  const type=input.type;
  omsRequire(["FILL","ARCHIVE","RELEASE"].includes(type)&&validOmsId(input.executionId),"PRACTICE_OMS_COMMAND_INVALID");
  const keys=type==="FILL"?["type","executionId","orderIds"]:["type","executionId"];
  omsRequire(Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k)),"PRACTICE_OMS_COMMAND_INVALID");
  if(type==="FILL")omsRequire(Array.isArray(input.orderIds)&&input.orderIds.length>0&&input.orderIds.length<=500&&
    input.orderIds.every(validOmsId)&&new Set(input.orderIds).size===input.orderIds.length,"PRACTICE_OMS_ORDER_IDS_INVALID");
  return type==="FILL"?{type,executionId:input.executionId,orderIds:[...input.orderIds]}:{type,executionId:input.executionId};
}

export async function calculatePracticeOmsSettlement(owner,{state,oms},input,{clock=()=>new Date()}={}){
  const command=validateOmsSettlementCommand(input);
  omsRequire(state?.ownerId===owner&&oms?.ownerId===owner&&state.productScope==="PRACTICE"&&oms.productScope==="PRACTICE",
    "PRACTICE_OMS_OWNER_MISMATCH");
  const original=validatePracticeSnapshot(owner,state.snapshot);
  omsRequire(practiceSnapshotDigest(owner,original)===state.sha256&&practiceOmsDigest(owner,oms.executionRaw)===oms.sha256,
    "PRACTICE_OMS_DIGEST_MISMATCH");
  const execution=validatePracticeOmsRaw(owner,oms.executionRaw);
  omsRequire(execution?.id===command.executionId&&execution.orders.length>0,"PRACTICE_OMS_EXECUTION_REQUIRED");
  const working={...original};
  const now=clock();
  omsRequire(now instanceof Date&&Number.isFinite(now.getTime()),"PRACTICE_OMS_CLOCK_INVALID");
  const stamp=now.toISOString();
  const kernel=createPracticeOmsAccountingKernel({owner,clock:()=>new Date(stamp),withPracticePortfolioTransaction:async(requested,work)=>{
    omsRequire(requested===owner,"PRACTICE_OMS_OWNER_MISMATCH");
    let active=true,saved=false;
    const storage={
      async getItem(key){omsRequire(active&&key===T,"PRACTICE_OMS_STORAGE_FORBIDDEN");return working[T];},
      async setItem(key,value){omsRequire(active&&key===T&&typeof value==="string","PRACTICE_OMS_STORAGE_FORBIDDEN");working[T]=value;}
    };
    try{return await work({portfolio:JSON.parse(working[P]),storage,async savePortfolio(value){
      omsRequire(active&&!saved,"PRACTICE_OMS_STORAGE_FORBIDDEN");saved=true;working[P]=JSON.stringify(value);
    }});}finally{active=false;}
  }});
  function verifySettlement(order,{allowMissingHistory=false}={}){
    const portfolio=JSON.parse(working[P]);
    const marker=portfolio.practiceSettlements?.[order.id];
    if(!marker)return null;
    const trade=marker.simulatedTrade,accounting=marker.practiceAccounting;
    omsRequire(marker.applied===true&&marker.executionOrderId===order.id&&
      trade?.executionOrderId===order.id&&trade.isPractice===true&&trade.isReal===false&&trade.executionMode==="PRACTICE"&&
      trade.symbol===order.symbol&&trade.side===order.side&&trade.quantity===order.quantity&&trade.price===order.price&&
      accounting?.applied===true&&same(trade.practiceAccounting,accounting),
      "PRACTICE_OMS_SETTLEMENT_EVIDENCE_CONFLICT");
    const present=list(working[T]).filter(t=>t?.executionOrderId===order.id);
    omsRequire(present.length<=1&&(present.length===1?same(present[0],trade):allowMissingHistory),
      "PRACTICE_OMS_SETTLEMENT_EVIDENCE_CONFLICT");
    return marker;
  }
  let raw=oms.executionRaw;
  if(command.type==="FILL"){
    const byId=new Map(execution.orders.map(o=>[o.id,o]));
    const selected=command.orderIds.map(id=>byId.get(id));
    omsRequire(selected.every(o=>o&&(eligible.has(o.status)||o.status==="FILLED")&&o.quantity>0&&o.price>0),
      "PRACTICE_ORDER_NOT_READY_FOR_FILL");
    // Preserve persisted OMS sequence, not arbitrary browser ordering.
    const chosen=new Set(command.orderIds);
    const ordered=execution.orders.filter(o=>chosen.has(o.id));
    for(const order of ordered){
      const proof=verifySettlement(order,{allowMissingHistory:eligible.has(order.status)});
      if(order.status==="FILLED")omsRequire(proof&&same(order.practiceAccounting,proof.practiceAccounting),"PRACTICE_OMS_SETTLEMENT_EVIDENCE_CONFLICT");
      else if(order.practiceAccounting?.applied===true)omsRequire(proof,"PRACTICE_CANONICAL_SETTLEMENT_EVIDENCE_REQUIRED");
    }
    // The existing aggregate affordability rule runs before any selected fill.
    kernel.preflightPracticeExecutionOrders({orders:ordered.filter(o=>o.status!=="FILLED"),practicePortfolio:JSON.parse(working[P])});
    let changed=false;
    for(const order of ordered){
      if(order.status==="FILLED")continue;
      const trade={
        id:"TRD-"+order.id,executionMode:"PRACTICE",isPractice:true,
        source:"GATECEP_BROKER_PRACTICE",symbol:order.symbol,name:order.name||order.symbol,
        sector:order.sector||"Other",side:order.side,quantity:order.quantity,filledQuantity:order.quantity,
        remainingQuantity:0,price:order.price,brokerId:"GDB",brokerName:"GateCEP Demo Broker",
        brokerOrderId:order.brokerOrderId||null,filledAt:stamp
      };
      omsRequire(!list(working[T]).some(t=>t?.id===trade.id&&t?.executionOrderId!==order.id),
        "PRACTICE_OMS_TRADE_ID_CONFLICT");
      const result=await kernel.settlePracticeExecutionOrder({order,trade});
      const verified=verifySettlement(order);
      omsRequire(verified&&same(result.accounting,verified.practiceAccounting),"PRACTICE_OMS_SETTLEMENT_EVIDENCE_CONFLICT");
      // Preserve previously settled timestamps on interrupted legacy recovery.
      Object.assign(order,normalizeOrder({...order,status:"FILLED",executionMode:"PRACTICE",isPractice:true,
        message:result.alreadyApplied?"Practice settlement recovered and OMS fill completed":"Filled by GateCEP Broker in Practice",
        trade:verified.simulatedTrade,practiceAccounting:verified.practiceAccounting,
        filledAt:verified.simulatedTrade.filledAt||stamp,updatedAt:stamp}));
      changed=true;
    }
    if(changed)raw=JSON.stringify(normalizeExecution({...execution,updatedAt:stamp}));
  }else{
    omsRequire(execution.orders.every(o=>isClosedOrder(o.status)),"ACTIVE_EXECUTION_RELEASE_FORBIDDEN");
    // New or legacy history is observational; never overwrite prior records.
    for(const order of execution.orders.filter(o=>o.status==="FILLED")){
      const marker=verifySettlement(order);
      omsRequire(marker&&same(order.practiceAccounting,marker.practiceAccounting),"PRACTICE_OMS_SETTLEMENT_EVIDENCE_CONFLICT");
    }
    const history=list(working[H]),matches=history.filter(x=>String(x?.executionId||x?.id)===execution.id);
    omsRequire(matches.length<=1,"PRACTICE_OMS_ARCHIVE_CONFLICT");
    if(matches.length){
      omsRequire(same(matches[0].execution,execution),"PRACTICE_OMS_ARCHIVE_CONFLICT");
    }else{
      const record={executionId:execution.id,archivedAt:stamp,executionMode:"PRACTICE",
        source:execution.source||null,basketId:execution.basketId||null,createdAt:execution.createdAt||null,
        completedAt:execution.updatedAt||null,totalOrders:execution.orders.length,
        filledOrders:execution.orders.filter(o=>o.status==="FILLED").length,execution};
      working[H]=JSON.stringify([record,...history]);
    }
    if(command.type==="RELEASE")raw="";
  }
  const snapshot=validatePracticeSnapshot(owner,working);
  for(const k of Object.keys(original))if(![P,T,H].includes(k))omsRequire(snapshot[k]===original[k],"PRACTICE_OMS_STORAGE_FORBIDDEN");
  validatePracticeOmsRaw(owner,raw);
  return Object.freeze({snapshot,executionRaw:raw});
}
