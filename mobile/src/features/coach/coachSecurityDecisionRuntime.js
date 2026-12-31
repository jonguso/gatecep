// Uses the same authenticated authorities already used in REAL Goal Recovery.
// Screening is separate from approved publication and valuation authority.
import { requireRealAdvisoryContext } from "../../services/trade/brokerActionPlanStore";
import { loadCanonicalRealWealthMetrics } from "../wealth-journey/canonicalRealWealthMetricsService";
import { loadCanonicalNseQuotes } from "../../services/markets/canonicalNseQuoteService";
import { loadServerRealInvestorContext } from "../investor-dna/realDNARuntime";
import { readRealRiskConfiguration } from "../risk/realRiskConfiguration.uat01r8p31h1";
import { loadBoardScreening } from "../fundamentals/api/marketBoardScreeningApi";
import { loadPrivateAxysResearch } from "../fundamentals/api/privateAxysResearchApi";
import { API_URL } from "../../config/apiConfig";
import {createNativeAxysPrivateScreen,privateAxysScreeningAllowed} from "./nativeAxysPrivateScreen";
const nativeEnabled=()=>privateAxysScreeningAllowed({
 enabled:process.env.EXPO_PUBLIC_AXYS_PRIVATE_SCREENING==="true",
 pocEnabled:process.env.EXPO_PUBLIC_AXYS_PRIVATE_POC==="true",
 apiUrl:API_URL,webOrigin:typeof window==="undefined"?null:window.location?.origin
});
// Local-only bridge: never fall back to the board when native private mode is selected.
async function loadDecisionScreen(input){
 if(!nativeEnabled())return loadBoardScreening(input);
 const row=await loadPrivateAxysResearch(input);
 if(input.signal?.aborted||!nativeEnabled())return null;
 return createNativeAxysPrivateScreen(row,{enabled:true,symbol:input.symbol});
}
import { loadPublishedFundamental } from "../fundamentals/api/fundamentalReadApi";
import { buildResearchReadyFundamentals } from "../fundamentals/fundamentalDataEngine";
import { buildStockResearchReport } from "../research-valuation/researchReportService";
import { loadBrokerAccounts } from "../../services/brokers/brokerAccountStore";
import { runCoachPortfolioOpportunity } from "./coachPortfolioOpportunityOrchestrator";
import { runCoachSecurityDecision } from "./coachSecurityDecisionOrchestrator";

export const loadCoachSecurityDecision = input => runCoachSecurityDecision(input,{
  requireRealAdvisoryContext,loadCanonicalRealWealthMetrics,loadCanonicalNseQuotes,loadServerRealInvestorContext,
  readRealRiskConfiguration,loadPublishedFundamental,loadBoardScreening:loadDecisionScreen,loadPrivateAxysResearch,buildResearchReadyFundamentals,buildStockResearchReport
});

export const loadCoachPortfolioOpportunity = input => runCoachPortfolioOpportunity(input,{
  requireRealAdvisoryContext,loadCanonicalRealWealthMetrics,loadCanonicalNseQuotes,loadServerRealInvestorContext,
  readRealRiskConfiguration,loadPublishedFundamental,loadBoardScreening:loadDecisionScreen,buildResearchReadyFundamentals,buildStockResearchReport,loadBrokerAccounts
});
