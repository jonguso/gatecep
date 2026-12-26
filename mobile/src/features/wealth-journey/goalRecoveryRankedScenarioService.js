// The ranked recovery list is advisory. Route identity is always reloaded from REAL goals.
import { buildGoalDiversificationScenario } from "./goalDiversificationScenarioService.js";
import { recoveryDateAfterMonths } from "./goalRecoveryOptionScenarioService.js";
import { scenarioNumber } from "./goalScenarioValidityPolicy.js";

const ADD_NOW = "RECOVERY_ADD_MONEY_NOW";
const scalar = x => Array.isArray(x) ? x[0] : x;
const clean = x => String(scalar(x) ?? "").trim();
const n = scenarioNumber;
const close = (a,b) => n(a) !== null && n(b) !== null && Math.abs(n(a)-n(b)) <= .011;
const validDay = x => /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x+"T00:00:00Z")) && new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
export const rankedRecoveryStrategyTypes = Object.freeze({
  INCREASE_CONTRIBUTION:"MONTHLY", EXTEND_TIMELINE:"TIMELINE", COMBINED:"BALANCED",
  ADJUST_TARGET:"TARGET", IMPROVE_ALLOCATION:"ALLOCATION", PROTECT_LIQUIDITY:"LIQUIDITY",
  CONTINUE_PLAN:"CONTINUE", ADD_MONEY_NOW:"ADD_NOW"
});

export function buildRankedRecoveryOptions(data) {
  const source=Array.isArray(data?.scenarios)?data.scenarios:[];
  if (!data?.available) return source;
  const t=data?.progress?.trajectory;
  const gap=n(t?.targetAmount)-n(t?.projectedValue);
  const months=n(t?.monthsRemaining), annual=n(t?.annualReturnAssumption);
  if(t?.valid!==true || n(t?.targetAmount)===null || n(t?.projectedValue)===null ||
      !(gap>0) || !(months>0) || annual===null || annual<=-100 || source.some(x=>x?.id===ADD_NOW)) return source;
  const needed=Math.ceil((gap/Math.pow(1+annual/100,months/12))*100)/100;
  if(!Number.isFinite(needed)||needed<=0)return source;
  return [...source,{id:ADD_NOW,strategy:"ADD_MONEY_NOW",title:"Add money now",
    description:"Compare a one-time contribution while retaining the original target, date and monthly contribution.",
    tradeoff:"This requires additional funding today. It is not existing broker buying power.",
    impact:{estimatedAdditionalFundingNow:needed},
    coachGQuestion:"Would an additional one-time contribution be realistic without affecting your cash buffer?"}];
}

export function rankedRecoveryRoute(data,option) {
  const goalId=clean(data?.goal?.id);
  const id=clean(option?.id);
  if(!goalId || !id || !rankedRecoveryStrategyTypes[option?.strategy])return null;
  if(!buildRankedRecoveryOptions(data).some(x=>x.id===id&&x.strategy===option.strategy))return null;
  return {pathname:"/goal-scenario-planner",params:{rankedRecoveryGoalId:goalId,rankedRecoveryId:id}};
}

export function rankedRecoveryBackRoute(goalId,id) {
  return {pathname:"/goal-recovery-options",params:{goalId:clean(goalId),scenarioId:clean(id)}};
}

function holdingValue(row) {
  const explicit=n(row?.marketValue??row?.value);
  const q=n(row?.quantity), p=n(row?.marketPrice??row?.price);
  return explicit!==null ? explicit : q!==null&&p!==null?q*p:null;
}
function defensive(row) {return /MONEY.?MARKET|FIXED.?INCOME|BOND|MMF/.test(clean([row?.assetClass,row?.sector,row?.name].join(" ")).toUpperCase());}

