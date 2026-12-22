// Read-only projection of saved Practice plans, never the REAL wealth engine.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function assertPracticeGoalEditorContext(context,{productScope,practiceOwnerId,enabled}={}){
  if(productScope==null&&practiceOwnerId==null)return;
  if(productScope!=="PRACTICE"||!enabled||typeof practiceOwnerId!=="string"||!uuid.test(practiceOwnerId)||
    context?.authority!=="SERVER_PRACTICE_OMS_CACHE"||context.productScope!=="PRACTICE"||context.ownerId!==practiceOwnerId){
    const error=Error("Your Practice session changed. Return to Wealth Journey and reopen the goal.");
    error.code="PRACTICE_GOAL_SESSION_CHANGED";throw error;
  }
}
function unavailable(){
  const error=Error("Saved Practice goals are unavailable. Return to your Practice dashboard or retry.");
  error.code="PRACTICE_GOALS_UNAVAILABLE";throw error;
}
export function createPracticeGoalJourneyReader({verifySession,listGoals,enabled}){
  return async function load(expected){
    if(!enabled()||!expected?.token)unavailable();
    const session=await verifySession();
    if(session?.token!==expected.token||session.role!=="USER"||session.productMode!=="PRACTICE"||
      !uuid.test(session.ownerId||""))unavailable();
    const data=await listGoals();
    await verifySession(session);
    if(!enabled()||data?.productScope!=="PRACTICE"||data.ownerId!==session.ownerId||
      !Array.isArray(data.goals))unavailable();
    // Only explicit fields reach presentation; no financial estimates or legacy profile.
    const goals=data.goals.map(g=>({
      id:g.id,name:g.name,targetAmount:g.targetAmount,targetDate:g.targetDate,
      revision:g.revision
    }));
    return {ownerId:session.ownerId,productScope:"PRACTICE",goals,
      goalIntent:typeof data.goalIntent==="string"?data.goalIntent.trim():""};
  };
}
export function practiceGoalEditorParams(view,goal){
  if(view?.productScope!=="PRACTICE"||!uuid.test(view.ownerId||"")||!Array.isArray(view.goals))unavailable();
  if(goal){
    if(!view.goals.includes(goal))unavailable();
    return {productScope:"PRACTICE",practiceOwnerId:view.ownerId,goalId:goal.id,goalName:goal.name};
  }
  if(view.goals.length)unavailable();
  return {productScope:"PRACTICE",practiceOwnerId:view.ownerId,goalName:view.goalIntent||"Financial Goal"};
}
