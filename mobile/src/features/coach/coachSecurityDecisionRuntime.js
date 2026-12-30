// Uses the same authenticated authorities already used in REAL Goal Recovery.
// Screening is separate from approved publication and valuation authority.
import { requireRealAdvisoryContext } from "../../services/trade/brokerActionPlanStore";
import { loadCanonicalRealWealthMetrics } from "../wealth-journey/canonicalRealWealthMetricsService";
import { loadCanonicalNseQuotes } from "../../services/markets/canonicalNseQuoteService";
import { loadServerRealInvestorContext } from "../investor-dna/realDNARuntime";
import { readRealRiskConfiguration } from "../risk/realRiskConfiguration.uat01r8p31h1";
import { loadBoardScreening } from "../fundamentals/api/marketBoardScreeningApi";
import { loadPublishedFundamental } from "../fundamentals/api/fundamentalReadApi";
import { buildResearchReadyFundamentals } from "../fundamentals/fundamentalDataEngine";
import { buildStockResearchReport } from "../research-valuation/researchReportService";
import { loadBrokerAccounts } from "../../services/brokers/brokerAccountStore";
import { runCoachPortfolioOpportunity } from "./coachPortfolioOpportunityOrchestrator";
import { runCoachSecurityDecision } from "./coachSecurityDecisionOrchestrator";

export const loadCoachSecurityDecision = input => runCoachSecurityDecision(input,{
  requireRealAdvisoryContext,loadCanonicalRealWealthMetrics,loadCanonicalNseQuotes,loadServerRealInvestorContext,
  readRealRiskConfiguration,loadPublishedFundamental,loadBoardScreening,buildResearchReadyFundamentals,buildStockResearchReport
});

export const loadCoachPortfolioOpportunity = input => runCoachPortfolioOpportunity(input,{
  requireRealAdvisoryContext,loadCanonicalRealWealthMetrics,loadCanonicalNseQuotes,loadServerRealInvestorContext,
  readRealRiskConfiguration,loadPublishedFundamental,loadBoardScreening,buildResearchReadyFundamentals,buildStockResearchReport,loadBrokerAccounts
});
