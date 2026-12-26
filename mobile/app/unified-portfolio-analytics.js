import React, { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";

import { getRealOperationalEvidence, RealReadAuthorizationError } from "../src/features/portfolio/api/realReadOnlyApi.uat01j3";
import { summarizeRealOperationalEvidence } from "../src/features/analytics/realOperationalEvidenceService";
import { loadAuthorizedRealAnalytics } from "../src/features/analytics/authorizedRealAnalytics.uat01k1";
import { getStoredAccessToken } from "../src/features/auth/storage/authStorage";
import {
  readRealGrant,
  getRealGrantExpiry
} from "../src/features/auth/realGrantSession.uat01j3";
import { readProductMode } from "../src/features/auth/realProductModeSession.uat01k1";


import {
  InvestorTopChromeHeader
} from "../src/components/mobile/MobileUI";
import InvestorAnalyticsDisclosure from "../src/components/mobile/InvestorAnalyticsDisclosure";
import { summarizeConcentrationEvidence, summarizeHealthEvidence, summarizeWorstModeledStress } from "../src/features/analytics/investorAnalyticsOverviewService";
import InvestorJourneyNavigation from "../src/components/mobile/InvestorJourneyNavigation";

// PC-030M20AV3E RESPONSIVE CALIBRATION
export default function UnifiedPortfolioAnalyticsScreen() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [analytics, setAnalytics] = useState(null);
  const [health, setHealth] = useState(null);
  const [error, setError] = useState("");
  const params = useLocalSearchParams();
  const scrollRef = useRef(null);
  const analyticsGeneration = useRef(0);
  const analyticsFocused = useRef(false);
  const analyticsExpiryTimer = useRef(null);
  const { width: windowWidth } = useWindowDimensions();

  const clearAnalyticsData = useCallback(() => {
    setAnalytics(null);
    setHealth(null);
  }, []);

  const clearAnalyticsExpiryTimer = useCallback(() => {
    if (analyticsExpiryTimer.current !== null) {
      clearTimeout(analyticsExpiryTimer.current);
      analyticsExpiryTimer.current = null;
    }
  }, []);

  const loadData = useCallback(async ({ fullLoader = true } = {}) => {
    if (!analyticsFocused.current) return;

    const generation = ++analyticsGeneration.current;
    const isCurrent = () =>
      analyticsFocused.current &&
      generation === analyticsGeneration.current;

    clearAnalyticsExpiryTimer();
    clearAnalyticsData();

    if (fullLoader) {
      setLoading(true);
      setRefreshing(false);
    } else {
      setRefreshing(true);
    }

    setError("");

    try {
      const accessToken = await getStoredAccessToken();
      if (!isCurrent()) return;

      if (readProductMode(accessToken) !== "REAL") {
        throw new Error("REAL_STEP_UP_REQUIRED");
      }

      const grant = readRealGrant(accessToken);
      const expiry = getRealGrantExpiry(accessToken);

      if (!grant || !Number.isFinite(expiry) || expiry <= Date.now()) {
        throw new Error("REAL_STEP_UP_REQUIRED");
      }

      const expireAnalytics = () => {
        if (!isCurrent()) return;

        analyticsGeneration.current += 1;
        clearAnalyticsExpiryTimer();
        clearAnalyticsData();
        setLoading(false);
        setRefreshing(false);
        setError("REAL_STEP_UP_REQUIRED");
      };

      analyticsExpiryTimer.current = setTimeout(
        expireAnalytics,
        Math.max(0, expiry - Date.now())
      );

      const analyticsResult = await loadAuthorizedRealAnalytics();
      if (!isCurrent()) return;
      // An unavailable optional read must not hide the already verified portfolio.
      // Authorization denial, however, must never leave REAL data visible.
      const operationalEvidence = await getRealOperationalEvidence().catch(readError => {
        if (readError instanceof RealReadAuthorizationError) throw readError;
        return null;
      });
      if (!isCurrent()) return;

      const currentToken = await getStoredAccessToken();
      if (!isCurrent()) return;

      if (
        currentToken !== accessToken ||
        readProductMode(currentToken) !== "REAL" ||
        readRealGrant(currentToken) !== grant ||
        getRealGrantExpiry(currentToken) !== expiry ||
        expiry <= Date.now()
      ) {
        expireAnalytics();
        return;
      }

      setAnalytics({ ...analyticsResult, operationalEvidence });
      setHealth(analyticsResult?.healthAssessment ?? null);
    } catch (loadError) {
      if (!isCurrent()) return;

      clearAnalyticsExpiryTimer();
      clearAnalyticsData();

      setError(
        loadError?.message ||
        "Unable to load unified portfolio analytics."
      );
    } finally {
      if (isCurrent()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [clearAnalyticsData, clearAnalyticsExpiryTimer]);

  useFocusEffect(
    useCallback(() => {
      analyticsFocused.current = true;
      loadData();

      return () => {
        analyticsFocused.current = false;
        analyticsGeneration.current += 1;
        clearAnalyticsExpiryTimer();
        clearAnalyticsData();
        setLoading(true);
        setRefreshing(false);
        setError("");
      };
    }, [loadData, clearAnalyticsData, clearAnalyticsExpiryTimer])
  );

  if (loading) {
    return (
      <View style={styles.centerScreen}>
        <ActivityIndicator size="large" color="#22d3ee" />
        <Text style={styles.loadingText}>Building unified portfolio analytics...</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.centerScreen}>
        <Text style={styles.errorTitle}>REAL analytics unavailable</Text>
        <Text style={styles.errorText}>{error}</Text>
        <Text style={styles.loadingText}>
          GateCEP will not substitute Practice data or retain stale analytics scores.
        </Text>
        <Pressable style={styles.primaryButton} onPress={() => router.push("/real-password-reauth")}>
          <Text style={styles.primaryButtonText}>Reauthenticate for REAL</Text>
        </Pressable>
        <Pressable
          style={styles.secondaryButton}
          onPress={() => router.replace("/(tabs)/dashboard")}
        >
          <Text style={styles.secondaryButtonText}>Back to REAL Portfolio</Text>
        </Pressable>
      </View>
    );
  }

  const healthView = summarizeHealthEvidence(health);
  const concentrationView = summarizeConcentrationEvidence(analytics?.concentration);
  const operations = summarizeRealOperationalEvidence(analytics?.operationalEvidence);
  const stress = summarizeWorstModeledStress(analytics?.stressTests);
  const portfolio = analytics?.portfolio;
  const coverage = analytics?.marketPriceCoverage;
  const score = healthView.partialScore;

  function goBack() {
    if (router.canGoBack?.()) router.back();
    else router.replace("/(tabs)/dashboard");
  }

  return (
    <ScrollView ref={scrollRef} style={styles.screen} contentContainerStyle={[
      styles.content,
      windowWidth >= 720 && { width: "100%", maxWidth: 960, alignSelf: "center" },
      windowWidth < 720 && { paddingHorizontal: 16, paddingTop: 32, paddingBottom: 128 },
      windowWidth < 480 && { paddingHorizontal: 12, paddingTop: 24 }
    ]}>
      <View style={[styles.headerRow, windowWidth < 600 && { flexDirection: "column", alignItems: "stretch" }]}>
        <InvestorTopChromeHeader compact={windowWidth < 720} style={[styles.portfolioAnalysisIdentity, windowWidth < 600 && { width: "100%", flex: 0 }]}
          testID="portfolio-analysis-top-chrome-header">
          <Text style={[styles.title, windowWidth < 720 && { fontSize: 28, lineHeight: 34 }]}>Portfolio Analysis</Text>
          <Text style={styles.subtitle}>Your portfolio position and the issues that need attention.</Text>
        </InvestorTopChromeHeader>
        <View style={styles.headerActions}>
          <Pressable style={styles.headerButton} onPress={goBack}><Text style={styles.headerButtonText}>‹ Back</Text></Pressable>
          <Pressable style={styles.headerButton} onPress={() => router.replace("/(tabs)/dashboard")}><Text style={styles.headerButtonText}>Home</Text></Pressable>
        </View>
      </View>

      <Section title="Portfolio position">
        <Text style={styles.netWorthValue}>{nullableMoney(portfolio?.netWorth)}</Text>
        <Text style={styles.heroDescription}>Net worth · REAL all accounts</Text>
        <View style={styles.grid}>
          <Metric label="Holdings value" value={nullableMoney(portfolio?.holdingsValue)} />
          <Metric label="Available cash" value={nullableMoney(portfolio?.availableCash)} />
          <Metric label="Invested value" value={nullableMoney(portfolio?.investedValue)} />
          <Metric label="Unrealized gain/loss" value={nullableMoney(portfolio?.totalGainLoss)}
            danger={portfolio?.totalGainLoss < 0} positive={portfolio?.totalGainLoss > 0} />
          <Metric label="Holding records" value={portfolio?.holdingsCount ?? "Not available"} />
        </View>
        {coverage ? <Text style={styles.smallMuted}>Market valuation: {formatLabel(coverage.status)} · {coverage.updated ?? "N/A"}/{coverage.total ?? "N/A"} holding records using market quotes ({coverage.staleCount ?? "N/A"} stale); {coverage.brokerValuationCount ?? "N/A"} broker valuation fallback.{coverage.marketDate ? ` Market date: ${coverage.marketDate}.` : ""}</Text> : null}
      </Section>

      <Section title="What needs attention">
        <View style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>Broker account evidence</Text>
          <Text style={styles.summaryText}>{operations.headline}</Text>
          {operations.findings.map((finding, index) => <Text key={index} style={styles.smallMuted}>{finding}</Text>)}
        </View>
        {concentrationView.available ? (
          <>
            <Text style={styles.cardText}>{concentrationView.breached} concentration breaches · {concentrationView.warnings} warnings against configured limits.</Text>
            {concentrationView.alerts.slice(0, 3).map(alert => (
              <MessageCard key={alert.id} title={alert.label || formatLabel(alert.type)}
                source="Configured risk limits" severity={alert.severity} message={alert.message} />
            ))}
            {concentrationView.alerts.length > 3 ? <Text style={styles.smallMuted}>{concentrationView.alerts.length - 3} more findings in Portfolio Risk.</Text> : null}
          </>
        ) : <Text style={styles.cardText}>Concentration limits have not been assessed with complete evidence.</Text>}
        {stress ? <View style={styles.summaryCard}><Text style={styles.summaryLabel}>Modeled stress exposure (hypothetical)</Text><Text style={styles.summaryText}>{stress.label}: estimated loss {nullableMoney(stress.lossAmount)} ({nullablePercent(stress.lossPercentage)}).</Text></View> : <Text style={styles.smallMuted}>Stress scenarios unavailable.</Text>}
        <Pressable style={styles.secondaryButton} onPress={() => router.push("/portfolio-risk")}><Text style={styles.secondaryButtonText}>Review portfolio risk</Text></Pressable>
        <Text style={styles.smallMuted}>A complete executive action queue has not been evaluated. These are current risk findings, not broker instructions.</Text>
      </Section>

      <Section title="Portfolio health">
        <View style={[styles.hero, windowWidth < 520 && { flexDirection: "column", alignItems: "stretch" }]}>
          <View style={styles.scoreCircle}><Text style={styles.scoreValue}>{score ?? "N/A"}</Text>{score !== null ? <Text style={styles.scoreMaximum}>/100</Text> : null}</View>
          <View style={styles.heroContent}>
            <Text style={styles.heroLabel}>{healthView.available ? `Partial assessment${health?.partialGrade?.label ? " · " + health.partialGrade.label : ""}` : "Assessment unavailable"}</Text>
            <Text style={styles.heroDescription}>Evidence coverage: {nullablePercent(healthView.coverage)}. This is not a complete portfolio health rating.</Text>
          </View>
        </View>
        <View style={styles.grid}>
          {healthView.components.filter(item => item.score !== null).map(component => (
            <ScoreMetric key={component.code} label={component.label} value={component.score} />
          ))}
        </View>
        {healthView.components.some(item => item.score === null) ? (
          <View style={styles.darkCard}>
            {healthView.components.filter(item => item.score === null).map(item => (
              <View key={item.code}><Row label={item.label} value="Not available" /><Text style={styles.smallMuted}>{item.code === "OPERATIONS" ? "Account evidence is reported above; a complete operational health score has not been established." : item.message || "Verified evidence is unavailable."}</Text></View>
            ))}
          </View>
        ) : null}
        <Text style={styles.smallMuted}>{health?.message || "A complete assessment requires independently verified evidence."}</Text>
      </Section>

      <InvestorAnalyticsDisclosure title="Holding evidence" summary="Current values, allocation and unrealized returns" initiallyExpanded={params?.section === "holdings"}>
        {(analytics?.holdings || []).length ? analytics.holdings.map((holding, index) => (
          <View key={`${holding?.symbol || "holding"}-${index}`} style={styles.messageCard}>
            <View style={styles.cardHeader}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{holding?.symbol || "Unknown"}</Text><Text style={styles.cardSubtitle}>{[holding?.name || holding?.sector, holding?.broker, formatLabel(holding?.marketPriceStatus)].filter(Boolean).join(" · ") || "No description"}</Text></View><Text style={styles.cardValue}>{nullableMoney(holding?.marketValue)}</Text></View>
            <Row label="Allocation (holdings only)" value={nullablePercent(holding?.allocationPercentage)} />
            <Row label="Unrealized gain/loss" value={nullableMoney(holding?.gainLoss)} />
            <Row label="Unrealized return" value={nullablePercent(holding?.returnPercentage)} />
          </View>
        )) : <Text style={styles.cardText}>No holding analytics are available.</Text>}
      </InvestorAnalyticsDisclosure>
      <Text style={styles.smallMuted}>Advisory analysis only. No trades or changes to cash, holdings or saved goals.</Text>
      <InvestorJourneyNavigation stage="analysis" onRefresh={() => loadData({ fullLoader: false })} refreshing={refreshing} nextLabel="Continue to Performance" />
    </ScrollView>
  );
}

function Section({ title, description, children, style }) {
  return (
    <View style={[styles.section, style]}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {description ? <Text style={styles.sectionDescription}>{description}</Text> : null}
      {children}
    </View>
  );
}

function Metric({ label, value, danger = false, positive = false }) {
  return (
    <View style={styles.metricCard}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, danger && styles.danger, positive && styles.positive]}>
        {String(value)}
      </Text>
    </View>
  );
}

