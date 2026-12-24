import {deployedPracticeRequested} from "../../config/deployedInvestorWebPolicy.js";
// Local UAT server-backed Practice OMS facade. Existing screens retain their
// normalized execution shape. All settlement happens in one server command.
const review=new Set(["DRAFT","REVIEW","PENDING"]);
const closed=new Set(["FILLED","CANCELLED","REJECTED","EXPIRED"]);
const fillable=new Set(["ROUTED","BROKER_RECEIVED","PARTIAL_FILL"]);
const act=new Set([...review,"QUEUED","ROUTED","BROKER_SELECTED","BROKER_RECEIVED","PARTIAL_FILL"]);
const prepared=o=>o.status==="QUEUED"&&o.practiceHandoffConfirmed!==true;
const confirmedQueued=o=>o.status==="QUEUED"&&o.practiceHandoffConfirmed===true;
const inFlight=o=>confirmedQueued(o)||fillable.has(o.status)||o.status==="BROKER_SELECTED";
function fail(code){const e=new Error(code);e.code=code;throw e;}
function need(ok,code){if(!ok)fail(code);}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const expected=b=>({expectedRevision:b.state.stateRevision,expectedSha256:b.state.sha256,
  expectedOmsRevision:b.oms.omsRevision,expectedOmsSha256:b.oms.sha256});
