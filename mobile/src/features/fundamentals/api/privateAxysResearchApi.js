import {API_URL} from "../../../config/apiConfig";
import {readMarketContext,marketContextMatches} from "../../auth/marketProductContext";
import {peekRealGrant} from "../../auth/realGrantSession.uat01j3";
import {requestPrivateAxysResearch} from "./privateAxysResearchContract";

// Opt-in loopback Expo web development only. No request in the deployed app,
// on LAN/native devices, after REAL grant expiry, or in PRACTICE.
export async function loadPrivateAxysResearch({accessToken,symbol,signal}={}){
  if(process.env.EXPO_PUBLIC_AXYS_PRIVATE_POC!=="true"||typeof window==="undefined")return null;
  const context=readMarketContext(accessToken),grant=peekRealGrant(accessToken);
  const result=await requestPrivateAxysResearch({enabled:true,apiUrl:API_URL,webOrigin:window.location?.origin,
    scope:context.scope,realGrant:grant,accessToken,symbol,signal,fetchImpl:fetch});
  if(signal?.aborted||!marketContextMatches(context,accessToken)||peekRealGrant(accessToken)!==grant)return null;
  return result;
}
