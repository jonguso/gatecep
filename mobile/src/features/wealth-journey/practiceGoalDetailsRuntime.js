import {deployedPracticeRequested} from "../../config/deployedInvestorWebPolicy.js";
// Local combined Practice UAT only. No token or goal record is stored by this module.
import { verifyScopedPracticeSession } from "../investor/practiceScopedContextRuntime";
import { persistentPracticeOmsEnabled } from "../../services/trade/practiceOmsFrontendAdapter";
import { createPracticeGoalDetailsClient } from "./practiceGoalDetailsClient";

export function persistentPracticeGoalsEnabled(){
  return persistentPracticeOmsEnabled()&&(deployedPracticeRequested()||(process.env.EXPO_PUBLIC_PRACTICE_LOCAL_GOALS_ENABLED==="true" &&
    ["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin)));
}
const client=createPracticeGoalDetailsClient({
  readSession:()=>verifyScopedPracticeSession(),
  enabled:persistentPracticeGoalsEnabled,
  apiUrl:process.env.EXPO_PUBLIC_API_URL,
  fetchImpl:(url,options)=>fetch(url,options)
});
export const loadServerPracticeGoals=context=>client.list(context);
export const openServerPracticeGoal=(context,params)=>client.open(context,params);
export const saveServerPracticeGoal=(context,authority,input)=>client.save(context,authority,input);
