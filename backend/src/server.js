
// REAL-RECOVERY-22B5-A — canonical REAL grant enforcement.
import { authRequired } from "./middleware/authRequired.js";
import {
  realProductionGrantRequired
} from "./middleware/realProductionGrant.r22b4.js";
import {
  classifyRealRequestPath
} from "./middleware/realRoutePolicy.j4b2r28b2i.js";

import express from "express";
import { createAdditionalRealReadHold } from "./middleware/additionalRealReadHold.j4b2r28b2kr8.js";
import { createRealMfaMountHold } from "./modules/auth/realMfaMountHold.r14ap3.js";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";
import dotenv from "dotenv";
import authRoutes from "./modules/auth/auth.routes.js";
import {
  createRealSubscriptionAdminIntegration
} from "./modules/auth/realSubscriptionAdmin.integration.uat01j3.js";
import {
  createRealSubscriptionStatusRouter
} from "./modules/auth/realSubscriptionStatus.p9h29f.candidate.js";
import { pool } from "./database/db.js";
import { assertAccountContactSchemaReady } from "./modules/users/accountContactSchema.readiness.js";
import { findUserById } from "./modules/users/users.repository.js";
import { createGatecepRegistrationMfa } from "./modules/auth/registrationMfa.composition.js";
import { createRegistrationMfaProviders } from "./modules/auth/registrationMfa.providers.js";
import { createRegistrationMfaRedisComposition } from "./modules/auth/registrationMfa.redisComposition.js";
import { getRedisClient } from "./cache/redisClient.js";

import usersRoutes from "./modules/users/users.routes.js";
import adminRoutes from "./modules/admin/admin.routes.js";
import investorDNARoutes from "./modules/investor-dna/investorDNA.routes.js";
import { getRealGoals, postRealGoal } from "./modules/investor-goals/realGoals.controller.js";
import { getRealDNA, postRealDNA } from "./modules/investor-dna/realDNA.controller.js";
import portfolioRoutes from "./modules/portfolio/portfolio.routes.js";
import cashRoutes from "./modules/cash/cash.routes.js";
import brokerLinksRoutes from "./modules/broker-links/brokerLinks.routes.js";
import performanceRoutes from "./modules/performance/performance.routes.js";
import { createRealValuationHistoryWorker, createRealValuationHistoryReadHandler } from "./modules/portfolio-history/realValuationHistory.mjs";
import { REAL_OPERATIONAL_EVIDENCE_PATH, createRealOperationalEvidenceReadHandler } from "./modules/portfolio/realOperationalEvidence.mjs";
import coachRoutes from "./modules/coach/coach.routes.js";
import eventsRouter from "./modules/events/events.routes.js";
import notificationsRouter from "./modules/notifications/notifications.routes.js";
import intelligenceRouter from "./modules/intelligence/intelligence.routes.js";
import dividendRouter from "./modules/dividends/dividend.routes.js";
import timelineRouter from "./modules/timeline/timeline.routes.js";
import brokerSyncRoutes from "./modules/broker-adapters/brokerSync.routes.js";
import transactionRoutes from "./modules/transactions/transaction.routes.js";
import marketIntelligenceRoutes from "./modules/market-intelligence/marketIntelligence.routes.js";
import marketCacheRoutes from "./modules/market-cache/marketCache.routes.js";
import { getMarketCache, refreshMarketCache } from "./modules/market-cache/marketCache.service.js";
import { startMarketCacheScheduler } from "./modules/market-cache/marketCache.scheduler.js";
import { collectVerifiedEodIfDue } from "./modules/market-cache/marketEodCollector.service.js";
import { registerMarketCacheSocket } from "./modules/market-cache/marketCache.socket.js";
import { registerLivePortfolioSocket } from "./modules/live-portfolio/livePortfolio.socket.js";
import livePortfolioRoutes from "./modules/live-portfolio/livePortfolio.routes.js";
import portfolioHealthRoutes from "./modules/portfolio-health/portfolioHealth.routes.js";
import diagnosticsRoutes from "./modules/diagnostics/diagnostics.routes.js";
import investorProfileRoutes from "./modules/investor-profile/investorProfile.routes.js";
import userProfileRoutes from "./modules/user-profile/userProfile.routes.js";
import verifiedNewsRoutes from "./modules/verified-news/verifiedNews.routes.js";
import fundamentalEvidenceRoutes from "./modules/fundamental-evidence/fundamentalEvidence.routes.js";
import fundamentalReadRoutes from "./modules/fundamental-evidence/fundamentalRead.routes.js";
import { startVerifiedNewsScheduler } from "./modules/verified-news/verifiedNews.scheduler.js";
import { startRedis } from "./cache/redisClient.js";
import { unregisterSocket } from "./modules/live-portfolio/livePortfolio.registry.js";

