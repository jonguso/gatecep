import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildGoalDiversificationScenario} from "../../../mobile/src/features/wealth-journey/goalDiversificationScenarioService.js";
import {buildRankedRecoveryOptions,rankedRecoveryRoute,rankedRecoveryBackRoute,readRankedRecoveryContext,buildRankedRecoveryProjection,buildRankedCoachConversation} from "../../../mobile/src/features/wealth-journey/goalRecoveryRankedScenarioService.js";
import {buildRecoverySecurityEvidence,buildSectorRecoverySecurityReview} from "../../../mobile/src/features/wealth-journey/goalRecoverySecurityEvidenceService.js";

const holdings=[{symbol:"A",sector:"Banking",quantity:100,marketPrice:50,marketValue:5000},{symbol:"B",sector:"Telecom",quantity:200,marketPrice:50,marketValue:10000},{symbol:"C",sector:"Manufacturing",quantity:190,marketPrice:49.76578947368421,marketValue:9455.5}];
const wealth={active:true,holdings,holdingsValue:24455.5,netWorth:24851.65,safeguards:{practiceIncluded:false}};
const goal={id:"G1",name:"Financial Goal",targetAmount:500000,targetDate:"2031-12-31"};
const b=buildGoalDiversificationScenario({currentValue:wealth.netWorth,...goal,monthlyContribution:5000,annualReturnPercentage:8,asOfDate:"2026-12-25"});
const data={available:true,goal,progress:{generatedAt:"2026-12-25T15:00:00Z",currentPosition:{includeCash:true},trajectory:b.trajectory},scenarios:[
{id:"M",strategy:"INCREASE_CONTRIBUTION",title:"Monthly"},{id:"T12",strategy:"EXTEND_TIMELINE",impact:{extensionMonths:12}},{id:"T24",strategy:"EXTEND_TIMELINE",impact:{extensionMonths:24}},
{id:"B",strategy:"COMBINED",impact:{extensionMonths:12,blendedMonthlyContribution:5021.18}},{id:"R",strategy:"ADJUST_TARGET",impact:{newTargetAmount:450000}},
{id:"A",strategy:"IMPROVE_ALLOCATION"},{id:"L",strategy:"PROTECT_LIQUIDITY"}]};
const ctx=id=>readRankedRecoveryContext(data,wealth,"G1",id);
test("every ranked option plus add money has one exact destination and return identity",()=>{
 const options=buildRankedRecoveryOptions(data);
 assert.equal(options.length,8);
 for(const option of options) {
   assert.deepEqual(rankedRecoveryRoute(data,option),{pathname:"/goal-scenario-planner",params:{rankedRecoveryGoalId:"G1",rankedRecoveryId:option.id}});
   assert.deepEqual(rankedRecoveryBackRoute("G1",option.id),{pathname:"/goal-recovery-options",params:{goalId:"G1",scenarioId:option.id}});
   assert.equal(ctx(option.id).valid,true,JSON.stringify(ctx(option.id)));
 }
 assert.equal(rankedRecoveryRoute(data,{id:"M",strategy:"COMBINED"}),null);
});
test("ranked strategy projection uses the exact inputs rather than copied impact",()=>{
 const m=ctx("M");assert.equal(m.initial.monthlyContribution,6353.93);assert.equal(buildRankedRecoveryProjection(m,m.initial).goalGap,0);
 const t12=ctx("T12"),t24=ctx("T24"); assert.equal(t12.initial.targetDate,"2032-12-31");assert.equal(t24.initial.targetDate,"2033-12-31");
 assert.equal(buildRankedRecoveryProjection(t12,t12.initial).trajectory.monthlyContribution,5000);
 const balanced=ctx("B"),p=buildRankedRecoveryProjection(balanced,balanced.initial);assert.equal(p.trajectory.monthlyContribution,5021.18);assert.notEqual(p.trajectory.projectedValue,buildRankedRecoveryProjection(t12,t12.initial).trajectory.projectedValue);
 const reduced=ctx("R");assert.equal(buildRankedRecoveryProjection(reduced,reduced.initial).trajectory.targetAmount,450000);assert.equal(reduced.b.targetAmount,500000);
 const add=ctx("RECOVERY_ADD_MONEY_NOW");assert.equal(buildRankedRecoveryProjection(add,add.initial).goalGap,0);
 assert.equal(buildRankedRecoveryProjection(t12,{...t12.initial,targetDate:goal.targetDate}).valid,false);
});
test("wrong goal, missing strategy, changed evidence and duplicate IDs fail closed",()=>{
 assert.equal(readRankedRecoveryContext(data,wealth,"G2","M").valid,false);
 assert.equal(ctx("unknown").valid,false);
 assert.equal(readRankedRecoveryContext(data,{...wealth,netWorth:wealth.netWorth+1},"G1","M").valid,false);
 assert.equal(readRankedRecoveryContext({...data,scenarios:[...data.scenarios,data.scenarios[0]]},wealth,"G1","M").valid,false);
});
test("Coach G is optional contextual discussion; not a trade handoff",()=>{
 const request=buildRankedCoachConversation(data,data.scenarios[0]);
 assert.equal(request.scenario.decisionPriority,"GOAL_RECOVERY");assert.equal(request.scenario.recommendationContext.goalId,"G1");assert.equal(request.scenario.recommendationContext.scenarioId,"M");assert.equal(request.scenario.recommendationContext.discussionOnly,true);
});
const rec=(symbol,sector,quantity,action="BUY",code="HIGH")=>({symbol,sector,name:symbol,action,rating:{code:action},confidence:{code},score:79,isHeld:true,status:"AVAILABLE",advisoryOnly:true,portfolio:{quantity},explanation:"Synthetic test evidence"});
const q=(symbol,price=50)=>({symbol,price,quotedAt:"2026-12-24T12:00:00Z"});
const quotes={valuationEligible:true,status:"STALE",source:"VERIFIED_TEST_PROVIDER",marketDate:"2026-12-24",quotes:[q("A"),q("B"),q("C"),q("X")]};
const rows=[rec("A","Banking",100),rec("B","Telecom",200,"REDUCE"),rec("C","Manufacturing",190,"HOLD"),rec("X","Banking",500)];
const get=(r=rows,q=quotes,w=wealth)=>buildRecoverySecurityEvidence({wealth:w,advice:{status:"READY",recommendations:{recommendations:r}},quotes:q});
test("existing REAL holding actions remain evidence-backed; market price alone cannot recommend non-held securities",()=>{
 const e=get();
 assert.deepEqual(e.rows.map(r=>r.action),["BUY","SELL","HOLD"]);assert.deepEqual(e.buyCandidates.map(r=>r.symbol),["A"]);assert.equal(e.rows[0].priceStatus,"STALE");assert.equal(e.rows[0].price,50);assert.equal(e.marketUniverseCount,4);
});
test("unavailable, synthetic, duplicate, low-confidence and quantity mismatch evidence fails closed",()=>{
 assert.equal(get(rows,{...quotes,error:"failed"}).status,"MARKET_EVIDENCE_UNAVAILABLE");
 assert.equal(get(rows,{...quotes,source:"DEMO"}).status,"MARKET_EVIDENCE_UNAVAILABLE");
 assert.equal(get(rows,quotes,{...wealth,safeguards:{practiceIncluded:true}}).status,"REAL_EVIDENCE_UNAVAILABLE");
 assert.equal(get([rec("A","Banking",101)]).rows.length,0);
 assert.equal(get([rec("A","Banking",100,"BUY","LOW")]).rows.length,0);
 assert.equal(get([rows[0],rows[0]]).rows.length,0);
 assert.equal(get([rows[0]],{...quotes,quotes:[q("A"),q("A")]}).rows.length,0);
});
test("sector alternatives use monthly budgets and existing concentration guard; sale proceeds not assumed",()=>{
 const e=get(),sectorRow={sector:"Banking",directedContribution:12000,targetPercentage:30},sectorPlan=[sectorRow,{sector:"Telecom",targetPercentage:40},{sector:"Manufacturing",targetPercentage:30}];
 const review=buildSectorRecoverySecurityReview({evidence:e,holdings,sectorRow,sectorPlan,months:12});
 assert.equal(review.monthlyBudget,1000);assert.equal(review.rows[0].scenarioEligible,true);assert.equal(review.rows[0].approximateShares,20);
 const sell=buildSectorRecoverySecurityReview({evidence:e,holdings,sectorRow:sectorPlan[1],sectorPlan,months:12});
 assert.equal(sell.rows[0].action,"SELL");assert.equal(sell.rows[0].approximateShares,0);
 const blocked=buildSectorRecoverySecurityReview({evidence:e,holdings,sectorRow:{...sectorRow,directedContribution:1200000},sectorPlan,months:12});
 assert.equal(blocked.rows[0].scenarioEligible,false);
});
test("shared screen exposes direct simulation, optional Coach, exact back, scoped evidence and no order actions",()=>{
 const read=file=>readFileSync(new URL("../../../mobile/"+file,import.meta.url),"utf8");
 const opts=read("app/goal-recovery-options.js"),sim=read("app/goal-scenario-planner.js"),drill=read("src/features/wealth-journey/components/RecoverySecurityDrilldown.js");
 assert.match(opts,/router.push\(rankedRecoveryRoute\(data,scenario\)\)/);
 assert.match(opts,/startDecisionConversation\(request\)/);
 assert.match(sim,/rankedRecoveryBackRoute\(goalId,id\)/);
 assert.match(sim,/RecoverySecurityDrilldown/);
 assert.doesNotMatch(drill,/saveBrokerActionPlan|executeTrade|router.push/);
});

test("first-of-month goal dates use the same UTC planning horizon in every runtime zone",()=>{
 const p=buildGoalDiversificationScenario({currentValue:1000,targetAmount:5000,targetDate:"2027-02-01",monthlyContribution:100,annualReturnPercentage:0,asOfDate:"2026-12-25"});
 assert.equal(p.trajectory.monthsRemaining,2);
});
