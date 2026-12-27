import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file) => readFileSync(new URL("../../../" + file, import.meta.url), "utf8");
const trade = read("mobile/app/trade.js");
const validator = read("mobile/src/utils/orderValidator.js");
const { validateOrder, validateOrderForReview } = await import(
  "data:text/javascript;base64," + Buffer.from(validator).toString("base64")
);

const input = {side:"BUY",symbol:"EQT",quantity:500,price:97.5,cash:2008.31,
  totalCost:49432.50,portfolio:[{symbol:"EQT",quantity:30}],brokerProfile:{broker:"GDB"}};

test("review validation defers only BUY funds; execution validation remains funded", () => {
  assert.equal(validateOrder(input).ok,false);
  assert.deepEqual(validateOrder(input).errors,["Insufficient cash for this order."]);
  assert.deepEqual(validateOrderForReview(input),{ok:true,errors:[]});
  assert.equal(validateOrderForReview({...input,cash:0}).ok,true);
  assert.equal(validateOrder({...input,cash:49432.50}).ok,true);
  for(const changes of [{brokerProfile:null},{symbol:""},{quantity:0},{price:0},
    {side:"SELL",quantity:31},{side:"SELL",portfolio:[]}]) {
    const order={...input,...changes};
    assert.equal(validateOrderForReview(order).ok,false,JSON.stringify(changes));
    assert.equal(validateOrder(order).ok,false,JSON.stringify(changes));
  }
});

const start=trade.indexOf("  async function confirmTrade() {");
const end=trade.indexOf("\n  function findCurrentPracticeExecutionOrder()",start);
assert(start>=0&&end>start,"PRACTICE_HANDLER_ANCHORS");
const handler=trade.slice(start,end);
const uiStart=trade.indexOf("  const practiceBuyReviewOnly =");
const uiEnd=trade.indexOf("\n  const hasSelectedSecurity =",uiStart);
assert(uiStart>=0&&uiEnd>uiStart,"PRACTICE_UI_POLICY_ANCHORS");
const uiPolicy=new Function("averageCostMode","side","persistentPracticeOmsEnabled",
  "findCurrentPracticeExecutionOrder","estimate",trade.slice(uiStart,uiEnd)+
  "\nreturn {practiceBuyReviewOnly,practiceBuyCashBlocked};");

