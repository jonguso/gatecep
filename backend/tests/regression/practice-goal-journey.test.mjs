import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import {createPracticeGoalJourneyReader,practiceGoalEditorParams,assertPracticeGoalEditorContext} from "../../../mobile/src/features/wealth-journey/practiceGoalJourney.js";
const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const session={ownerId:owner,role:"USER",productMode:"PRACTICE",token:"fixture-token"};
const ctx={ownerId:owner,authority:"SERVER_PRACTICE_OMS_CACHE",productScope:"PRACTICE"};
const goal={id:"GOAL_WEALTH_GROWTH",name:"Growth",targetAmount:1250000,targetDate:"2027-03-31",revision:4};
const response={ownerId:owner,productScope:"PRACTICE",goalIntent:"WEALTH_GROWTH",goals:[goal]};
function fixture(){
  let current={...session},enabled=true,data=response,afterList=null,reads=0;
  const verifySession=async(expected)=>{
    if(current.role!=="USER"||current.productMode!=="PRACTICE"||
      (expected&&(expected.ownerId!==current.ownerId||expected.token!==current.token)))throw Error("SESSION_CHANGED");
    return {...current};
  };
  const load=createPracticeGoalJourneyReader({enabled:()=>enabled,verifySession,listGoals:async()=>{
    reads++;if(afterList)afterList();return data;
  }});
  return {load,setSession:x=>current=x,setEnabled:x=>enabled=x,setData:x=>data=x,
    onList:x=>afterList=x,reads:()=>reads};
}
test("fresh Practice journey renders only durable goals and opens saved stable ID after rename",async()=>{
  const f=fixture();f.setData({...response,goals:[{...goal,realPortfolio:{value:100},projectedValue:100,token:"unexpected"}]});
  const plan=await f.load({token:session.token});
  assert.deepEqual(plan,{ownerId:owner,productScope:"PRACTICE",goalIntent:"WEALTH_GROWTH",goals:[goal]});
  assert.deepEqual(practiceGoalEditorParams(plan,plan.goals[0]),{
    productScope:"PRACTICE",practiceOwnerId:owner,goalId:goal.id,goalName:goal.name});
  assert.equal(f.reads(),1);
});
test("only authoritative empty list opens Practice intent editor without stale legacy values",async()=>{
  const f=fixture();f.setData({...response,goals:[]});
  const view=await f.load({token:session.token});
  assert.deepEqual(practiceGoalEditorParams(view,null),{
    productScope:"PRACTICE",practiceOwnerId:owner,goalName:"WEALTH_GROWTH"});
});
test("disabled, unauthenticated, REAL and privileged sessions cannot load Practice goals",async()=>{
  for(const override of [{role:"ADMIN"},{productMode:"REAL"},{token:"other"}]){
    const f=fixture();f.setSession({...session,...override});
    await assert.rejects(f.load({token:session.token}));assert.equal(f.reads(),0);
  }
  const f=fixture();f.setEnabled(false);
  await assert.rejects(f.load({token:session.token}));assert.equal(f.reads(),0);
});
test("wrong owner, wrong product, null and unavailable goal result are never interpreted as empty",async()=>{
  for(const data of [null,{...response,ownerId:other},{...response,productScope:"REAL"},{...response,goals:null}]){
    const f=fixture();f.setData(data);await assert.rejects(f.load({token:session.token}));
  }
});
test("inflight token, user, product change or disabled activation discards the returned plan",async()=>{
  for(const override of [{token:"other"},{ownerId:other},{productMode:"REAL"}]){
    const f=fixture();f.onList(()=>f.setSession({...session,...override}));
    await assert.rejects(f.load({token:session.token}));
  }
  const f=fixture();f.onList(()=>f.setEnabled(false));
  await assert.rejects(f.load({token:session.token}));
});
test("edit route is owner- and product-bound; missing or forged scope cannot fall through to legacy writer",()=>{
  const args={productScope:"PRACTICE",practiceOwnerId:owner,enabled:true};
  assert.doesNotThrow(()=>assertPracticeGoalEditorContext(ctx,args));
  assert.doesNotThrow(()=>assertPracticeGoalEditorContext({},{})); // original unscoped REAL path
  for(const context of [{...ctx,ownerId:other},{...ctx,productScope:"REAL"},{...ctx,authority:"LEGACY"},null])
    assert.throws(()=>assertPracticeGoalEditorContext(context,args),{code:"PRACTICE_GOAL_SESSION_CHANGED"});
  for(const options of [{...args,enabled:false},{...args,practiceOwnerId:null},{...args,productScope:"REAL"},{...args,productScope:["PRACTICE"]}])
    assert.throws(()=>assertPracticeGoalEditorContext(ctx,options),{code:"PRACTICE_GOAL_SESSION_CHANGED"});
});
test("unknown goal or empty-create against nonempty server list is blocked",()=>{
  const plan={...response};
  assert.throws(()=>practiceGoalEditorParams(plan,{...goal}));
  assert.throws(()=>practiceGoalEditorParams(plan,null));
  assert.throws(()=>practiceGoalEditorParams({...plan,productScope:"REAL"},goal));
});
test("screen branch retains REAL grant, expiry, engine and original navigation; scoped editor never falls through on save",()=>{
  const read=p=>fs.readFileSync(new URL("../../../"+p,import.meta.url),"utf8").replace(/\r\n/g,"\n");
  const screen=read("mobile/app/wealth-journey.js");
  const service=read("mobile/src/features/wealth-journey/goalDetailsService.js");
  const editor=read("mobile/app/goal-details-edit.js");
  assert.match(screen,/readProductMode\(token\) === "PRACTICE" && persistentPracticeGoalsEnabled\(\)/);
  assert.match(screen,/await loadPracticeJourney\(\{ token \}\)/);
  assert.match(screen,/await verifyScopedPracticeSession\(\{ ownerId: plan.ownerId, token \}\)/);
  assert.match(screen,/readProductMode\(token\) !== "REAL" \|\|\s*!grant/);
  assert.match(screen,/await loadRealCurrentInvestorWealthJourney\(\{/);
  assert.match(screen,/await assertJourneyIdentity\(identity\)/);
  assert.match(screen,/journeyExpiryTimer.current = setTimeout/);
  assert.match(screen,/<InvestorJourneyNavigation stage="goals"/);
  const branch=screen.slice(screen.indexOf("if (practiceMode) {"),screen.indexOf("  const status =\n    result?.status"));
  assert.match(branch,/practiceGoalEditorParams\(practicePlan, goal\)/);
  assert.doesNotMatch(branch,/loadRealCurrentInvestorWealthJourney|CoachGReconciliationCard|InvestorJourneyNavigation|goal-scenario-planner/);
  assert.match(service,/assertPracticeGoalEditorContext\(context, \{ productScope, practiceOwnerId, enabled:/);
  assert.match(service,/\(productScope != null \|\| practiceOwnerId != null\) && editAuthority == null/);
  assert.match(editor,/loadCanonicalGoalDetails\(\{ goalId, name: goalName, productScope, practiceOwnerId \}\)/);
  assert.match(editor,/editAuthority: loadedGoal.editAuthority,\s*productScope,\s*practiceOwnerId/);
});