import brokerLinkRoutes from "./routes/broker/brokerLink.routes.js";
import brokerReportRoutes from "./routes/broker/brokerReportImport.routes.js";
import brokerPortfolioRoutes from "./routes/broker/brokerPortfolio.routes.js";
import brokerHeatmapRoutes from "./routes/broker/brokerHeatmap.routes.js";

import brokerMirrorScoreRoutes from "./routes/coachg/brokerMirrorScore.routes.js";
import brokerMirrorRebalanceRoutes from "./routes/coachg/brokerMirrorRebalance.routes.js";
import investmentPlannerRoutes from "./routes/coachg/investmentPlanner.routes.js";
import generatePortfolioRoutes from "./routes/coachg/generatePortfolio.routes.js";
import goalTrackerRoutes from "./routes/coachg/goalTracker.routes.js";
import stressTestRoutes from "./routes/coachg/stressTest.routes.js";
import starterBasketRoutes from "./routes/coachg/starterBasket.routes.js";
import newInvestorPlanRoutes from "./routes/coachg/newInvestorPlan.routes.js";

dotenv.config();

function requiredJwtSecret() {
  const secret = process.env.JWT_SECRET;

  if (
    typeof secret !== "string" ||
    secret.length < 32 ||
    secret === "dev-access-secret"
  ) {
    throw new Error("JWT_SECRET_CONFIGURATION_INVALID");
  }

  return secret;
}

requiredJwtSecret();

// REAL-J4B1: fail-closed production activation interlock.
// REAL remains disabled until schema readiness and complete
// authorization coverage are independently verified.
function localRealUatAuthorized() {
  const env = process.env;

  return (
    env.REAL_LOCAL_UAT_ENABLED === "true" &&
    env.NODE_ENV === "development" &&
    env.UAT_RELEASE === "HOLD" &&
    env.RAILWAY_ENVIRONMENT == null &&
    env.RAILWAY_PROJECT_ID == null &&
    env.VERCEL == null &&
    env.CI !== "true"
  );
}

function deployedRealUatAuthorized() {
  const env = process.env;

  const projectId = env.RAILWAY_PROJECT_ID;
  const environmentId = env.RAILWAY_ENVIRONMENT_ID;

  return (
    env.REAL_DEPLOYED_UAT_ENABLED === "true" &&
    env.REAL_LOCAL_UAT_ENABLED === "false" &&
    env.NODE_ENV === "production" &&
    env.UAT_RELEASE === "AUTHORIZED" &&
    env.VERCEL == null &&
    typeof projectId === "string" &&
    projectId.trim().length > 0 &&
    typeof environmentId === "string" &&
    environmentId.trim().length > 0 &&
    projectId === env.GATECEP_UAT_PROJECT_ID &&
    environmentId === env.GATECEP_UAT_ENVIRONMENT_ID
  );
}

// Independent opt-in for prospective observations and their protected read.
// No new privilege is granted by the flag; existing REAL authorization applies.
function deployedHistoricalEvidenceAuthorized() {
  return process.env.REAL_HISTORICAL_EVIDENCE_ENABLED === "true" &&
    process.env.REAL_ACCESS_ENABLED === "true" &&
    deployedRealUatAuthorized();
}

function realUatActivationAuthorized() {
  return (
    localRealUatAuthorized() ||
    deployedRealUatAuthorized()
  );
}

function enforceRealActivationHold() {
  if (
    process.env.REAL_ACCESS_ENABLED === "true" &&
    !realUatActivationAuthorized()
  ) {
    throw new Error(
      "REAL_ACCESS_ACTIVATION_BLOCKED_UAT_HOLD"
    );
  }
}