export function readRankedRecoveryContext(data,wealth,goalId,id) {
  const fail=message=>({valid:false,message});
  const goal=data?.goal,progress=data?.progress,t=progress?.trajectory;
  if(data?.available!==true||!clean(goalId)||clean(goal?.id)!==clean(goalId))return fail("The selected REAL goal is unavailable. Return to Recovery Options.");
  const options=buildRankedRecoveryOptions(data).filter(x=>clean(x?.id)===clean(id));
  if(options.length!==1)return fail("The selected recovery option is no longer available.");
  const option=options[0],type=rankedRecoveryStrategyTypes[option.strategy];
  if(!type||t?.valid!==true||wealth?.active!==true||wealth.safeguards?.practiceIncluded!==false||!Array.isArray(wealth.holdings))return fail("The selected scenario or verified REAL portfolio is unavailable.");
  const asOfDate=clean(progress?.generatedAt).slice(0,10);
  const includeCash=progress?.currentPosition?.includeCash!==false;
  const verifiedCurrentValue=n(includeCash?wealth.netWorth:wealth.holdingsValue);
  // Goal progress rounds its starting position to currency cents before projecting.
  // Reuse that precision only after confirming the current canonical evidence.
  const currentValue=n(t.currentValue);
  const b={targetAmount:n(t.targetAmount),targetDate:clean(goal.targetDate).slice(0,10),
    monthlyContribution:n(t.monthlyContribution),annualReturnPercentage:n(t.annualReturnAssumption),
    requiredMonthlyContribution:n(t.requiredMonthlyContribution),currentValue,asOfDate};
  if(!validDay(asOfDate)||!validDay(b.targetDate)||
      !close(b.targetAmount,goal.targetAmount)||b.monthlyContribution===null || b.annualReturnPercentage===null || b.requiredMonthlyContribution===null) return fail("Goal assumptions changed or are incomplete. Refresh Recovery Options.");
  if(verifiedCurrentValue===null||currentValue===null||
      Number(verifiedCurrentValue.toFixed(2))!==currentValue) return fail("Verified REAL portfolio value does not match goal progress. Refresh Recovery Options.");
  const sectors=new Map();let currentDefensiveValue=0;
  for(const row of wealth.holdings){
    const value=holdingValue(row);
    if(value===null||value<0)return fail("An authoritative holding valuation is missing.");
    if(defensive(row)){currentDefensiveValue+=value;continue;}
    const sector=clean(row?.sector)||"Other";
    sectors.set(sector,(sectors.get(sector)||0)+value);
  }
  const evidence={currentValue,currentDefensiveValue,sectors:[...sectors].map(([sector,value])=>({sector,value}))};
  const baseline=buildGoalDiversificationScenario({...evidence,...b,defensiveTargetPercentage:5});
  if(!baseline.valid||!close(baseline.trajectory.projectedValue,t.projectedValue)||
      !close(baseline.requiredMonthlyContribution,t.requiredMonthlyContribution))return fail("The ranked projection no longer matches the verified goal evidence.");
  let monthly=b.monthlyContribution,date=b.targetDate,target=b.targetAmount,additionalNow=0;
  if(type==="MONTHLY")monthly=b.requiredMonthlyContribution;
  if(type==="TIMELINE"||type==="BALANCED"){
    date=recoveryDateAfterMonths(b.targetDate,n(option?.impact?.extensionMonths));
    if(type==="BALANCED")monthly=n(option?.impact?.blendedMonthlyContribution);
  }
  if(type==="TARGET")target=n(option?.impact?.newTargetAmount);
  if(type==="ADD_NOW")additionalNow=n(option?.impact?.estimatedAdditionalFundingNow);
  if(monthly===null||!validDay(date)||target===null||additionalNow===null)return fail("The ranked option has incomplete planning inputs.");
  const context={valid:true,goal,goalId:clean(goalId),id:clean(id),option,type,b,evidence,baseline,includeCash,
    initial:{monthlyContribution:monthly,targetDate:date,targetAmount:target,additionalNow}};
  const projection=buildRankedRecoveryProjection(context,context.initial);
  return projection.valid?context:fail(projection.message);
}

export function buildRankedRecoveryProjection(c,edits={}) {
  const fail=message=>({valid:false,message});
  if(!c?.valid)return fail(c?.message||"The recovery context is unavailable.");
  const b=c.b,type=c.type;
  const monthly=["MONTHLY","BALANCED"].includes(type)?n(edits.monthlyContribution):b.monthlyContribution;
  const targetDate=["TIMELINE","BALANCED"].includes(type)?clean(edits.targetDate):b.targetDate;
  const targetAmount=type==="TARGET"?n(edits.targetAmount):b.targetAmount;
  const funding=type==="ADD_NOW"?n(edits.additionalNow):0;
  if(monthly===null||monthly<0||!validDay(targetDate)||!(targetAmount>0)||funding===null||funding<0)return fail("Enter valid simulation assumptions.");
  if(type==="MONTHLY"&&monthly<=b.monthlyContribution)return fail("The monthly increase must exceed the original contribution.");
  if(type==="BALANCED"&&(monthly<b.monthlyContribution||monthly>=b.requiredMonthlyContribution))return fail("The balanced contribution must remain between the original and monthly-only amounts.");
  if(["TIMELINE","BALANCED"].includes(type)&&targetDate<=b.targetDate)return fail("The revised date must be later than the original target date.");
  if(type==="TARGET"&&targetAmount>=b.targetAmount)return fail("Compare a smaller illustrative target, without editing the saved goal.");
  if(type==="ADD_NOW"&&funding<=0)return fail("Enter positive additional scenario funding.");
  const projection=buildGoalDiversificationScenario({...c.evidence,...b,targetAmount,targetDate,
    currentValue:c.evidence.currentValue+funding,monthlyContribution:monthly,defensiveTargetPercentage:5});
  if(!projection.valid)return fail(projection.message||"The revised projection cannot be calculated.");
  return {...projection,additionalNow:funding,originalTarget:b.targetAmount,originalProjectedValue:c.baseline.trajectory.projectedValue};
}

export function buildRankedCoachConversation(data,option) {
  const type=rankedRecoveryStrategyTypes[option?.strategy];
  if(!option || !clean(data?.goal?.id))return null;
  const recoveryOption=["MONTHLY","TIMELINE","BALANCED"].includes(type)?type:"";
  return {scenario:{source:"GOAL_RECOVERY_OPTION",action:"EXPLORE",decisionPriority:"GOAL_RECOVERY",
    investorReason:clean(option.title).slice(0,160),recommendationContext:{recoveryOption,goalId:data.goal.id,scenarioId:option.id,discussionOnly:true}},
    openingText:clean(option.description),openingQuestion:clean(option.coachGQuestion)||"What would make this recovery approach realistic?"};
}
