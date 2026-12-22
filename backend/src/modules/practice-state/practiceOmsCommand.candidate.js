// Prepared Practice-only lifecycle dispatcher. Never accepts replacement ledgers,
// broker execution evidence or arbitrary status patches. Economic settlement is P3.
import {createHash} from "node:crypto";
import {normalizeExecution,normalizeOrder,isActiveOrder,isClosedOrder} from "./practiceOmsLifecycle.candidate.js";
import {validatePracticeSnapshot,practiceSnapshotDigest} from "./practiceAccountState.repository.candidate.js";
import {validatePracticeOmsRaw,practiceOmsDigest,validOmsId,omsRequire} from "./practiceOmsState.repository.candidate.js";
import {validateOmsSettlementCommand,calculatePracticeOmsSettlement} from "./practiceOmsSettlementCommand.candidate.js";

const review=new Set(["DRAFT","REVIEW","PENDING"]);
const economic=new Set(["FILL","ARCHIVE","RELEASE"]);
const batch=new Set(["PREPARE","CONFIRM_PREPARED","QUEUE","ROUTE","CANCEL","DELETE"]);
const isPrepared=o=>o.status==="QUEUED"&&o.practiceHandoffConfirmed!==true;
const inFlight=o=>(o.status==="QUEUED"&&o.practiceHandoffConfirmed===true)||
  ["ROUTED","BROKER_SELECTED","BROKER_RECEIVED","PARTIAL_FILL"].includes(o.status);
const P="practicePortfolio",T="practiceSimulatedTrades",H="practiceExecutionHistory";
const validSymbol=x=>typeof x==="string"&&/^[A-Z0-9][A-Z0-9.\-]{0,31}$/.test(x);
const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const requireCommand=ok=>omsRequire(ok,"PRACTICE_OMS_COMMAND_INVALID");
function fields(obj,required,optional=[]){
  requireCommand(record(obj)&&required.every(k=>Object.hasOwn(obj,k))&&
    Object.keys(obj).every(k=>required.includes(k)||optional.includes(k)));
}
function str(value,max=500){return typeof value==="string"&&value.length>0&&value.length<=max;}
function qty(value){return Number.isSafeInteger(value)&&value>=0;}
function money(value){return typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=Number.MAX_SAFE_INTEGER;}
function intent(quantity,price,amount){
  requireCommand(qty(quantity)&&money(price)&&money(amount)&&money(quantity*price));
  return {quantity,price,amount,gross:quantity*price};
}
function ids(value){
  requireCommand(Array.isArray(value)&&value.length>0&&value.length<=500&&value.every(validOmsId)&&new Set(value).size===value.length);
  return [...value];
}
function stable(value){
  if(Array.isArray(value))return value.map(stable);
  if(record(value))return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
  return value;
}
function metadata(value,depth=0){
  requireCommand(depth<=32);
  if(value===null||typeof value==="string"||typeof value==="boolean")return value;
  if(typeof value==="number"){requireCommand(Number.isFinite(value));return value;}
  requireCommand(Array.isArray(value)||record(value));
  if(Array.isArray(value))return value.map(v=>metadata(v,depth+1));
  const result={};
  for(const [k,v] of Object.entries(value)){
    requireCommand(!["__proto__","constructor","prototype"].includes(k));
    result[k]=metadata(v,depth+1);
  }
  return result;
}
function proposedItem(item,index){
  fields(item,["symbol","side","price"],["id","name","sector","quantity","amount","reason","decisionSupport","executionMode","brokerId"]);
  requireCommand(validSymbol(item.symbol)&&["BUY","SELL"].includes(item.side)&&money(item.price));
  requireCommand(item.executionMode===undefined||item.executionMode==="PRACTICE");
  requireCommand(item.brokerId===undefined||item.brokerId==="GDB");
  const id=item.id===undefined?"BI-"+index:item.id;
  requireCommand(validOmsId(id));
  const price=item.price,amount=item.amount??((item.quantity??0)*price);
  const quantity=item.quantity??(price>0?Math.floor(amount/price):0);
  const numbers=intent(quantity,price,amount);
  requireCommand(quantity>0||price===0||amount<price);
  for(const k of ["name","sector","reason"])if(item[k]!==undefined)requireCommand(str(item[k]));
  const decisionSupport=item.decisionSupport==null?null:metadata(item.decisionSupport);
  return {id,symbol:item.symbol,side:item.side,...numbers,name:item.name??item.symbol,
    sector:item.sector??"NSE",reason:item.reason??"Coach G recommendation",decisionSupport};
}
export function validateOmsCommand(input){
  requireCommand(record(input));
  if(economic.has(input.type))return validateOmsSettlementCommand(input);
  if(input.type==="CREATE"){
    fields(input,["type","requestId","forceNew","basket"]);
    requireCommand(validOmsId(input.requestId)&&input.requestId.length<=100&&typeof input.forceNew==="boolean");
    const b=input.basket;
    fields(b,["id","executionMode","brokerId","items"],["source"]);
    requireCommand(validOmsId(b.id)&&b.executionMode==="PRACTICE"&&b.brokerId==="GDB"&&
      Array.isArray(b.items)&&b.items.length>0&&b.items.length<=500&&(b.source===undefined||str(b.source,100)));
    const items=b.items.map(proposedItem);
    requireCommand(new Set(items.map(x=>x.id)).size===items.length);
    const result={type:"CREATE",requestId:input.requestId,forceNew:input.forceNew,
      basket:{id:b.id,executionMode:"PRACTICE",brokerId:"GDB",source:b.source??"COACH_G",
        items:items.map(({gross,...item})=>item)}};
    requireCommand(Buffer.byteLength(JSON.stringify(result),"utf8")<=1500000);
    return result;
  }
  if(batch.has(input.type)){
    fields(input,["type","executionId","orderIds"]);
    requireCommand(validOmsId(input.executionId));
    return {type:input.type,executionId:input.executionId,orderIds:ids(input.orderIds)};
  }
  requireCommand(["EDIT","REPLACE_SECURITY"].includes(input.type));
  const field=input.type==="EDIT"?"patch":"security";
  fields(input,["type","executionId","orderId",field]);
  requireCommand(validOmsId(input.executionId)&&validOmsId(input.orderId));
  if(field==="patch"){
    fields(input.patch,[],["quantity","price","amount","side"]);
    requireCommand(Object.keys(input.patch).length>0);
    for(const [k,v] of Object.entries(input.patch))
      requireCommand(k==="side"?["BUY","SELL"].includes(v):k==="quantity"?qty(v):money(v));
    return {type:input.type,executionId:input.executionId,orderId:input.orderId,patch:{...input.patch}};
  }
  fields(input.security,["symbol","price"],["name","sector"]);
  requireCommand(validSymbol(input.security.symbol)&&money(input.security.price)&&input.security.price>0);
  for(const k of ["name","sector"])if(input.security[k]!==undefined)requireCommand(str(input.security[k]));
  return {type:input.type,executionId:input.executionId,orderId:input.orderId,security:{...input.security}};
}