enforceRealActivationHold();

// MFA-12L8D: opt-in live registration MFA. Never enable without verified
// Resend/Twilio configuration, database schema, and end-to-end UAT.
// Disabled by default. This setup does not send OTPs or query PostgreSQL.
function installConfiguredRegistrationMfa() {
  if (process.env.REGISTRATION_MFA_ENABLED !== "true") {
    console.log("Registration MFA routes disabled (UAT HOLD)");
    return;
  }
  const providers = createRegistrationMfaProviders({ config: process.env });
  const redis = getRedisClient();
  const limiter = createRegistrationMfaRedisComposition({ redis });
  const integration = createGatecepRegistrationMfa({
    pool,
    loadUser: findUserById,
    ...providers,
    credentialSecret: process.env.REGISTRATION_CREDENTIAL_SECRET,
    otpSecret: process.env.OTP_SECRET,
    fingerprintSecret: process.env.OTP_FINGERPRINT_SECRET
  });
  limiter.install({ router: authRoutes, integration });
  console.log("Registration MFA routes installed (explicitly enabled)");
}
installConfiguredRegistrationMfa();



const app = express();
const PORT = process.env.PORT || 4000;

const allowedOrigins = String(process.env.CORS_ORIGIN || "*")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins.includes("*") ? "*" : allowedOrigins,
    credentials: true
  })
);


app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

app.get("/", (req, res) => {
  res.json({ ok: true, app: "gatecep-backend" });
});

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "gatecep-backend" });
});

// Canonical mobile compatibility route. The same cache is also available at
// /market-cache/prices; this alias prevents the two clients from drifting.
app.get("/prices", (req, res) => {
  res.json({ ok: true, ...getMarketCache() });
});


/*
 * Broker mirror / portfolio routes
 */
// NAV-REAL-08F9Y2B2A
// Superseded by canonical REAL route classification
// and production session-bound grant enforcement.
// Original HOLD implementation retained in Git history.

/* J4-B2R28B-2K-R8: ADDITIONAL REAL READ HOLD */
createRealMfaMountHold().install(app);
// Additional REAL read HOLD superseded by canonical REAL grant boundary.

// REAL-RECOVERY-22B5-A
// Global REAL security boundary.
// Existing HOLD middleware remains unchanged.

