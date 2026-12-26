import { loadCanonicalRealWealthMetrics } from "./canonicalRealWealthMetricsService";
import { buildCoachGInvestmentAdvice } from "../investment-intelligence/investmentAdvisorService";
import { loadCanonicalNseQuotes } from "../../services/markets/canonicalNseQuoteService";
import { requireRealAdvisoryContext } from "../../services/trade/brokerActionPlanStore";
import { loadPublishedFundamental } from "../fundamentals/api/fundamentalReadApi";
import { buildResearchReadyFundamentals } from "../fundamentals/fundamentalDataEngine";
import { buildStockResearchReport } from "../research-valuation/researchReportService";
import { buildRecoverySecurityEvidence } from "./goalRecoverySecurityEvidenceService";
import { mergeRecoveryMarketEvidence, screenRecoveryMarket, recoveryPortfolioIdentity } from "./goalRecoveryMarketEvidenceService";

export async function loadRecoverySecurityEvidence(expected,{sector}={}) {
  const admission=await requireRealAdvisoryContext(expected);
  const [wealth,advice,quotes]=await Promise.all([loadCanonicalRealWealthMetrics(),buildCoachGInvestmentAdvice(),loadCanonicalNseQuotes()]);
  await requireRealAdvisoryContext(admission);
  const base=buildRecoverySecurityEvidence({wealth,advice,quotes});
  if(base.status!=="AVAILABLE")return {wealth,evidence:base};
  const identity=recoveryPortfolioIdentity(wealth);
  if(!identity)throw new Error("Incomplete portfolio identity.");
  const market=await screenRecoveryMarket({wealth,quotes,sector,assertCurrent:()=>requireRealAdvisoryContext(admission),
    readPublished:async symbol=>{
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),8000);
      try{return await loadPublishedFundamental({accessToken:admission.token,symbol,signal:controller.signal});}
      finally{clearTimeout(timer);}
    },
    normalizeFundamentals:buildResearchReadyFundamentals,buildReport:buildStockResearchReport});
  await requireRealAdvisoryContext(admission);
  const current=await loadCanonicalRealWealthMetrics();
  await requireRealAdvisoryContext(admission);
  if(recoveryPortfolioIdentity(current)!==identity)throw new Error("REAL portfolio evidence changed during research.");
  return {wealth,evidence:mergeRecoveryMarketEvidence(base,market)};
}