function Row({ label, value, danger = false }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, danger && styles.danger]}>{String(value ?? "N/A")}</Text>
    </View>
  );
}

function ScoreMetric({ label, value, unavailableLabel = "Not available" }) {
  const available = value !== null && value !== undefined;
  const score = available ? Math.min(Math.max(Number(value || 0), 0), 100) : 0;

  return (
    <View style={styles.scoreMetric}>
      <Text style={available ? styles.scoreMetricValue : styles.scoreMetricUnavailable}>
        {available ? score : "N/A"}
      </Text>
      {available ? <Text style={styles.scoreMetricMaximum}>/100</Text> : null}
      <Text style={styles.scoreMetricLabel}>{label}</Text>
      {available ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${score}%` }]} />
        </View>
      ) : (
        <Text style={styles.smallMuted}>{unavailableLabel}</Text>
      )}
    </View>
  );
}

function MessageCard({ title, source, severity = "INFO", message, footer = null }) {
  const normalized = String(severity || "INFO").toUpperCase();

  return (
    <View style={[styles.messageCard, borderStyle(normalized)]}>
      <View style={styles.cardHeader}>
        <Text style={styles.messageTitle}>{title}</Text>
        <Text style={[styles.badge, severityTextStyle(normalized)]}>{formatLabel(normalized)}</Text>
      </View>
      <Text style={styles.sourceLabel}>{formatLabel(source || "UNIFIED_ANALYTICS")}</Text>
      <Text style={styles.cardText}>{message || "No additional details are available."}</Text>
      {footer ? <Text style={styles.footerText}>{footer}</Text> : null}
    </View>
  );
}

function FilterRow({ values, selected, onSelect }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.filterRow}
    >
      {values.map((value) => (
        <Pressable
          key={value}
          style={[styles.filterButton, selected === value && styles.filterActive]}
          onPress={() => onSelect(value)}
        >
          <Text style={[styles.filterText, selected === value && styles.filterTextActive]}>
            {formatLabel(value)}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function SuccessCard({ title, message }) {
  return (
    <View style={styles.successCard}>
      <Text style={styles.successTitle}>{title}</Text>
      <Text style={styles.successText}>{message}</Text>
    </View>
  );
}

function EmptyState({ title, message }) {
  return (
    <View style={styles.emptyCard}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.cardText}>{message}</Text>
    </View>
  );
}

function componentScore(health, code) {
  return health?.components?.find((item) => item?.code === code)?.score ?? null;
}

function nullablePercent(value) {
  return !Number.isFinite(value)
    ? "Not available"
    : `${value.toFixed(2)}%`;
}

function nullableMoney(value) {
  return !Number.isFinite(value)
    ? "Not available"
    : `KES ${money(value)}`;
}

function nullableScore(value) {
  return value === null || value === undefined
    ? "Not available"
    : `${Math.round(Number(value))}/100`;
}

function formatLabel(value) {
  return String(value || "")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function money(value) {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function borderStyle(severity) {
  if (severity === "CRITICAL") return styles.criticalBorder;
  if (severity === "HIGH") return styles.highBorder;
  if (severity === "MEDIUM") return styles.mediumBorder;
  if (severity === "INFO") return styles.infoBorder;
  return null;
}

function severityTextStyle(severity) {
  if (["CRITICAL", "HIGH"].includes(severity)) return styles.danger;
  if (severity === "MEDIUM") return styles.warning;
  if (severity === "LOW") return styles.positive;
  return styles.info;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 18, paddingTop: 54, paddingBottom: 110, width: "100%", maxWidth: 900, alignSelf: "center" },
  detailPanel: { marginTop: 14, overflow: "hidden" },
  detailPanelScroll: { flex: 1 },
  detailPanelContent: { paddingBottom: 8 },
  hidden: { display: "none" },
  centerScreen: {
    flex: 1,
    backgroundColor: "#020617",
    alignItems: "center",
    justifyContent: "center",
    padding: 24
  },
  loadingText: { color: "#94a3b8", marginTop: 14 },
  headerRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  portfolioAnalysisIdentity: { flex: 1, minWidth: 0, width: "auto" },
  headerActions: { flexDirection: "row", gap: 6 }, headerButton: { minHeight: 44, borderRadius: 14, backgroundColor: "#1e293b", borderColor: "#334155", borderWidth: 1, paddingHorizontal: 10, alignItems: "center", justifyContent: "center" },
  headerButtonText: { color: "#67e8f9", fontWeight: "900", fontSize: 12 },
  eyebrow: { color: "#22d3ee", fontWeight: "900" },
  title: { color: "white", fontSize: 31, fontWeight: "900", marginTop: 8 },
  subtitle: { color: "#94a3b8", lineHeight: 22, marginTop: 10, marginBottom: 20 },
  hero: {
    backgroundColor: "rgba(34,211,238,.08)",
    borderColor: "rgba(34,211,238,.35)",
    borderWidth: 1,
    borderRadius: 20,
    padding: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 17
  },
  scoreCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 6,
    borderColor: "#22d3ee",
    alignItems: "center",
    justifyContent: "center"
  },
  netWorthValue: { color: "#f8fafc", fontSize: 29, fontWeight: "900" },
  scoreValue: { color: "#e2e8f0", fontSize: 29, fontWeight: "900" },
  scoreMaximum: { color: "#94a3b8", fontSize: 11, fontWeight: "900" },
  heroContent: { flex: 1 },
  heroLabel: { color: "#67e8f9", fontWeight: "900" },
  heroGrade: { color: "white", fontSize: 23, fontWeight: "900", marginTop: 5 },
  heroStatus: { color: "#c084fc", fontWeight: "900", marginTop: 4 },
  heroDescription: { color: "#cbd5e1", lineHeight: 20, marginTop: 7 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 14 },
  metricCard: {
    width: "47%",
    backgroundColor: "#020617",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 14,
    padding: 13
  },
  metricLabel: { color: "#94a3b8", fontSize: 11 },
  metricValue: { color: "white", fontWeight: "900", marginTop: 6 },
  analysisMenu: { marginTop: 18, backgroundColor: "#0f172a", borderColor: "#1e293b", borderWidth: 1, borderRadius: 20, padding: 14 },
  analysisMenuTitle: { color: "#67e8f9", fontSize: 20, fontWeight: "900" },
  analysisMenuText: { color: "#94a3b8", fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 5 },
  analysisMenuList: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
  analysisMenuButton: { minHeight: 66, flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#020617", borderColor: "#1e293b", borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 9 },
  analysisMenuButtonCompact: { width: "48%", minHeight: 78, marginTop: 0 },
  analysisMenuButtonPressed: { backgroundColor: "#1e293b", borderColor: "#67e8f9" },
  analysisMenuButtonTitle: { color: "white", fontWeight: "900", fontSize: 14 },
  analysisMenuButtonText: { color: "#94a3b8", fontSize: 10, lineHeight: 15, marginTop: 3 },
  analysisMenuArrow: { color: "#c084fc", fontSize: 25, fontWeight: "900" },
  detailNavigation: { marginTop: 16, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 },
  detailBackButton: { flex: 1, minHeight: 46, borderRadius: 14, backgroundColor: "#1e293b", justifyContent: "center", paddingHorizontal: 14 },
  detailBackText: { color: "#67e8f9", fontWeight: "900" },
  detailPosition: { color: "#c084fc", fontWeight: "900", fontSize: 11 },
  section: {
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 20,
    padding: 17,
    marginTop: 20
  },
  sectionTitle: { color: "#67e8f9", fontSize: 19, fontWeight: "900" },
  sectionDescription: { color: "#94a3b8", lineHeight: 20, marginTop: 7, marginBottom: 5 },
  darkCard: { backgroundColor: "#020617", borderRadius: 15, padding: 14, marginTop: 13 },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 14, marginTop: 10 },
  rowLabel: { color: "#94a3b8", flex: 1 },
  rowValue: { color: "white", fontWeight: "900", textAlign: "right", flex: 1 },
  scoreMetric: { width: "47%", backgroundColor: "#020617", borderRadius: 14, padding: 13 },
  scoreMetricValue: { color: "white", fontSize: 22, fontWeight: "900" },
  scoreMetricUnavailable: { color: "#64748b", fontSize: 22, fontWeight: "900" },
  scoreMetricMaximum: { color: "#64748b", fontSize: 10 },
  scoreMetricLabel: { color: "#94a3b8", marginTop: 5 },
  smallMuted: { color: "#64748b", fontSize: 11, marginTop: 7 },
  progressTrack: {
    height: 7,
    backgroundColor: "#1e293b",
    borderRadius: 8,
    overflow: "hidden",
    marginTop: 10
  },
  progressFill: { height: "100%", backgroundColor: "#22c55e", borderRadius: 8 },
  summaryCard: {
    backgroundColor: "rgba(147,51,234,.09)",
    borderColor: "rgba(147,51,234,.35)",
    borderWidth: 1,
    borderRadius: 15,
    padding: 15,
    marginTop: 13
  },
  summaryLabel: { color: "#c084fc", fontWeight: "900" },
  summaryText: { color: "#e9d5ff", lineHeight: 22, marginTop: 8 },
  messageCard: {
    backgroundColor: "#020617",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginTop: 11
  },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 12 },
  messageTitle: { color: "white", fontWeight: "900", flex: 1 },
  cardTitle: { color: "#67e8f9", fontSize: 16, fontWeight: "900" },
  cardSubtitle: { color: "#94a3b8", marginTop: 3 },
  cardValue: { color: "white", fontWeight: "900", textAlign: "right" },
  sourceLabel: { color: "#c084fc", fontSize: 10, fontWeight: "900", marginTop: 5 },
  cardText: { color: "#cbd5e1", lineHeight: 20, marginTop: 8 },
  footerText: { color: "#94a3b8", fontSize: 11, marginTop: 10 },
  badge: { fontSize: 10, fontWeight: "900" },
  criticalBorder: { borderColor: "rgba(248,113,113,.75)" },
  highBorder: { borderColor: "rgba(239,68,68,.50)" },
  mediumBorder: { borderColor: "rgba(245,158,11,.45)" },
  infoBorder: { borderColor: "rgba(59,130,246,.40)" },
  filterRow: { gap: 8, paddingVertical: 14 },
  filterButton: { backgroundColor: "#1e293b", paddingHorizontal: 13, paddingVertical: 10, borderRadius: 12 },
  filterActive: { backgroundColor: "#0891b2" },
  filterText: { color: "#94a3b8", fontWeight: "900" },
  filterTextActive: { color: "white" },
  successCard: { backgroundColor: "rgba(34,197,94,.08)", borderRadius: 14, padding: 14, marginTop: 13 },
  successTitle: { color: "#86efac", fontWeight: "900" },
  successText: { color: "#d1fae5", lineHeight: 20, marginTop: 7 },
  emptyCard: { backgroundColor: "#020617", borderColor: "#1e293b", borderWidth: 1, borderRadius: 15, padding: 15, marginTop: 13 },
  protectionCard: {
    backgroundColor: "rgba(245,158,11,.10)",
    borderColor: "rgba(245,158,11,.35)",
    borderWidth: 1,
    borderRadius: 18,
    padding: 17,
    marginTop: 20
  },
  protectionTitle: { color: "#fde68a", fontWeight: "900" },
  protectionText: { color: "#fef3c7", lineHeight: 21, marginTop: 7 },
  primaryButton: { backgroundColor: "#0891b2", padding: 17, borderRadius: 17, marginTop: 15 },
  primaryButtonText: { color: "white", textAlign: "center", fontWeight: "900" },
  secondaryButton: { backgroundColor: "#1e293b", padding: 16, borderRadius: 17, marginTop: 12 },
  secondaryButtonText: { color: "#67e8f9", textAlign: "center", fontWeight: "900" },
  journeyNextButton: {
    minHeight: 52,
    backgroundColor: "#9333ea",
    borderRadius: 17,
    marginTop: 12,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center"
  },
  journeyNextText: {
    color: "white",
    textAlign: "center",
    fontWeight: "900"
  },
  errorCard: {
    backgroundColor: "rgba(239,68,68,.10)",
    borderColor: "rgba(239,68,68,.35)",
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginBottom: 15
  },
  errorText: { color: "#fca5a5" },
  errorTitle: { color: "#fecaca", fontSize: 24, fontWeight: "900" },
  danger: { color: "#fca5a5" },
  positive: { color: "#86efac" },
  warning: { color: "#fde68a" },
  info: { color: "#93c5fd" },
  disabled: { opacity: 0.6 },

  specialistGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 12
  },

  specialistButton: {
    backgroundColor: "#1e293b",
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14
  },

  specialistButtonText: {
    color: "#e2e8f0",
    fontWeight: "800"
  }
});
