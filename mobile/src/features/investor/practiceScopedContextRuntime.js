// Combined Practice UAT only. The legacy/funding-only and REAL loaders
// are untouched; never infer a product switch from a cache marker.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getStoredUser,getStoredAccessToken } from "../auth/storage/authStorage";
import { readProductMode } from "../auth/realProductModeSession.uat01k1";
import { persistentPracticeOmsEnabled } from "../../services/trade/practiceOmsFrontendAdapter";
import { legacyPracticeKeyHeld } from "./practiceLegacyWriterBoundary";
import { createScopedPracticeContextReader,assertScopedPracticeSession } from "./practiceScopedContext";
const isLocal=()=>["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin);
async function readSession(){
 const [user,token]=await Promise.all([getStoredUser(),getStoredAccessToken()]);
 return {ownerId:user?.id,role:user?.role,token,productMode:token?readProductMode(token):null,
   firstName:user?.firstName,lastName:user?.lastName};
}
const reader=createScopedPracticeContextReader({
 readSession,readExact:key=>AsyncStorage.getItem(key),
 digestUtf8:async value=>{
   if(!globalThis.crypto?.subtle||typeof TextEncoder!=="function")throw Error("PRACTICE_OMS_WEB_STORAGE_REQUIRED");
   const bytes=await globalThis.crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
   return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
 }
});
export async function verifyScopedPracticeSession(session){
 if(!isLocal()||!persistentPracticeOmsEnabled())throw Error("PRACTICE_OMS_ACTIVATION_REQUIRED");
 return assertScopedPracticeSession(await readSession(),session);
}
export async function verifyRestoredPracticeContext(session,record,bundle){
 await verifyScopedPracticeSession(session);
 return reader(session,record,bundle);
}
export async function loadScopedPracticeContextIfEnabled(){
 if(!isLocal())return null;
 const session=await readSession();
 if(session.productMode==="REAL")return null;
 if(!persistentPracticeOmsEnabled()){
   if(session.ownerId&&legacyPracticeKeyHeld("gatecep:"+session.ownerId+":practicePortfolio"))
     throw Error("PRACTICE_OMS_ACTIVATION_REQUIRED");
   return null;
 }
 return reader(assertScopedPracticeSession(session));
}