export async function calculatePracticeOmsCommand(owner,bundle,input,{clock=()=>new Date(),isCurrentSecurity}={}){
  const command=validateOmsCommand(input);
  if(economic.has(command.type))return calculatePracticeOmsSettlement(owner,bundle,command,{clock});
  const {state,oms}=bundle;
  omsRequire(state?.ownerId===owner&&oms?.ownerId===owner&&state.productScope==="PRACTICE"&&oms.productScope==="PRACTICE","PRACTICE_OMS_OWNER_MISMATCH");
  let snapshot=validatePracticeSnapshot(owner,state.snapshot);
  omsRequire(practiceSnapshotDigest(owner,snapshot)===state.sha256&&practiceOmsDigest(owner,oms.executionRaw)===oms.sha256,
    "PRACTICE_OMS_DIGEST_MISMATCH");
  const current=validatePracticeOmsRaw(owner,oms.executionRaw);
  const portfolio=JSON.parse(snapshot[P]);
  const history=JSON.parse(snapshot[H]??"[]"),trades=JSON.parse(snapshot[T]??"[]");
  omsRequire(Array.isArray(history)&&Array.isArray(trades),"PRACTICE_OMS_HISTORY_INVALID");
  const now=clock();
  omsRequire(now instanceof Date&&Number.isFinite(now.getTime()),"PRACTICE_OMS_CLOCK_INVALID");
  const stamp=now.toISOString();
  const untouched=()=>Object.freeze({snapshot,executionRaw:oms.executionRaw});
  function checked(execution){
    const raw=JSON.stringify(normalizeExecution({...execution,updatedAt:stamp}));
    validatePracticeOmsRaw(owner,raw);
    return Object.freeze({snapshot,executionRaw:raw});
  }
  const economicEvidence=id=>Object.hasOwn(portfolio.practiceSettlements??{},id)||
    trades.some(t=>t?.executionOrderId===id||t?.id==="TRD-"+id);
  const activeEvidence=o=>economicEvidence(o.id)||o.practiceAccounting!=null||o.trade!=null||
    o.brokerOrderId!=null||o.brokerReceivedAt!=null||o.submittedAt!=null||o.adapterResponse!=null||
    Number(o.filledQuantity||0)!==0;
  function unsubmitted(o){omsRequire(!activeEvidence(o),"PRACTICE_OMS_ORDER_EVIDENCE_CONFLICT");}
  async function currentSymbol(symbol){
    omsRequire(typeof isCurrentSecurity==="function"&&await isCurrentSecurity(symbol)===true,"PRACTICE_SECURITY_NOT_CURRENTLY_AVAILABLE");
  }
  async function eligible(o){
    if(o.side==="BUY")await currentSymbol(o.symbol);
    else {
      const owned=portfolio.holdings.some(h=>h.symbol===o.symbol&&Number(h.quantity)>0);
      omsRequire(owned,"PRACTICE_SELL_HOLDING_REQUIRED");
    }
  }
  if(command.type==="CREATE"){
    const b=command.basket,id="EXEC-"+command.requestId;
    const fingerprint=createHash("sha256").update(JSON.stringify(stable(command))).digest("hex");
    if(current?.id===id){
      omsRequire(current.creationFingerprint===fingerprint,"PRACTICE_OMS_CREATE_ID_CONFLICT");
      return untouched();
    }
    omsRequire(!history.some(h=>(h?.executionId||h?.id)===id),"PRACTICE_OMS_CREATE_ALREADY_ARCHIVED");
    if(current?.orders.some(o=>isActiveOrder(o.status))){
      omsRequire(!command.forceNew,"ACTIVE_EXECUTION_REPLACEMENT_FORBIDDEN");
      return untouched();
    }
    const orders=[];
    for(const [index,item] of b.items.entries()){
      const orderId="EO-"+command.requestId+"-"+index;
      omsRequire(!economicEvidence(orderId)&&!history.some(h=>h?.execution?.orders?.some(o=>o.id===orderId)),
        "PRACTICE_OMS_CREATE_ID_CONFLICT");
      const {id:basketItemId,...values}=item;
      await eligible(values);
      orders.push(normalizeOrder({...values,id:orderId,basketItemId,executionMode:"PRACTICE",
        brokerId:"GDB",brokerName:"GateCEP Demo Broker",brokerAccountId:null,
        status:"REVIEW",message:"Pending review before queue",createdAt:stamp,updatedAt:stamp}));
    }
    // Validate new intent before proposing an archive of closed prior work.
    const next={id,basketId:b.id,source:b.source,creationFingerprint:fingerprint,
      executionMode:"PRACTICE",brokerId:"GDB",brokerName:"GateCEP Demo Broker",brokerAccountId:null,
      status:"REVIEW",createdAt:stamp,updatedAt:stamp,orders};
    checked(next);
    if(current?.orders.length){
      omsRequire(current.orders.every(o=>isClosedOrder(o.status)),"ACTIVE_EXECUTION_REPLACEMENT_FORBIDDEN");
      const released=await calculatePracticeOmsSettlement(owner,bundle,{type:"RELEASE",executionId:current.id},{clock:()=>new Date(stamp)});
      snapshot=released.snapshot;
    }
    return checked(next);
  }
  omsRequire(current?.id===command.executionId&&current.orders.length>0,"PRACTICE_OMS_EXECUTION_REQUIRED");
  const selected=command.orderIds??[command.orderId];
  const requested=new Set(selected),orders=current.orders.filter(o=>requested.has(o.id));
  omsRequire(orders.length===selected.length,"PRACTICE_OMS_ORDER_NOT_FOUND");
  // QUEUED is a presentation-compatible prepared state; authorization is a
  // separate, durable server-owned marker. No preparation grants routing.
  const prepared=current.orders.filter(isPrepared);
  if(command.type==="PREPARE"){
    omsRequire(orders.length===1&&!current.orders.some(inFlight),"PRACTICE_OMS_RESUME_REQUIRED");
  }
  if(command.type==="CONFIRM_PREPARED"){
    omsRequire(!current.orders.some(inFlight),"PRACTICE_OMS_RESUME_REQUIRED");
    omsRequire(prepared.length>0&&prepared.length===orders.length&&orders.every(isPrepared),
      "PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
  }
  if(command.type==="QUEUE")omsRequire(!prepared.length,"PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
  let changed=false;
  const remove=new Set();
  for(const order of orders){
    const type=command.type;
    if(type==="PREPARE"&&isPrepared(order)){
      unsubmitted(order);continue;
    }
    if(type==="QUEUE"&&order.status==="QUEUED"){
      omsRequire(order.practiceHandoffConfirmed===true,"PRACTICE_OMS_HANDOFF_CONFIRMATION_REQUIRED");
      unsubmitted(order);continue;
    }
    if(type==="ROUTE"&&order.status==="BROKER_RECEIVED"){
      omsRequire(order.brokerOrderId==="PRACTICE-"+order.id&&order.brokerStatus==="PRACTICE_RECEIVED"&&
        order.adapterResponse?.isPractice===true&&order.adapterResponse?.brokerId==="GDB"&&
        !economicEvidence(order.id),"PRACTICE_ROUTING_EVIDENCE_ALREADY_EXISTS");
      continue;
    }
    if(type==="CANCEL"&&order.status==="CANCELLED"){unsubmitted(order);continue;}
    if(type==="ROUTE"){
      omsRequire(order.status==="QUEUED","PRACTICE_ORDER_NOT_READY_FOR_ROUTING");
      omsRequire(order.practiceHandoffConfirmed===true,"PRACTICE_OMS_HANDOFF_CONFIRMATION_REQUIRED");
    }
    else if(type==="CONFIRM_PREPARED")omsRequire(isPrepared(order),"PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
    else if(type==="CANCEL")omsRequire(review.has(order.status)||order.status==="QUEUED","PRACTICE_OMS_ORDER_STATUS_FORBIDDEN");
    else omsRequire(review.has(order.status),"PRACTICE_OMS_ORDER_STATUS_FORBIDDEN");
    unsubmitted(order);
    let next={...order};
    if(type==="EDIT"){
      const p=command.patch,price=p.price??order.price,side=p.side??order.side;
      const quantity=p.quantity??(p.amount!==undefined&&price>0?Math.floor(p.amount/price):order.quantity);
      const amount=p.amount??quantity*price;
      next={...next,...intent(quantity,price,amount),side};
      requireCommand(quantity>0||price===0||amount<price);
      await eligible(next);
    }else if(type==="REPLACE_SECURITY"){
      const s=command.security;
      await currentSymbol(s.symbol);
      next={...next,...intent(order.quantity,s.price,order.quantity*s.price),symbol:s.symbol,
        name:s.name??s.symbol,sector:s.sector??"NSE",message:"Practice security changed to "+s.symbol+" during investor review"};
      await eligible(next);
    }else if(["PREPARE","CONFIRM_PREPARED","QUEUE","ROUTE"].includes(type)){
      omsRequire(qty(order.quantity)&&order.quantity>0&&money(order.price)&&order.price>0&&money(order.quantity*order.price),"PRACTICE_OMS_ORDER_INTENT_INVALID");
      await eligible(order);
      if(type==="PREPARE")next={...next,status:"QUEUED",practiceHandoffConfirmed:false,preparedAt:stamp,
        message:"Prepared — awaiting investor handoff confirmation"};
      else if(type==="CONFIRM_PREPARED"||type==="QUEUE")next={...next,status:"QUEUED",
        practiceHandoffConfirmed:true,queuedAt:stamp,message:"Confirmed for automatic Practice routing"};
      else next={...next,status:"BROKER_RECEIVED",brokerStatus:"PRACTICE_RECEIVED",brokerOrderId:"PRACTICE-"+order.id,
        brokerName:"GateCEP Demo Broker",isPractice:true,submittedAt:stamp,brokerReceivedAt:stamp,
        message:"GateCEP Demo Broker received the Practice order.",
        adapterResponse:{ok:true,isPractice:true,brokerId:"GDB",brokerName:"GateCEP Demo Broker",
          status:"PRACTICE_RECEIVED",submittedAt:stamp,receivedAt:stamp}};
    }else if(type==="CANCEL")next={...next,status:"CANCELLED",cancelledAt:stamp,message:"Cancelled before routing"};
    else if(type==="DELETE")remove.add(order.id);
    Object.assign(order,normalizeOrder({...next,updatedAt:stamp}));
    changed=true;
  }
  if(!changed)return untouched();
  const remaining=current.orders.filter(o=>!remove.has(o.id));
  if(!remaining.length){
    // A final deletion is a non-economic cancellation for archive purposes.
    // Keep a closed tombstone so a lost CREATE reply cannot resurrect it.
    const closed=normalizeExecution({...current,orders:current.orders.map(o=>
      normalizeOrder({...o,status:"CANCELLED",deletedDuringReview:true,cancelledAt:stamp,
        message:"Deleted during review",updatedAt:stamp})),updatedAt:stamp});
    const raw=JSON.stringify(closed);
    return calculatePracticeOmsSettlement(owner,{state,oms:{...oms,executionRaw:raw,
      sha256:practiceOmsDigest(owner,raw)}},{type:"RELEASE",executionId:current.id},{clock:()=>new Date(stamp)});
  }
  return checked({...current,orders:remaining});
}
