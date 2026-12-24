import {deployedRealPlanningRequested,assertDeployedInvestorWeb} from "../../config/deployedInvestorWebPolicy.js";
// Opt-in local navigation only; persistent readiness always comes from authenticated reads.
import {API_URL} from "../../config/apiConfig";
import {getRealPortfolio,getRealPortfolioAccounts} from "../portfolio/api/realReadOnlyApi.uat01j3";
import {captureRealDNASession,loadServerRealInvestorContext} from "./realDNARuntime";
import {resolveRealEntrySetup} from "./realEntrySetupPolicy";
import {clearRealGrant} from "../auth/realGrantSession.uat01j3";
import {selectProductMode} from "../auth/realProductModeSession.uat01k1";
export function realOnboardingEnabled(){
 return deployedRealPlanningRequested()||(process.env.EXPO_PUBLIC_REAL_LOCAL_ONBOARDING_ENABLED==="true"&&
  ["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin));
}
export const realEntryRoute=()=>realOnboardingEnabled()?"/real-entry-setup":"/(tabs)/dashboard";
let initialUploadSession=null;
function requireLocal(){
 if(!realOnboardingEnabled())throw Error("REAL_ENTRY_LOCAL_ONLY");
 if(deployedRealPlanningRequested()){assertDeployedInvestorWeb(API_URL,"REAL");return;}
 const url=new URL(API_URL),expected=new URL(process.env.EXPO_PUBLIC_API_URL);
 if(!["http://localhost:4000","http://127.0.0.1:4000"].includes(url.origin)||
  url.href!==expected.href||url.pathname!=="/"||url.username||url.password||url.search||url.hash)
  throw Error("REAL_ENTRY_LOCAL_ONLY");
}
export async function loadRealEntrySetup(isCurrent){
 requireLocal();
 const session=await captureRealDNASession();
 if(!isCurrent())throw Error("REAL_ENTRY_CANCELLED");
 initialUploadSession=null;
 const capture=expected=>captureRealDNASession(expected||session);
 const result=await resolveRealEntrySetup({capture,loadDNA:loadServerRealInvestorContext,
  readPortfolio:()=>getRealPortfolio({broker:"ALL"}),readAccounts:getRealPortfolioAccounts,isCurrent});
 await captureRealDNASession(session);
 if(!isCurrent())throw Error("REAL_ENTRY_CANCELLED");
 if(result.status==="PORTFOLIO_REQUIRED"||result.status==="PORTFOLIO_REVIEW_REQUIRED")initialUploadSession=session;
 return result;
}
export async function shouldResumeInitialRealSetup(){
 if(!realOnboardingEnabled()||!initialUploadSession)return false;
 if(deployedRealPlanningRequested())requireLocal();
 const session=initialUploadSession;
 await captureRealDNASession(session);
 if(initialUploadSession!==session)throw Error("REAL_ENTRY_CANCELLED");
 return true;
}
export function exitRealEntrySetup(){
 initialUploadSession=null;clearRealGrant();selectProductMode("PRACTICE");
}
