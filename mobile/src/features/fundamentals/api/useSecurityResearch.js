import {useCallback,useState} from "react";
import {useFocusEffect} from "expo-router";
import {loadPublishedFundamental} from "./fundamentalReadApi";
import {loadBoardScreening} from "./marketBoardScreeningApi";
import {loadPrivateAxysResearch} from "./privateAxysResearchApi";
import {resolveSecurityResearch} from "./securityResearchPresentation";
import {canonicalSecuritySymbol} from "../../trading/securityIdentityService";
import {findCurrentNseSecurity} from "../../../utils/nseSecurityMaster";

// Both company and security screens use the same endpoints and product context.
// Research never reads a portfolio, changes a publication, or issues a rating.
export function useSecurityResearch({context, accessToken, targetSymbol}) {
  const unlocked = ["REAL","PRACTICE"].includes(context.scope);
  const researchSymbol = findCurrentNseSecurity(canonicalSecuritySymbol(targetSymbol))?.symbol ?? null;
  const [research,setResearch] = useState(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    setResearch(null);
    if (unlocked && accessToken && researchSymbol && context.isCurrent(accessToken)) {
      Promise.allSettled([
        loadPublishedFundamental({accessToken,symbol:researchSymbol,signal:controller.signal}),
        loadBoardScreening({accessToken,symbol:researchSymbol,signal:controller.signal}),
        ...(context.scope==="REAL"?[loadPrivateAxysResearch({accessToken,symbol:researchSymbol,signal:controller.signal})]:[])
      ]).then(([publication,board,privateResult]) => {
        clearTimeout(timer);
        if (!active || !context.isCurrent(accessToken)) return;
        setResearch({accessToken,symbol:researchSymbol,key:context.key,...resolveSecurityResearch(researchSymbol,publication,board),privateResearch:context.scope==="REAL"&&!controller.signal.aborted&&![publication,board].some(r=>r.status==="rejected"&&[401,403].includes(Number(r.reason?.status)))&&privateResult?.status==="fulfilled"?privateResult.value:null});
      });
    }
    return () => { active=false; clearTimeout(timer); controller.abort(); };
  }, [accessToken,researchSymbol,context.key,unlocked]));
  const currentResearch = unlocked && context.isCurrent(accessToken) && research?.accessToken === accessToken &&
    research?.symbol === researchSymbol && research?.key === context.key ? research : null;
  return {researchSymbol,currentResearch,publication:currentResearch?.publication ?? null,screening:currentResearch?.screening ?? null,privateResearch:context.scope==="REAL"?currentResearch?.privateResearch??null:null};
}