export function persistentPracticeOmsEnabled(){
  return deployedPracticeRequested()||(process.env.EXPO_PUBLIC_PRACTICE_LOCAL_OMS_ENABLED==="true"&&
    ["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin));
}
export function holdLegacyPracticeOmsWriter(){
  if(persistentPracticeOmsEnabled())fail("PRACTICE_OMS_LEGACY_WRITER_HELD");
}
function orderIntent(e){
  return {id:e?.id,orders:e?.orders?.map(o=>({id:o.id,status:o.status,symbol:o.symbol,side:o.side,
    quantity:o.quantity,price:o.price,amount:o.amount,practiceHandoffConfirmed:o.practiceHandoffConfirmed}))};
}
function ensurePractice(e){
  need(e?.id&&e.executionMode==="PRACTICE"&&e.brokerId==="GDB"&&Array.isArray(e.orders)&&
    e.orders.length&&e.orders.every(o=>o.executionMode==="PRACTICE"&&o.brokerId==="GDB"&&
      (act.has(o.status)||closed.has(o.status))),"PRACTICE_OMS_EXECUTION_REQUIRED");
  return e;
}
function createIntent(basket,forceNew){
  const practice=x=>x&&x.advisoryOnly!==true&&x.scenarioFundingOnly!==true&&x.isPractice!==false&&
    x.practicePortfolioMutationAllowed!==false&&x.brokerExecutionConfirmed!==true&&
    (x.executionMode==null||x.executionMode==="PRACTICE")&&(x.brokerId==null||x.brokerId==="GDB");
  need(practice(basket)&&basket.executionMode==="PRACTICE"&&basket.brokerId==="GDB"&&
    typeof basket.id==="string"&&basket.id.length<=100&&Array.isArray(basket.items)&&basket.items.length&&
    basket.items.every(practice),"PRACTICE_BASKET_REQUIRED");
  const items=basket.items.map((o,index)=>{
    const price=Number(o.price||o.limitPrice||0),amount=Number(o.amount||0);
    const quantity=Number(o.quantity||0)>0?Number(o.quantity):price>0&&amount>0?Math.floor(amount/price):0;
    return {id:o.id||"BI-"+index,symbol:String(o.symbol||"").toUpperCase(),side:o.side||"BUY",
      price,quantity,amount:amount||quantity*price,name:o.name||o.symbol,sector:o.sector||"NSE",
      reason:o.reason||"Coach G recommendation",decisionSupport:o.decisionSupport??null};
  });
  // Basket ID is stable for the exact reviewed intent, including a lost CREATE
  // response. Backend creation fingerprint rejects reuse for different intent.
  return {type:"CREATE",requestId:basket.id,forceNew:Boolean(forceNew),basket:{id:basket.id,
    executionMode:"PRACTICE",brokerId:"GDB",source:basket.source||"COACH_G",items}};
}
export function createPersistentPracticeOmsStore({identity,read,command,loadBasket,normalize}){
  // The caller must pass back the exact displayed review object. A copy may
  // retain the immutable proof, but cannot change its approved order intent.
  function view(b){
    if(!b.execution?.orders?.length)return null;
    const e=normalize(ensurePractice(b.execution));
    return {...e,practiceOmsApproval:Object.freeze({omsRevision:b.oms.omsRevision,sha256:b.oms.sha256})};
  }
  async function context(){
    const first=await identity(),owner=first.owner;
    const b=await read(owner);
    const current=await identity();
    need(current.owner===owner&&current.token===first.token,"PRACTICE_OMS_SESSION_CHANGED");
    return {first,owner,b};
  }
  async function send(c,b,cmd){
    const current=await identity();
    need(current.owner===c.owner&&current.token===c.first.token,"PRACTICE_OMS_SESSION_CHANGED");
    const next=await command(c.owner,expected(b),cmd);
    const after=await identity();
    need(after.owner===c.owner&&after.token===c.first.token,"PRACTICE_OMS_SESSION_CHANGED");
    return next;
  }
  async function change(type,orderId,arg){
    const c=await context(),e=c.b.execution;if(!e)return null;
    ensurePractice(e);
    need(e.orders.some(o=>o.id===orderId),"EXECUTION_ORDER_NOT_FOUND");
    const base={type,executionId:e.id};
    const cmd=type==="EDIT"?{...base,orderId,patch:arg}:
      type==="REPLACE_SECURITY"?{...base,orderId,security:arg}:{...base,orderIds:[orderId]};
    return view(await send(c,c.b,cmd));
  }
  async function load(){return view((await context()).b);}
  async function create({forceNew=false}={}){
    const c=await context(),e=c.b.execution;
    if(e?.orders?.some(o=>act.has(o.status))){
      need(!forceNew,"ACTIVE_EXECUTION_REPLACEMENT_FORBIDDEN");return view(c.b);
    }
    const basket=await loadBasket();
    if(!basket?.items?.length)return null;
    const cmd=createIntent(basket,forceNew);
    return view(await send(c,c.b,cmd));
  }
  function verifyApproval(c,approved){
    const e=ensurePractice(c.b.execution),current=view(c.b);
    need(approved?.practiceOmsApproval?.omsRevision===c.b.oms.omsRevision&&
      approved.practiceOmsApproval.sha256===c.b.oms.sha256&&
      same(orderIntent(approved),orderIntent(current)),"PRACTICE_OMS_REVIEW_CONFIRMATION_REQUIRED");
    return e;
  }
  async function prepare(orderId,approved){
    const c=await context(),e=verifyApproval(c,approved);
    need(!e.orders.some(inFlight),"PRACTICE_OMS_RESUME_REQUIRED");
    need(e.orders.some(o=>o.id===orderId&&(review.has(o.status)||prepared(o))),"PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
    return view(await send(c,c.b,{type:"PREPARE",executionId:e.id,orderIds:[orderId]}));
  }
  async function confirmPrepared(approved){
    const c=await context(),e=verifyApproval(c,approved);
    need(!e.orders.some(inFlight),"PRACTICE_OMS_RESUME_REQUIRED");
    const selected=e.orders.filter(prepared);
    need(selected.length>0,"PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
    return view(await send(c,c.b,{type:"CONFIRM_PREPARED",executionId:e.id,orderIds:selected.map(o=>o.id)}));
  }
  // Preserve the explicitly confirmed whole-review API for existing callers.
  // The investor Orders Review screen uses confirmPrepared, not this method.
  async function queue(approved){
    const c=await context(),e=verifyApproval(c,approved);
    need(!e.orders.some(prepared),"PRACTICE_OMS_PREPARED_SELECTION_REQUIRED");
    const active=e.orders.filter(o=>act.has(o.status));
    need(active.length&&active.every(o=>review.has(o.status)||o.status==="QUEUED"),"PRACTICE_OMS_RESUME_REQUIRED");
    return view(await send(c,c.b,{type:"QUEUE",executionId:e.id,orderIds:active.map(o=>o.id)}));
  }
  async function edit(orderId,patch={}){
    // Accept only investor review fields. Derived estimates and UI messages
    // may be present but cannot be transmitted as financial or lifecycle authority.
    const allowed=new Set(["quantity","price","amount","side","gross","message","updatedAt"]);
    need(patch&&Object.keys(patch).every(k=>allowed.has(k)),"PRACTICE_OMS_REVIEW_EDIT_UNSUPPORTED");
    const intent=Object.fromEntries(Object.entries(patch).filter(([k])=>["quantity","price","amount","side"].includes(k)));
    need(Object.keys(intent).length,"PRACTICE_OMS_REVIEW_EDIT_UNSUPPORTED");
    return change("EDIT",orderId,intent);
  }
  async function replace(orderId,security={}){
    const symbol=String(security.symbol||"").trim().toUpperCase();
    const price=Number(security.price??security.lastPrice??security.currentPrice);
    return change("REPLACE_SECURITY",orderId,{symbol,price,name:String(security.name||security.companyName||symbol).trim(),
      sector:String(security.sector||security.industry||"NSE").trim()});
  }
  async function release(){
    const c=await context(),e=c.b.execution;
    if(!e?.orders?.length)return null;
    ensurePractice(e);await send(c,c.b,{type:"RELEASE",executionId:e.id});return view(c.b);
  }
  async function archive(observed){
    const c=await context(),e=ensurePractice(c.b.execution);
    need(observed?.id===e.id&&e.orders.every(o=>closed.has(o.status)),"PRACTICE_OMS_ARCHIVE_CONFLICT");
    return view(await send(c,c.b,{type:"ARCHIVE",executionId:e.id}));
  }
  async function run(expectedExecutionId){
    const c=await context();let b=c.b,e=ensurePractice(b.execution);
    need(expectedExecutionId==null||expectedExecutionId===e.id,"PRACTICE_OMS_EXECUTION_CHANGED");
    const executionId=e.id;
    let routedOrders=0,filledOrders=0;
    function current(){e=ensurePractice(b.execution);need(e.id===executionId,"PRACTICE_OMS_EXECUTION_CHANGED");return e;}
    const commandBatch=async(type,orders)=>{
      b=await send(c,b,{type,executionId,orderIds:orders.map(o=>o.id)});current();
    };
    need(!e.orders.some(o=>o.status==="BROKER_SELECTED"),"PRACTICE_OMS_UNSUPPORTED_RESUMABLE_STATUS");
    const queued=e.orders.filter(confirmedQueued);
    // An unconfirmed prepared order is NEVER resumable. REVIEW orders may
    // coexist with a confirmed subset and remain untouched after its fill.
    if(queued.length===0&&!e.orders.some(o=>fillable.has(o.status))&&e.orders.some(o=>act.has(o.status))){
      return {ok:true,state:"NO_RESUMABLE_ACTION",execution:view(b),routedOrders,filledOrders};
    }
    if(queued.length){await commandBatch("ROUTE",queued);routedOrders=queued.length;}
    const ready=current().orders.filter(o=>fillable.has(o.status));
    if(ready.length){
      // Exactly ONE server-side aggregate preflight plus atomic batch settlement.
      // No markExecutionOrderFilled loop, no browser-generated trade evidence.
      await commandBatch("FILL",ready);
      need(ready.every(o=>e.orders.some(x=>x.id===o.id&&x.status==="FILLED")),"PRACTICE_OMS_FILL_READBACK_INVALID");
      filledOrders=ready.length;
    }
    const remaining=e.orders.filter(o=>act.has(o.status));
    if(remaining.length===0){
      b=await send(c,b,{type:"ARCHIVE",executionId});current();
      return {ok:true,state:"COMPLETE",execution:view(b),routedOrders,filledOrders,remainingOrders:0};
    }
    return {ok:true,state:"RESUMABLE",execution:view(b),routedOrders,filledOrders,remainingOrders:remaining.length};
  }
  return Object.freeze({load,create,queue,prepare,confirmPrepared,edit,replace,release,archive,run,
    cancel:id=>change("CANCEL",id),delete:id=>change("DELETE",id),route:id=>change("ROUTE",id)});
}
