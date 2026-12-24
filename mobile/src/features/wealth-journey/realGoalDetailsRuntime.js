import {deployedRealPlanningRequested} from "../../config/deployedInvestorWebPolicy.js";
// Explicit local web UAT. Never persist credentials, REAL grants or server goals.
import { getStoredUser, getStoredAccessToken } from "../auth/storage/authStorage";
import { readProductMode } from "../auth/realProductModeSession.uat01k1";
import { readRealGrant, getRealGrantExpiry } from "../auth/realGrantSession.uat01j3";
import { createRealGoalDetailsClient } from "./realGoalDetailsClient";

export function persistentRealGoalsEnabled(){
  return deployedRealPlanningRequested()||(process.env.EXPO_PUBLIC_REAL_LOCAL_GOALS_ENABLED==="true" &&
    ["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin));
}
export async function readRealGoalMode(){
  const token=await getStoredAccessToken();
  return token?readProductMode(token):null;
}
async function readSession(){
  const token=await getStoredAccessToken();
  const user=await getStoredUser();
  if(!token||await getStoredAccessToken()!==token)throw Error("REAL_GOAL_SESSION_CHANGED");
  return {ownerId:user?.id,role:user?.role,productMode:readProductMode(token),
    token,grant:readRealGrant(token),expiry:getRealGrantExpiry(token)};
}
const client=createRealGoalDetailsClient({readSession,enabled:persistentRealGoalsEnabled,
  apiUrl:process.env.EXPO_PUBLIC_API_URL,fetchImpl:(url,options)=>fetch(url,options)});
export const captureRealGoalSession=expected=>client.capture(expected);
export const loadServerRealGoals=expected=>client.list(expected);
export const openServerRealGoal=(params,expected)=>client.open(params,expected);
export const saveServerRealGoal=(authority,input)=>client.save(authority,input);
export const isRealGoalEditAuthority=authority=>client.owns(authority);
export const verifyRealGoalEditAuthority=authority=>client.verifyEdit(authority);
export function rejectRealGoalSession(){
  const error=Error("Your REAL session changed. Log in to REAL and reopen the goal.");
  error.code="REAL_GOAL_SESSION_CHANGED";throw error;
}
// A canonical investor object is an in-process proof of the server read, not a cache.
// WeakMap avoids embedding session credentials or authority markers in journey results.
const canonicalGoals=new WeakMap();
export function bindCanonicalRealGoals(investor,session,goals){
  canonicalGoals.set(investor,{session,goals:goals.map(g=>Object.freeze({...g}))});
  return investor;
}
export async function loadRealGoalsForProvider(seedContext){
  const bound=canonicalGoals.get(seedContext?.investor);
  if(bound){
    await captureRealGoalSession(bound.session);
    if(bound.goals.length)return bound.goals.map(g=>({...g}));
    // An unsized intent is not a saved target or a Practice goal import.
    const intent=seedContext.investor.goalIntent;
    return typeof intent==="string"&&intent.trim()?[{name:intent,targetAmount:null,targetDate:null,
      currency:"KES",priority:"MEDIUM",completeness:"INTENT_ONLY",source:"INITIAL_INVESTOR_DNA"}]:[];
  }
  // Other REAL consumers without a canonical seed must still read the server.
  return loadServerRealGoals();
}