app.use((req, res, next) => {
  if (req.path === "/portfolio-performance/valuations" || req.path === REAL_OPERATIONAL_EVIDENCE_PATH) res.set("Cache-Control", "no-store");
  const classification =
    classifyRealRequestPath(req.path);

  if (classification === "OTHER") {
    return next();
  }

  if (classification === "UNRESOLVED") {
    return res.status(503).json({
      ok: false,
      code: "REAL_ROUTE_CLASSIFICATION_PENDING"
    });
  }

  if (classification !== "REAL") {
    return res.status(503).json({
      ok: false,
      code: "REAL_ROUTE_POLICY_INVALID"
    });
  }

  // REAL access is never permitted through this
  // local-UAT path without both explicit flags.
  if (
    process.env.REAL_ACCESS_ENABLED !== "true" ||
    !realUatActivationAuthorized()
  ) {
    return res.status(503).json({
      ok: false,
      code: "REAL_LOCAL_UAT_NOT_AUTHORIZED"
    });
  }

  // Initial UAT permits only the two existing
  // REAL dashboard reads.
  const dashboardReadAllowed =
    req.method === "GET" &&
    (
      req.path === "/user-portfolio" ||
      req.path === "/user-portfolio/accounts" ||
      req.path === REAL_OPERATIONAL_EVIDENCE_PATH ||
      req.path === "/user-cash"
    );

  // Additional exact routes for deployed upload UAT.
  // Existing authentication and REAL grant checks remain mandatory.
  const deployedUploadAllowed =
    deployedRealUatAuthorized() &&
    (
      (
        req.method === "GET" &&
        (
          req.path === "/user-brokers" ||
          req.path === "/transactions/history"
        )
      ) ||
      (
        req.method === "POST" &&
        (
          req.path === "/user-brokers" ||
          req.path === "/transactions/history/authority" ||
          req.path === "/transactions/history"
        )
      ) ||
      (
        req.method === "PUT" &&
        req.path === "/user-portfolio/authoritative-snapshot"
      )
    );

  // Narrow authenticated read allowance for local UAT.
  const localBrokerHistoryReadAllowed =
    localRealUatAuthorized() &&
    req.method === "GET" &&
    (
      req.path === "/user-brokers" ||
      req.path === "/transactions/history"
    );

  // Local UAT ONLY: exact goal details, not portfolio writes or deployed activation.
  const localRealGoalsAllowed =
    localRealUatAuthorized() &&
    process.env.REAL_DEPLOYED_UAT_ENABLED === "false" &&
    process.env.REAL_LOCAL_GOALS_ENABLED === "true" &&
    req.path === "/real-goals" &&
    (req.method === "GET" || req.method === "POST");

  // Local UAT ONLY: confirmed initial REAL DNA, never a Practice or portfolio writer.
  const localRealDNAAllowed =
    localRealUatAuthorized() &&
    process.env.REAL_DEPLOYED_UAT_ENABLED === "false" &&
    process.env.REAL_LOCAL_DNA_ENABLED === "true" &&
    req.path === "/real-investor-dna" &&
    (req.method === "GET" || req.method === "POST");

  // Local first-portfolio UAT: exact existing verified writers only.
  // The optional existing canonical history import shares the same guard.
  // No direct holdings, cash, order or unrelated write is opened.
  const localRealUploadAllowed =
    localRealUatAuthorized() &&
    process.env.REAL_DEPLOYED_UAT_ENABLED === "false" &&
    process.env.REAL_LOCAL_UPLOAD_ENABLED === "true" &&
    process.env.RAILWAY_ENVIRONMENT_ID == null &&
    process.env.PGHOST === "::1" &&
    process.env.PGPORT === "5432" &&
    process.env.PGDATABASE === "gatecep_trader" &&
    !process.env.PGSERVICE && !process.env.PGSERVICEFILE && !process.env.PGHOSTADDR &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(process.env.REAL_LOCAL_UPLOAD_OWNER_ID || "") &&
    pool.options?.host === "::1" && Number(pool.options.port) === 5432 &&
    pool.options.database === "gatecep_trader" && !pool.options.connectionString &&
    (
      (req.method === "POST" && (
        req.path === "/user-brokers" ||
        req.path === "/transactions/history/authority" ||
        req.path === "/transactions/history"
      )) ||
      (req.method === "PUT" && req.path === "/user-portfolio/authoritative-snapshot")
    );

  // Deployed planning is a separate, default-off authorization. Existing
  // authentication and the session-bound production REAL grant still apply.
  const deployedRealPlanningAllowed =
    deployedRealUatAuthorized() &&
    process.env.REAL_DEPLOYED_PLANNING_ENABLED === "true" &&
    (req.path === "/real-goals" || req.path === "/real-investor-dna") &&
    (req.method === "GET" || req.method === "POST");

  // Exact read-only REAL Coach G ask; never opens another Coach route or bypasses the grant.
  const deployedRealCoachAskAllowed =
    deployedRealUatAuthorized() &&
    req.method === "POST" && req.path === "/coach/ask";

  const deployedRealValuationReadAllowed =
    deployedHistoricalEvidenceAuthorized() &&
    req.method === "GET" && req.path === "/portfolio-performance/valuations";

  const allowed =
    deployedRealCoachAskAllowed ||
    deployedRealValuationReadAllowed ||
    dashboardReadAllowed ||
    deployedUploadAllowed ||
    localBrokerHistoryReadAllowed ||
    localRealGoalsAllowed ||
    localRealDNAAllowed ||
    localRealUploadAllowed ||
    deployedRealPlanningAllowed;

  if (!allowed) {
    return res.status(503).json({
      ok: false,
      code: "REAL_LOCAL_UAT_ROUTE_HELD"
    });
  }

  return authRequired(req, res, error => {
    if (error) {
      return next(error);
    }

    return realProductionGrantRequired(
      req,
      res,
      localRealUploadAllowed ? () => {
        const owner = process.env.REAL_LOCAL_UPLOAD_OWNER_ID;
        const session = req.authSession;
        const access = req.realAccess;
        if (
          req.user?.id !== owner || req.user?.role !== "USER" ||
          req.user?.status !== "ACTIVE" || !session?.id ||
          session.userId !== owner || access?.scope !== "REAL_INVESTOR" ||
          access.userId !== owner || access.sessionId !== session.id
        ) {
          return res.status(403).json({
            ok: false,
            code: "REAL_LOCAL_UPLOAD_OWNER_REQUIRED"
          });
        }
        return next();
      } : next
    );
  });
});

