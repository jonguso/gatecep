// Purely orchestrates provided read-only authorities; production adapter binds exact existing services.
import {preparePublishedRecoveryResearch,recoveryPortfolioIdentity} from "../wealth-journey/goalRecoveryMarketEvidenceService.js";
import {findCurrentNseSecurity} from "../../utils/nseSecurityMaster.js";
import {canonicalSecuritySymbol} from "../trading/securityIdentityService.js";
import {buildSecurityDecision,eligibleSecurityDecisionQuotes} from "./coachSecurityDecisionService.js";
import {isNativeAxysPrivateScreen,PRIVATE_AXYS_METHOD,PRIVATE_AXYS_DISCLOSURE} from "./nativeAxysPrivateScreen.js";

const identity=v=>findCurrentNseSecurity(canonicalSecuritySymbol(String(v??"").toUpperCase().replace(/\.NR$/,"")));

export async function runCoachSecurityDecision({intent,accessToken},deps){
  const {requireRealAdvisoryContext,loadCanonicalRealWealthMetrics,loadCanonicalNseQuotes,loadServerRealInvestorContext,
    readRealRiskConfiguration,loadPublishedFundamental,loadBoardScreening,loadPrivateAxysResearch,buildResearchReadyFundamentals,buildStockResearchReport}=deps;
  const admission=await requireRealAdvisoryContext();
  if(admission.token!==accessToken)throw Error("REAL_STEP_UP_REQUIRED");
  const assertCurrent=()=>requireRealAdvisoryContext(admission);
  const security=identity(intent?.symbol);
  if(!security)throw Error("Unknown NSE security.");
  const [wealth,dna,config,quotes]=await Promise.all([loadCanonicalRealWealthMetrics(),loadServerRealInvestorContext(),readRealRiskConfiguration(),loadCanonicalNseQuotes()]);
  await assertCurrent();
  const snapshotIdentity=recoveryPortfolioIdentity(wealth);
  const now=Date.now();
  const eligible=eligibleSecurityDecisionQuotes(quotes,security,now);
  const target=eligible.find(x=>x.security.symbol===security.symbol);
  async function readOne(candidate){
    await assertCurrent();
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    let published;
    try{published=await loadPublishedFundamental({accessToken:admission.token,symbol:candidate.security.symbol,signal:controller.signal});}
    finally{clearTimeout(timer);}
    await assertCurrent();
    if(published===null)return {valid:false,reason:"PUBLICATION_NOT_FOUND"};
    return preparePublishedRecoveryResearch({candidate,published,quotes,now,normalizeFundamentals:buildResearchReadyFundamentals});
  }
  let prepared=null,report=null;
  if(target&&!["ETF","REIT"].includes(security.sector)){
    prepared=await readOne(target);
    if(prepared.valid){
      // A bounded set of same-sector, separately verified publications only.
      // Missing peers are omitted, not replaced with hard-coded screening metrics.
      const peers=await Promise.allSettled(eligible.filter(x=>x!==target).slice(0,4).map(readOne));
      await assertCurrent();
      if(peers.some(x=>x.status==="rejected"&&[401,403].includes(Number(x.reason?.status))))throw Error("Research authorization expired.");
      const verified=peers.filter(x=>x.status==="fulfilled"&&x.value.valid).map(x=>x.value.security);
      report=buildStockResearchReport({security:prepared.security,securities:[prepared.security,...verified],reportPolicy:{includeRawSources:false}});
    }
  }
  // A separate AIB-AXYS screen is allowed only when no approved publication exists.
  // Never substitute it for contradictory or unusable approved issuer evidence.
  let screening=null;
  if(!["ETF","REIT"].includes(security.sector)&&!prepared?.valid&&typeof loadBoardScreening==="function"){
    await assertCurrent();
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    try{
      const s=await loadBoardScreening({accessToken:admission.token,symbol:security.symbol,signal:controller.signal});
      if(s?.symbol===security.symbol&&(s.scope==="SCREENING_ONLY"||isNativeAxysPrivateScreen(s))&&s.ratingEligible===false)
        screening=s;
    }catch(error){if([401,403].includes(error?.status))throw error;}
    finally{clearTimeout(timer);}
    await assertCurrent();
  }
  // Private AXYS display stays separate from the explicitly admitted private screen.
  let privateResearch=null;
  if(typeof loadPrivateAxysResearch==="function"&& !["ETF","REIT"].includes(security.sector)){
    await assertCurrent();
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    try{
      const r=await loadPrivateAxysResearch({accessToken:admission.token,symbol:security.symbol,signal:controller.signal});
      if(!controller.signal.aborted&&r?.symbol===security.symbol&&r.scope==="PRIVATE_POC"&&r.source==="AIB-AXYS"&&
         r.ratingEligible===false&&r.valuationEligible===false&&r.approvedFiling===false)privateResearch=r;
    }catch{}finally{clearTimeout(timer);}
    await assertCurrent();
  }
  // Same owner/grant, unchanged canonical holdings, DNA and risk limits before exposing any result.
  await assertCurrent();
  const [current,dnaNow,configNow]=await Promise.all([loadCanonicalRealWealthMetrics(),loadServerRealInvestorContext(),readRealRiskConfiguration()]);
  await assertCurrent();
  if(!snapshotIdentity||recoveryPortfolioIdentity(current)!==snapshotIdentity||
     JSON.stringify(dna.investorDNA)!==JSON.stringify(dnaNow.investorDNA)||
     config.profileCode!==configNow.profileCode||JSON.stringify(config.limits)!==JSON.stringify(configNow.limits))
    throw Error("REAL portfolio or investor risk evidence changed. Please ask again.");
  const result=buildSecurityDecision({intent,prepared,report,quotes,wealth,dna,config,ownerId:admission.ownerId,now,researchStatus:prepared?.reason??null,screening});
  await assertCurrent();
  if(result.brokerResearch){
    result.answer=(result.brokerResearch.method===PRIVATE_AXYS_METHOD?PRIVATE_AXYS_DISCLOSURE+" ":"AIB-AXYS research-based screen (limited confidence; not an approved filing). ")+result.answer;
  }
  if(screening&&result.recommendation==="NOT RATED"&&!result.brokerResearch){
    result.answer+=" "+(screening.source==="AIB-AXYS"?"AIB-AXYS screening data"+(screening.sourceNoteDate?" (source note "+screening.sourceNoteDate+")":""):"NSE board screening data")+" is available, but "+(screening.inputDateStatus==="DATED"?"the financial reporting period is not verified.":"the financial input dates or reporting period are not verified.");
  }
  if(privateResearch){
    result.evidence=[...(result.evidence??[]),"Private AXYS note "+privateResearch.sourceNoteDate+
      " available in Security analysis. Trailing reported figures; period unverified. "+(result.brokerResearch?.method===PRIVATE_AXYS_METHOD?"Used only for the private hypothetical screen.":"Not used for this rating or basket;")+" verified NSE price and existing research gates remain authoritative."];
    result.privateResearchAvailable=true;
  }
  return {result,admission};
}
