import { persistentPracticeOmsEnabled } from "../../services/trade/practiceOmsFrontendAdapter";
import { readProductMode } from "../auth/realProductModeSession.uat01k1";
import { readServerPracticeOms } from "./practiceServerOmsRuntime";
import { createPracticeOmsStartupFundingBridge } from "./practiceOmsStartupFundingBridge";
import { API_URL } from "../../config/apiConfig";
import { getStoredUser,getStoredAccessToken } from "../auth/storage/authStorage";
import { createServerPracticeFundingCoordinator } from "./practiceServerFundingCoordinator";

const funding=createServerPracticeFundingCoordinator({
  apiUrl:API_URL,
  requirePracticeMode:persistentPracticeOmsEnabled,
  beforeFunding:owner=>persistentPracticeOmsEnabled()?bridge.beforeFunding(owner):undefined,
  assertLocalWeb:()=>{
    if (!["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin))
      throw new Error("PRACTICE_SERVER_FUNDING_LOCAL_ONLY");
  },
  getStorage:()=>globalThis.localStorage,
  withLock:(name,work)=>{
    if(typeof globalThis.navigator?.locks?.request!=="function")
      throw new Error("PRACTICE_SERVER_FUNDING_BROWSER_LOCK_REQUIRED");
    return globalThis.navigator.locks.request(name,{mode:"exclusive"},work);
  },
  readSession:async()=>{
    const [user,token]=await Promise.all([getStoredUser(),getStoredAccessToken()]);
    return {ownerId:user?.id,token,role:user?.role,productMode:token?readProductMode(token):null};
  },
  fetchImpl:(url,options)=>fetch(url,options),
  digestUtf8:async value=>{
    if(!globalThis.crypto?.subtle||typeof TextEncoder!=="function")
      throw new Error("PRACTICE_STATE_WEB_STORAGE_REQUIRED");
    const bytes=await globalThis.crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  }
});
const bridge=createPracticeOmsStartupFundingBridge({
  readExact:key=>globalThis.localStorage.getItem(key),
  readOms:readServerPracticeOms,
  assertOwner:async owner=>{
    const [user,token]=await Promise.all([getStoredUser(),getStoredAccessToken()]);
    if(!token||user?.id!==owner||user?.role!=="USER"||readProductMode(token)!=="PRACTICE")
      throw Error("PRACTICE_OMS_SESSION_CHANGED");
  }
});
export const recoverPendingPracticeFunding=funding.recover;
export const submitPracticeFundingWithRecovery=funding.submit;
export const retryPendingPracticeFunding=funding.retry;
