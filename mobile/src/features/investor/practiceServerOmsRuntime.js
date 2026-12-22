// Prepared runtime; no consumer is connected and no command runs at import.
import {API_URL} from "../../config/apiConfig";
import {getStoredUser,getStoredAccessToken} from "../auth/storage/authStorage";
import {readProductMode} from "../auth/realProductModeSession.uat01k1";
import {createServerPracticeOmsCoordinator} from "./practiceServerOmsCoordinator";
const oms=createServerPracticeOmsCoordinator({
  apiUrl:API_URL,
  assertLocalWeb:()=>{
    if(!["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin))
      throw Error("PRACTICE_OMS_LOCAL_ONLY");
  },
  getStorage:()=>globalThis.localStorage,
  withLock:(name,work)=>{
    if(typeof globalThis.navigator?.locks?.request!=="function")throw Error("PRACTICE_OMS_BROWSER_LOCK_REQUIRED");
    return globalThis.navigator.locks.request(name,{mode:"exclusive"},work);
  },
  readSession:async()=>{
    const [user,token]=await Promise.all([getStoredUser(),getStoredAccessToken()]);
    return {ownerId:user?.id,role:user?.role,token,productMode:token?readProductMode(token):null};
  },
  fetchImpl:(url,options)=>fetch(url,options),
  digestUtf8:async value=>{
    if(!globalThis.crypto?.subtle||typeof TextEncoder!=="function")throw Error("PRACTICE_OMS_WEB_STORAGE_REQUIRED");
    const bytes=await globalThis.crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  }
});
export const readServerPracticeOms=oms.read;
export const restoreServerPracticeOmsAtStartup=oms.startup;
export const runServerPracticeOmsCommand=oms.command;
