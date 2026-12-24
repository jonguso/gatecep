import {deployedRealPlanningRequested} from "../../config/deployedInvestorWebPolicy.js";
// Local web UAT opt-in, bound to existing session and password-only REAL grant.
import {getStoredUser,getStoredAccessToken} from "../auth/storage/authStorage";
import {readProductMode} from "../auth/realProductModeSession.uat01k1";
import {readRealGrant,getRealGrantExpiry} from "../auth/realGrantSession.uat01j3";
import {createRealDNAClient} from "./api/realDNAClient";
import {buildScopedRealInvestorContext} from "./realDNAContext";

export function persistentRealDNAEnabled(){
 return deployedRealPlanningRequested()||(process.env.EXPO_PUBLIC_REAL_LOCAL_DNA_ENABLED==="true"&&
   ["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin));
}
export async function readRealDNAMode(){
 const token=await getStoredAccessToken();return token?readProductMode(token):null;
}
async function readSession(){
 const token=await getStoredAccessToken(),user=await getStoredUser();
 if(!token||await getStoredAccessToken()!==token)throw Error("REAL_DNA_SESSION_CHANGED");
 return {ownerId:user?.id,role:user?.role,productMode:readProductMode(token),
   token,grant:readRealGrant(token),expiry:getRealGrantExpiry(token)};
}
const client=createRealDNAClient({readSession,enabled:persistentRealDNAEnabled,
 apiUrl:process.env.EXPO_PUBLIC_API_URL,fetchImpl:(url,options)=>fetch(url,options)});
export const captureRealDNASession=expected=>client.capture(expected);
export const openServerRealDNA=expected=>client.open(expected);
export const confirmServerRealDNA=(authority,input)=>client.confirm(authority,input);
export const verifyRealDNAConfirmation=authority=>client.verify(authority);
export async function loadServerRealInvestorContext(expected){
 const s=await captureRealDNASession(expected),user=await getStoredUser();
 await captureRealDNASession(s);
 if(user?.id!==s.ownerId||user?.role!=="USER")throw Error("REAL_DNA_CONTEXT_UNVERIFIED");
 const record=await client.read(s);
 await captureRealDNASession(s);
 return buildScopedRealInvestorContext(record,user,s.ownerId);
}
export async function loadScopedRealInvestorContextIfReal(){
 if(await readRealDNAMode()!=="REAL")return null;
 // An unavailable or disabled REAL authority never falls back to an unscoped profile.
 return loadServerRealInvestorContext();
}
// Same canonical request can feed several providers without stale or cross-product caches.
const canonicalRealDNA=new WeakMap();
export function bindCanonicalRealDNA(investor,session,context){
 if(context?.authority!=="SERVER_REAL_DNA"||context.ownerId!==session?.ownerId||context.productScope!=="REAL")
  throw Error("REAL_DNA_CONTEXT_UNVERIFIED");
 canonicalRealDNA.set(investor,{session,context});
 return investor;
}
export async function loadRealInvestorContextForProvider(seedContext){
 const bound=canonicalRealDNA.get(seedContext?.investor);
 if(bound){await captureRealDNASession(bound.session);return bound.context;}
 return loadServerRealInvestorContext();
}
