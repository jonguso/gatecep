import {deployedPracticeRequested,assertPracticeWebRuntime} from "../../config/deployedInvestorWebPolicy.js";
import { verifyRestoredPracticeContext, verifyScopedPracticeSession } from "./practiceScopedContextRuntime";
import { persistentPracticeOmsEnabled } from "../../services/trade/practiceOmsFrontendAdapter";
import { restoreServerPracticeOmsAtStartup } from "./practiceServerOmsRuntime";
import { recoverPendingPracticeFunding } from "./practiceServerFundingRuntime";
import { createPracticeOmsStartupFundingBridge } from "./practiceOmsStartupFundingBridge";
import { readProductMode } from "../auth/realProductModeSession.uat01k1";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { API_URL } from "../../config/apiConfig";
import { getStoredUser, getStoredAccessToken } from "../auth/storage/authStorage";
import { createPracticeStartupRestorer } from "./practiceStartupRestoration";
import { createPracticeStarterClient } from "./practiceStarterClient";

import { commitMissingPracticeState } from "./practiceStateStartupRestoration";

async function restoreCombinedAtStartup(session){
  const bridge=createPracticeOmsStartupFundingBridge({
    readExact:key=>AsyncStorage.getItem(key),
    restoreOms:owner=>restoreServerPracticeOmsAtStartup(owner,session.token),
    recoverFunding:owner=>recoverPendingPracticeFunding(owner,session.token),
    assertOwner:async owner=>{
      const [user,token]=await Promise.all([getStoredUser(),getStoredAccessToken()]);
      if(session.isCancelled?.()||owner!==session.ownerId||user?.id!==owner||user?.role!=="USER"||
        !token||token!==session.token||readProductMode(token)!=="PRACTICE")
        throw Error("PRACTICE_OMS_SESSION_CHANGED");
    }
  });
  return bridge.startup(session.ownerId);
}
const starterEnabled=owner=>persistentPracticeOmsEnabled()&&typeof owner==="string"&&
  (deployedPracticeRequested()||
    (process.env.EXPO_PUBLIC_PRACTICE_LOCAL_STARTER_ENABLED==="true"&&
      owner===process.env.EXPO_PUBLIC_PRACTICE_LOCAL_STARTER_OWNER_ID));
async function verifyStarterSession(session){
  if(!starterEnabled(session?.ownerId))throw Error("PRACTICE_STARTER_NOT_ENABLED");
  assertPracticeWebRuntime(API_URL);
  return verifyScopedPracticeSession(session);
}
const starterClient=createPracticeStarterClient({apiUrl:API_URL,fetchImpl:(url,options)=>fetch(url,options),
  assertSession:verifyStarterSession});
const restorer=createPracticeStartupRestorer({
  starterEnabled,
  readStarterStatus:starterClient.status,
  omsEnabled:persistentPracticeOmsEnabled,
  restoreOmsAtStartup:restoreCombinedAtStartup,
  verifyRestoredContext:verifyRestoredPracticeContext,
  apiUrl:API_URL,
  fetchImpl:(url,options)=>fetch(url,options),
  readExact:key=>AsyncStorage.getItem(key),
  writeExact:(key,value)=>AsyncStorage.setItem(key,value),
  digestUtf8:async value=>{
    if (!globalThis.crypto?.subtle || typeof TextEncoder!=="function")
      throw new Error("PRACTICE_STATE_WEB_STORAGE_REQUIRED");
    const bytes=await globalThis.crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  },
  commitMissing:plan=>commitMissingPracticeState(globalThis.localStorage,plan),
  readSession:async()=>{
    const [user,token]=await Promise.all([getStoredUser(),getStoredAccessToken()]);
    return {ownerId:user?.id,token,aliases:[user?.username,user?.email]};
  }
});

export const restorePracticeStartup=restorer.resolve;
export const verifyPracticeStartupSession=restorer.assertSession;

export const verifyPracticeOmsStartupSession=verifyScopedPracticeSession;


// The only caller allowed to create the Practice starter is an authenticated,
// explicitly selected local UAT investor. Carry the original session across all awaits.
export async function getPracticeStarterSession(isCancelled=()=>false){
  const [user,token]=await Promise.all([getStoredUser(),getStoredAccessToken()]);
  const session={ownerId:user?.id,token,isCancelled};
  const verified=await verifyStarterSession(session);
  return {...session,firstName:verified.firstName,lastName:verified.lastName};
}
export async function preparePracticeStarter(session){
  await verifyStarterSession(session);
  const value=await restorePracticeStartup(session,{firstName:session.firstName,lastName:session.lastName});
  await verifyStarterSession(session);
  return value;
}
export async function completeServerPracticeWelcome(payload){
  const session=await getPracticeStarterSession();
  const state=await restorePracticeStartup(session,{firstName:session.firstName,lastName:session.lastName,confirmFirstTime:true});
  await verifyStarterSession(session);
  if(state.status==="FIRST_TIME_STARTER_REQUIRED"||state.status==="DASHBOARD_READY")return {created:false};
  if(state.status!=="FIRST_TIME_CONFIRMED")throw Error("PRACTICE_STARTER_NOT_READY");
  const result=await starterClient.createDna(session,payload);
  await verifyStarterSession(session);
  return {...result,identity:{firstName:session.firstName,lastName:session.lastName}};
}
export async function confirmPracticeStarter(session,planSha256){
  const state=await preparePracticeStarter(session);
  if(state.status==="DASHBOARD_READY")return {status:"READY"};
  if(state.status!=="FIRST_TIME_STARTER_REQUIRED"||state.plan.planSha256!==planSha256)
    throw Error("PRACTICE_STARTER_PREVIEW_CHANGED");
  return starterClient.confirm(session,planSha256);
}