// Exact REAL read, after the canonical authorization boundary. No request-triggered writer.
app.get(REAL_OPERATIONAL_EVIDENCE_PATH, createRealOperationalEvidenceReadHandler({
  pool, enabled: () => process.env.REAL_ACCESS_ENABLED === "true" && realUatActivationAuthorized()
}));
app.use("/user-portfolio", portfolioRoutes);
app.use("/user-cash", cashRoutes);
app.use("/user-brokers", brokerLinksRoutes);
// The global REAL boundary above authenticates both the bearer and real grant.
app.get("/portfolio-performance/valuations", createRealValuationHistoryReadHandler({
  pool, enabled: deployedHistoricalEvidenceAuthorized
}));
app.use("/portfolio-performance", performanceRoutes);
app.use("/coach", coachRoutes);
app.use("/events", eventsRouter);
app.use("/notifications", notificationsRouter);
app.use("/intelligence", intelligenceRouter);
app.use("/dividends", dividendRouter);
app.use("/timeline", timelineRouter);
app.use("/broker-adapters", brokerSyncRoutes);
app.use("/transactions", transactionRoutes);
app.use("/market-intelligence", marketIntelligenceRoutes);
app.use("/market-cache", marketCacheRoutes);
app.use("/live-portfolio", livePortfolioRoutes);
app.use("/portfolio-health", portfolioHealthRoutes);
app.use("/diagnostics", diagnosticsRoutes);
app.use("/investor-profile", investorProfileRoutes);
app.use("/investor-dna", investorDNARoutes);
// These exact routes are after the global authenticated REAL grant boundary.
app.get("/real-goals", getRealGoals);
app.post("/real-goals", postRealGoal);
app.get("/real-investor-dna", getRealDNA);
app.post("/real-investor-dna", postRealDNA);
app.use("/user-profile", userProfileRoutes);
app.use("/verified-news", verifiedNewsRoutes);
app.use("/fundamental-evidence", fundamentalEvidenceRoutes);
app.use("/fundamentals", fundamentalReadRoutes);

app.use("/coach-g/broker-link", brokerLinkRoutes);
app.use("/broker-reports", brokerReportRoutes);
app.use("/broker-portfolio", brokerPortfolioRoutes);
app.use("/broker-heatmap", brokerHeatmapRoutes);

/*
 * Coach G / advisory routes
 */
app.use("/broker-mirror-score", brokerMirrorScoreRoutes);
app.use("/broker-mirror-rebalance", brokerMirrorRebalanceRoutes);
app.use("/investment-planner", investmentPlannerRoutes);
app.use("/generate-portfolio", generatePortfolioRoutes);
app.use("/goal-tracker", goalTrackerRoutes);
app.use("/stress-test", stressTestRoutes);
app.use("/starter-basket", starterBasketRoutes);
app.use("/new-investor-plan", newInvestorPlanRoutes);


app.use(
  "/subscriptions",
  createRealSubscriptionStatusRouter({
    pool,
    authRequired
  })
);
app.use("/auth", authRoutes);
app.use("/users", usersRoutes);
app.use("/admin", adminRoutes);

// R6N: subscription administration is disabled by default.
// This gate is independent of investor REAL entry.
if (process.env.REAL_SUBSCRIPTION_ADMIN_ENABLED === "true") {
  app.use(
    "/admin/real-subscriptions",
    createRealSubscriptionAdminIntegration()
  );
}


