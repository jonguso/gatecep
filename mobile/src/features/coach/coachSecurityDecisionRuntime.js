// Uses the same authenticated authorities already used in REAL Goal Recovery.
// No new API, provider, persistence or transaction execution.
import { requireRealAdvisoryContext } from "../../services/trade/brokerActionPlanStore";
import { loadCanonicalRealWealthMetrics } from "../wealth-journey/canonicalRealWealthMetricsService";
import { loadCanonicalNseQuotes } from "../../services/markets/canonicalNseQuoteService";
import { loadServerRealInvestorContext } from "../investor-dna/realDNARuntime";
import { readRealRiskConfiguration } from "../risk/realRiskConfiguration.uat01r8p31h1";
import { loadPublishedFundamental } from "../fundamentals/api/fundamentalReadApi";
import { buildResearchReadyFundamentals } from "../fundamentals/fundamentalDataEngine";
import { buildStockResearchReport } from "../research-valuation/researchReportService";
import { runCoachSecurityDecision } from "./coachSecurityDecisionOrchestrator";

export const loadCoachSecurityDecision = input => runCoachSecurityDecision(input,{
  requireRealAdvisoryContext,loadCanonicalRealWealthMetrics,loadCanonicalNseQuotes,loadServerRealInvestorContext,
  readRealRiskConfiguration,loadPublishedFundamental,buildResearchReadyFundamentals,buildStockResearchReport
});
