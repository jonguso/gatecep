// Bounded authenticated read-only scan. No fallback on failed publication reads.
import {preparePublishedRecoveryResearch,recoveryPortfolioIdentity} from "../wealth-journey/goalRecoveryMarketEvidenceService.js";
import {canonicalRows,riskLimits} from "./coachSecurityDecisionService.js";
import {mapQuestionnaireStrategy,opportunityFeeModel,opportunityQuoteCandidates,evaluateOpportunityEvidence,buildPortfolioOpportunityBasket} from "./coachPortfolioOpportunityService.js";
const authFailure=e=>[401,403].includes(Number(e?.status))||/REAL_STEP_UP_REQUIRED|REAL_DNA_SESSION_CHANGED|REAL_SESSION_CHANGED|AUTHORIZATION_EXPIRED/.test(String(e?.code??e?.message??""));

export async function runCoachPortfolioOpportunity({intent,accessToken,isCurrent=()=>true},deps){
  const {requireRealAdvisoryContext,loadCanonicalRealWealthMetrics,loadCanonicalNseQuotes,loadServerRealInvestorContext,
    readRealRiskConfiguration,loadPublishedFundamental,loadBoardScreening,buildResearchReadyFundamentals,buildStockResearchReport,loadBrokerAccounts}=deps;
  const admission=await requireRealAdvisoryContext();
  if(admission.token!==accessToken)throw Error("REAL_STEP_UP_REQUIRED");
  async function current(){
    if(!isCurrent())throw Error("REQUEST_CANCELLED");
    await requireRealAdvisoryContext(admission);
    if(!isCurrent())throw Error("REQUEST_CANCELLED");
  }
  const accountsRead=async()=>{try{return await loadBrokerAccounts();}catch{return [];}};
  await current();
  const [wealth,dna,config,quotes,accounts]=await Promise.all([loadCanonicalRealWealthMetrics(),loadServerRealInvestorContext(),readRealRiskConfiguration(),loadCanonicalNseQuotes(),accountsRead()]);
  await current();
  const snapshotIdentity=recoveryPortfolioIdentity(wealth), now=Date.now(), deadline=now+60000;
  const arg={intent,wealth,dna,config,ownerId:admission.ownerId,quotes,accounts,now};
  const profile=mapQuestionnaireStrategy(dna,admission.ownerId), cash=Number(wealth?.availableCash);
  if(!snapshotIdentity||!profile||!profile.purchaseReviewAllowed||!canonicalRows(wealth)||!riskLimits(dna,config,admission.ownerId)||
     !Number.isFinite(cash)||cash<0||(intent?.budget!==null&&(!Number.isFinite(intent?.budget)||intent.budget>cash||intent.budget<=0))){
    return {result:buildPortfolioOpportunityBasket(arg),admission};
  }
  const candidates=opportunityQuoteCandidates(quotes,now);
  // Prefer reviewing owned securities before other eligible securities.
  const owned=new Set(canonicalRows(wealth).map(h=>h.symbol));
  candidates.sort((a,b)=>Number(owned.has(b.security.symbol))-Number(owned.has(a.security.symbol))||
    a.security.symbol.localeCompare(b.security.symbol));
  const scan=candidates.slice(0,80), records=[];
  let next=0,failed=0,fatal=null;
  async function bounded(fn,symbol){
    await current();
    const ms=Math.min(8000,deadline-Date.now());
    if(ms<=0)throw Error("SCAN_DEADLINE");
    const controller=new AbortController();
    let timer;
    try{
      const result=await Promise.race([
        Promise.resolve().then(()=>fn({accessToken:admission.token,symbol,signal:controller.signal})),
        new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error("RESEARCH_TIMEOUT"));},ms);})
      ]);
      await current();
      return result;
    }finally{clearTimeout(timer);}
  }
  async function worker(){
    while(!fatal&&next<scan.length&&Date.now()<deadline){
      const candidate=scan[next++];
      try{
        await current();
        const published=await bounded(loadPublishedFundamental,candidate.security.symbol);
        if(published===null){
          const screening=await bounded(loadBoardScreening,candidate.security.symbol);
          records.push({candidate,screening,publicationAbsent:true});
        }else{
          const prepared=preparePublishedRecoveryResearch({candidate,published,quotes,now,normalizeFundamentals:buildResearchReadyFundamentals});
          records.push({candidate,prepared,publicationAbsent:false});
        }
      }catch(e){
        if(authFailure(e)||!isCurrent()||e?.message==="REQUEST_CANCELLED"){fatal=e;return;}
        failed++;
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(6,scan.length)},worker));
  if(fatal)throw fatal;
  await current();
  const evaluated=[];
  for(const r of records){
    try{
      let report=null;
      if(r.prepared?.valid){
        const peers=records.filter(x=>x!==r&&x.prepared?.valid&&x.candidate.security.sector===r.candidate.security.sector)
          .sort((a,b)=>a.candidate.security.symbol.localeCompare(b.candidate.security.symbol)).slice(0,4).map(x=>x.prepared.security);
        report=buildStockResearchReport({security:r.prepared.security,securities:[r.prepared.security,...peers],reportPolicy:{includeRawSources:false}});
      }
      const rated=evaluateOpportunityEvidence({...r,report,quotes,now:Date.now()});
      if(rated)evaluated.push(rated);
    }catch{failed++;}
  }
  // Suppress a stale result if the portfolio, questionnaire, active limits or selected fee estimate change.
  const [wealthNow,dnaNow,configNow,accountsNow]=await Promise.all([loadCanonicalRealWealthMetrics(),loadServerRealInvestorContext(),readRealRiskConfiguration(),accountsRead()]);
  await current();
  if(recoveryPortfolioIdentity(wealthNow)!==snapshotIdentity||
    Number(wealthNow.availableCash)!==cash||
    JSON.stringify(dnaNow.investorDNA)!==JSON.stringify(dna.investorDNA)||
    configNow.productMode!==config.productMode||configNow.profileCode!==config.profileCode||
    JSON.stringify(configNow.limits)!==JSON.stringify(config.limits)||
    JSON.stringify(opportunityFeeModel(accountsNow))!==JSON.stringify(opportunityFeeModel(accounts)))
    throw Error("REAL portfolio or investor risk evidence changed. Please ask again.");
  const coverage={eligible:candidates.length,reviewed:records.length,rated:evaluated.length,failed,
    partial:failed>0||records.length<candidates.length};
  const result=buildPortfolioOpportunityBasket({...arg,evaluated,coverage,now:Date.now()});
  await current();
  return {result,admission};
}