app.use((req, res) => {
  res.status(404).json({
    ok: false,
    error: "Route not found",
    method: req.method,
    path: req.originalUrl
  });
});

app.use((error, req, res, next) => {
  res.status(500).json({
    ok: false,
    error: "INTERNAL_ERROR"
  });
});

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: allowedOrigins.includes("*") ? "*" : allowedOrigins,
    credentials: true
  }
});

registerMarketCacheSocket(io);

registerLivePortfolioSocket(io);

io.on("connection", (socket) => {
  // REAL-AUTH-07K-A2-R2:
  // Client-supplied identities must never register REAL investors.
  // REAL portfolio socket delivery remains disabled.
  console.log("Socket connected:", socket.id);

  socket.on("disconnect", () => {
    console.log("Socket disconnected:", socket.id);
   unregisterSocket(socket.id);
  });
});

async function startGatecepServer() {
  const registrationMfaEnabled =
    process.env.REGISTRATION_MFA_ENABLED === "true";

  const accountContactEditEnabled =
    process.env.ACCOUNT_CONTACT_EDIT_ENABLED === "true";

  // Do not expose enabled contact-management features
  // against a database missing canonical phone uniqueness.
  // This is a catalog inspection, never a migration.
  if (
    registrationMfaEnabled ||
    accountContactEditEnabled
  ) {
    await assertAccountContactSchemaReady({ pool });

    console.log(
      "Account contact schema readiness: PASS"
    );
  }

  if (registrationMfaEnabled) {
    const redis = await startRedis();

    if (!redis || redis.status !== "ready") {
      throw new Error("REGISTRATION_MFA_REDIS_NOT_READY");
    }
  }

  // Explicit loopback binding for local REAL UAT.
  // Normal startup retains its existing binding.
  const localRealUat =
    process.env.REAL_ACCESS_ENABLED === "true" &&
    localRealUatAuthorized();

  const deployedRealUat =
    process.env.REAL_ACCESS_ENABLED === "true" &&
    deployedRealUatAuthorized();

  const onListening = () => {
    console.log(`Gatecep backend running on ${PORT}`);

    if (!registrationMfaEnabled) {
      void startRedis();
    }

    if (localRealUat) {
      console.log("Local REAL UAT: news scheduler held");

      // Automatic EOD collection is explicitly opt-in for local REAL UAT.
      // Starting the scheduler may collect and publish prices when due.
      if (process.env.REAL_UAT_EOD_COLLECTION_ENABLED === "true") {
        const schedulerStatus = startMarketCacheScheduler();
        console.log(
          `Local REAL UAT market scheduler: running=${schedulerStatus.running}, interval=${schedulerStatus.intervalMs}ms`
        );
      } else {
        console.log(
          "Local REAL UAT: automatic market collection held"
        );

        void refreshMarketCache()
          .then((result) => {
            console.log(
              `Local REAL UAT market cache initialized: ${result.count} quotes from ${result.provider}`
            );
          })
          .catch((error) => {
            console.error(
              "Local REAL UAT market cache initialization failed:",
              error?.message || String(error)
            );
          });
      }
    } else {
      const afterMarketCycle = deployedHistoricalEvidenceAuthorized()
        ? createRealValuationHistoryWorker({
            pool,
            enabled: deployedHistoricalEvidenceAuthorized,
            log: summary => console.log("REAL historical valuation cycle:", JSON.stringify(summary))
          })
        : null;
      const schedulerStatus = startMarketCacheScheduler({ afterMarketCycle });
      console.log(
        `Market cache scheduler: running=${schedulerStatus.running}, interval=${schedulerStatus.intervalMs}ms`
      );

      const newsSchedulerStatus = startVerifiedNewsScheduler();
      console.log(
        `Verified news scheduler: running=${newsSchedulerStatus.running}, interval=${newsSchedulerStatus.intervalMs || "disabled"}ms`
      );
    }
  };

  if (localRealUat) {
    server.listen(PORT, "127.0.0.1", onListening);
  } else {
    server.listen(PORT, onListening);
  }
}

startGatecepServer().catch(error => {
  console.error("Gatecep startup blocked:", error?.message || "STARTUP_FAILED");
  process.exitCode = 1;
});