test("buy ticket permits deficit for review only; legacy fill still blocks; REAL unaffected",()=>{
  for (const persistent of [true,false]) {
    assert.deepEqual(uiPolicy(false,"BUY",()=>persistent,()=>null,{remainingCash:-1}),
      {practiceBuyReviewOnly:true,practiceBuyCashBlocked:false});
  }
  assert.deepEqual(uiPolicy(false,"BUY",()=>true,()=>({id:"prior"}),{remainingCash:-1}),
    {practiceBuyReviewOnly:true,practiceBuyCashBlocked:false});
  assert.deepEqual(uiPolicy(false,"BUY",()=>false,()=>({id:"prior"}),{remainingCash:-1}),
    {practiceBuyReviewOnly:false,practiceBuyCashBlocked:true});
  assert.deepEqual(uiPolicy(true,"BUY",()=>true,()=>null,{remainingCash:-1}),
    {practiceBuyReviewOnly:false,practiceBuyCashBlocked:false});
  assert.match(trade,/{practiceBuyCashBlocked && \(/);
  assert.match(trade,/disabled=\{\s*!hasSelectedSecurity \|\|\s*practiceBuyCashBlocked \|\|\s*practiceSellBlocked\s*\}/);
  assert.match(trade,/"Continue to Orders Review"/);
  assert.match(trade,/Available funds are checked in Orders Review\./);
  assert.match(trade,/averageCostMode\s*\? "Projected Available Cash"/);
});

async function run(options={}) {
  const calls=[];
  const qty=options.qty??500, price=options.price??97.5, cash=options.cash??2008.31;
  const totalCost=options.totalCost??49432.50;
  const estimate={qty,price,totalCost,remainingCash:cash-totalCost,gross:qty*price};
  const selectedStock={symbol:"EQT",name:"Equity",sector:"Banking",...options.stock};
  const prior=options.executionOrder??null;
  const globals={
    requireSession:async(scope)=>{
      calls.push(["session",scope]);
      if(options.sessionDenied)throw Error("TRADING_SESSION_CHANGED");
      assert.equal(scope,"PRACTICE");
    },
    hasSelectedSecurity:options.hasSelectedSecurity??true,
    isRealExecution:()=>options.realExecution===true,
    activeExecution:options.activeExecution??null,
    estimate,side:options.side??"BUY",cash,selectedStock,
    portfolio:options.portfolio??[{symbol:"EQT",quantity:30}],
    money:n=>Number(n).toFixed(2),
    Alert:{alert:(title,message)=>calls.push(["alert",title,message])},
    router:{push:(route)=>calls.push(["route",route])},
    persistentPracticeOmsEnabled:()=>options.persistent!==false,
    findCurrentPracticeExecutionOrder:()=>prior,
    validateOrder,validateOrderForReview,
    getBrokerProfile:async()=>({broker:"GDB"}),
    isActiveOrder:status=>["REVIEW","ROUTED","BROKER_RECEIVED","PARTIAL_FILL","QUEUED"].includes(status),
    loadBasketExecution:async()=>options.existingExecution??{orders:[{status:"FILLED"}]},
    saveTradeBasket:async(items,source,mode)=>calls.push(["save",items,source,mode]),
    createBasketExecution:async(mode)=>{calls.push(["create",mode]);return {orders:[{status:"REVIEW"}]};},
    setActiveExecution:(value)=>calls.push(["executionState",value]),
    setConfirmedTrade:(value)=>calls.push(["confirmed",value]),
    buildTrade:({estimate})=>{calls.push(["buildFill",estimate]);return {side:"BUY",quantity:qty};},
    markBasketOrderFilled:async(...args)=>calls.push(["fill",...args]),
    reloadPracticeState:async()=>calls.push(["reload"]),
    applyTradeToPortfolio:()=>{throw Error("UNEXPECTED_LOCAL_PORTFOLIO_MUTATION");},
    persistTrade:()=>{throw Error("UNEXPECTED_PERSIST");}
  };
  await new Function(...Object.keys(globals),handler+"\nreturn confirmTrade();")(...Object.values(globals));
  return calls;
}
const find=(calls,kind)=>calls.filter(c=>c[0]===kind);
function noEconomicAction(calls) {
  assert.equal(find(calls,"fill").length,0);
  assert.equal(find(calls,"buildFill").length,0);
  assert.equal(find(calls,"reload").length,0);
  assert(find(calls,"confirmed").every(c=>c[1]===null));
}
function expectNoReview(calls) {
  assert.equal(find(calls,"route").length,0);
  assert.equal(find(calls,"save").length,0);
  assert.equal(find(calls,"create").length,0);
}
test("500-share underfunded BUY creates exact GDB review with no fill",async()=>{
  const calls=await run();
  noEconomicAction(calls);
  assert.deepEqual(find(calls,"route"),[["route","/orders-review"]]);
  const save=find(calls,"save");
  assert.equal(save.length,1);
  assert.equal(save[0][1][0].quantity,500);
  assert.equal(save[0][1][0].price,97.5);
  assert.equal(save[0][1][0].amount,49432.50);
  assert.equal(save[0][2],"PRACTICE_TRADE");
  assert.deepEqual(save[0][3],{executionMode:"PRACTICE",brokerId:"GDB"});
  assert.deepEqual(find(calls,"create"),[["create",{forceNew:true}]]);
  assert.equal(find(calls,"alert").length,0);
});
test("zero virtual cash and funded BUY both create review; legacy fresh draft also review",async()=>{
  for(const options of [{cash:0},{cash:50000},{cash:0,persistent:false}]) {
    const calls=await run(options);
    noEconomicAction(calls);
    assert.equal(find(calls,"route").length,1);
    assert.equal(find(calls,"save").length,1);
    assert.equal(find(calls,"alert").length,0);
  }
});
test("persistent in-flight order reopens review without duplicate create or fill",async()=>{
  const calls=await run({executionOrder:{id:"prior",status:"ROUTED"}});
  noEconomicAction(calls);
  assert.deepEqual(find(calls,"route"),[["route","/orders-review"]]);
  assert.equal(find(calls,"save").length,0);
  assert.equal(find(calls,"create").length,0);
});
test("legacy immediate fill rejects unfunded order and funded path still uses canonical fill",async()=>{
  const prior={id:"prior",status:"ROUTED"};
  const denied=await run({persistent:false,executionOrder:prior});
  noEconomicAction(denied);
  expectNoReview(denied);
  assert.equal(find(denied,"alert")[0][1],"Insufficient Cash");
  const funded=await run({persistent:false,executionOrder:prior,cash:50000});
  expectNoReview(funded);
  assert.equal(find(funded,"fill").length,1);
  assert.equal(find(funded,"alert")[0][1],"Trade Complete");
});
test("invalid intent, missing holding, oversell, stale session, REAL execution and unavailable BUY fail closed",async()=>{
  for(const options of [{qty:0},{qty:0.5},{qty:Infinity},{qty:Number.MAX_SAFE_INTEGER+1},
    {price:0},{price:Infinity},{totalCost:Infinity},{side:"SELL",qty:31},
    {side:"SELL",qty:1,portfolio:[]},{sessionDenied:true},{realExecution:true},
    {hasSelectedSecurity:false},{stock:{historicalPracticeHolding:true,currentMarketQuoteAvailable:false}},
    {existingExecution:{orders:[{status:"REVIEW"}]}}]) {
    const calls=await run(options);
    noEconomicAction(calls);
    expectNoReview(calls);
    assert.equal(find(calls,"alert").length,1,JSON.stringify(options));
  }
});
test("valid SELL remains reviewable and does not create a local fill",async()=>{
  const calls=await run({side:"SELL",qty:5,totalCost:480.68,cash:0});
  noEconomicAction(calls);
  assert.equal(find(calls,"route").length,1);
  assert.equal(find(calls,"save")[0][1][0].side,"SELL");
});
test("existing Orders Review and Funds recovery contracts remain connected",()=>{
  const review=read("mobile/app/orders-review.js");
  const funds=read("mobile/app/(tabs)/funds.js");
  assert.match(review,/preflightCanonicalPracticeExecutionOrders\(\s*prospectiveOrders/);
  assert.match(review,/The order remains in Review/);
  assert.match(review,/funds\?source=PRACTICE&returnTo=ORDERS_REVIEW/);
  assert.match(review,/await queueSingleOrder\(order.id, execution\)/);
  assert.match(funds,/returnToOrdersReview/);
  assert.match(funds,/Back to Orders Review/);
});
