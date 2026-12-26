// Purely orchestrates provided read-only authorities; production adapter binds exact existing services.
import {preparePublishedRecoveryResearch,recoveryPortfolioIdentity} from "../wealth-journey/goalRecoveryMarketEvidenceService.js";
import {findCurrentNseSecurity} from "../../utils/nseSecurityMaster.js";
import {canonicalSecuritySymbol} from "../trading/securityIdentityService.js";
import {buildSecurityDecision} from "./coachSecurityDecisionService.js";

const identity=v=>findCurrentNseSecurity(canonicalSecuritySymbol(String(v??"").toUpperCase().replace(/\.NR$/,"")));
const day=86400000;
function candidates(quotes,security,now){
  if(quotes?.valuationEligible!==true||!["EOD","STALE"].includes(quotes.status)||quotes.error||!Array.isArray(quotes.quotes))return [];
  const date=Date.parse(quotes.marketDate);
  if(!Number.isFinite(date)||date>now||now-date>7*day)return [];
  const grouped=new Map(),duplicates=new Set();
  for(const q of quotes.quotes){
    const s=identity(q?.symbol);
    if(!s||s.sector!==security.sector)continue;
    if(grouped.has(s.symbol))duplicates.add(s.symbol);
    grouped.set(s.symbol,{security:s,quote:q});
  }
  return [...grouped.values()].filter(({security:s,quote:q})=>{
    const t=Date.parse(q.quotedAt);
    return !duplicates.has(s.symbol)&&Number(q.price)>0&&Number.isFinite(Number(q.price))&&Number.isFinite(t)&&t<=now+300000&&t>=date-day;
  }).sort((a,b)=>a.security.symbol.localeCompare(b.security.symbol));
}

export async function runCoachSecurityDecision({intent,accessToken},deps){
  const {requireRealAdvisoryContext,loadCanonicalRealWealthMetrics,loadCanonicalNseQuotes,loadServerRealInvestorContext,
    readRealRiskConfiguration,loadPublishedFundamental,buildResearchReadyFundamentals,buildStockResearchReport}=deps;
  const admission=await requireRealAdvisoryContext();
  if(admission.token!==accessToken)throw Error("REAL_STEP_UP_REQUIRED");
  const assertCurrent=()=>requireRealAdvisoryContext(admission);
  const security=identity(intent?.symbol);
  if(!security)throw Error("Unknown NSE security.");
  const [wealth,dna,config,quotes]=await Promise.all([loadCanonicalRealWealthMetrics(),loadServerRealInvestorContext(),readRealRiskConfiguration(),loadCanonicalNseQuotes()]);
  await assertCurrent();
  const snapshotIdentity=recoveryPortfolioIdentity(wealth);
  const now=Date.now();
  const eligible=candidates(quotes,security,now);
  const target=eligible.find(x=>x.security.symbol===security.symbol);
  async function readOne(candidate){
    await assertCurrent();
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    let published;
    try{published=await loadPublishedFundamental({accessToken:admission.token,symbol:candidate.security.symbol,signal:controller.signal});}
    finally{clearTimeout(timer);}
    await assertCurrent();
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
  // Same owner/grant, unchanged canonical holdings, DNA and risk limits before exposing any result.
  await assertCurrent();
  const [current,dnaNow,configNow]=await Promise.all([loadCanonicalRealWealthMetrics(),loadServerRealInvestorContext(),readRealRiskConfiguration()]);
  await assertCurrent();
  if(!snapshotIdentity||recoveryPortfolioIdentity(current)!==snapshotIdentity||
     JSON.stringify(dna.investorDNA)!==JSON.stringify(dnaNow.investorDNA)||
     config.profileCode!==configNow.profileCode||JSON.stringify(config.limits)!==JSON.stringify(configNow.limits))
    throw Error("REAL portfolio or investor risk evidence changed. Please ask again.");
  const result=buildSecurityDecision({intent,prepared,report,quotes,wealth,dna,config,ownerId:admission.ownerId});
  await assertCurrent();
  return {result,admission};
}
