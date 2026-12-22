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
const restorer=createPracticeStartupRestorer({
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
