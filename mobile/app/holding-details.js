import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  aggregateUnifiedHoldingsBySymbol
} from "../src/portfolio/unifiedPortfolioApi";

import {
  getRealPortfolio,
  RealReadAuthorizationError
} from "../src/features/portfolio/api/realReadOnlyApi.uat01j3";

import {
  readRealAccountSelection
} from "../src/features/portfolio/api/realAccountSelection.uat11e";

import {
  getStoredAccessToken
} from "../src/features/auth/storage/authStorage";

import {
  readProductMode
} from "../src/features/auth/realProductModeSession.uat01k1";

import {
  readRealGrant,
  getRealGrantExpiry
} from "../src/features/auth/realGrantSession.uat01j3";

import {
  loadCanonicalNseQuotes,
  overlayCanonicalNseQuotes
} from "../src/services/markets/canonicalNseQuoteService";
import { calculatePortfolioSummary } from "../src/shared/portfolio/engine";
import { ContainedPanel, StatusBanner } from "../src/components/mobile/MobileUI";
import InvestorJourneyNavigation from "../src/components/mobile/InvestorJourneyNavigation";

// PC-030M20AV3E RESPONSIVE CALIBRATION
export default function HoldingDetails() {
  const { width: av3eWidth } = useWindowDimensions();
  const [holdings, setHoldings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [hasVerifiedData, setHasVerifiedData] = useState(false);
  const [notice, setNotice] = useState(null);
  const [selectedSecurity, setSelectedSecurity] = useState(null);

  const [accountScope, setAccountScope] = useState(null);

  const requestGeneration = useRef(0);
  const focused = useRef(false);
  const expiryTimer = useRef(null);

  function clearFinancialData() {
    setHoldings([]);
    setHasVerifiedData(false);
    setSelectedSecurity(null);
    setAccountScope(null);
  }

  function clearExpiryTimer() {
    if (expiryTimer.current !== null) {
      clearTimeout(expiryTimer.current);
      expiryTimer.current = null;
    }
  }

  useFocusEffect(useCallback(() => {
    focused.current = true;
    void load();

    return () => {
      focused.current = false;
      requestGeneration.current += 1;
      clearExpiryTimer();
      clearFinancialData();
    };
  }, []));

  async function load() {
    if (!focused.current) return;

    const generation = ++requestGeneration.current;

    const isCurrent = () =>
      focused.current &&
      requestGeneration.current === generation;

    const requireReauthentication = () => {
      if (!isCurrent()) return;

      requestGeneration.current += 1;
      clearExpiryTimer();
      clearFinancialData();
      setLoading(false);
      router.replace("/real-password-reauth");
    };

    clearExpiryTimer();
    clearFinancialData();
    setNotice(null);
    setLoading(true);

    try {
      const accessToken = await getStoredAccessToken();

      if (!isCurrent()) return;

      if (readProductMode(accessToken) !== "REAL") {
        requireReauthentication();
        return;
      }

      const grant = readRealGrant(accessToken);
      const expiry = getRealGrantExpiry(accessToken);

      if (
        !grant ||
        !Number.isFinite(expiry) ||
        expiry <= Date.now()
      ) {
        requireReauthentication();
        return;
      }

      const broker = readRealAccountSelection(accessToken);

      if (!broker) {
        requireReauthentication();
        return;
      }

      expiryTimer.current = setTimeout(
        requireReauthentication,
        Math.max(0, expiry - Date.now())
      );

      const result = await getRealPortfolio({ broker });

      if (!isCurrent()) return;

      if (!Array.isArray(result?.holdings)) {
        throw new Error("Invalid REAL holdings response.");
      }

      const quoteSnapshot =
        await loadCanonicalNseQuotes().catch(() => ({
          status: "UNAVAILABLE",
          quotes: []
        }));

      if (!isCurrent()) return;

      const currentAccessToken =
        await getStoredAccessToken();

      if (!isCurrent()) return;

      if (
        currentAccessToken !== accessToken ||
        readProductMode(currentAccessToken) !== "REAL" ||
        readRealGrant(currentAccessToken) !== grant ||
        getRealGrantExpiry(currentAccessToken) !== expiry ||
        expiry <= Date.now() ||
        readRealAccountSelection(currentAccessToken) !== broker
      ) {
        requireReauthentication();
        return;
      }

      const valuation = overlayCanonicalNseQuotes(
        result.holdings,
        quoteSnapshot
      );

      // Use the same per-position calculations as Dashboard
      // before aggregating positions by security symbol.

      const valuedPositions = calculatePortfolioSummary({
        holdings: valuation.holdings,
        cash: 0
      }).holdings;

      const securities =
        aggregateUnifiedHoldingsBySymbol(valuedPositions);

      setHoldings(securities);
      setAccountScope(broker);
      setHasVerifiedData(true);
      setNotice(null);

    } catch (error) {
      if (!isCurrent()) return;

      clearFinancialData();

      if (
        error instanceof RealReadAuthorizationError ||
        error?.status === 401 ||
        error?.status === 403
      ) {
        requireReauthentication();
        return;
      }

      setNotice({
        status: error?.code || "REAL_DATA_UNAVAILABLE",
        message:
          error?.message ||
          "REAL holdings are unavailable."
      });
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  const portfolio = useMemo(
    () => calculatePortfolioSummary({ holdings, cash: 0 }),
    [holdings]
  );

  const securities = useMemo(
    () => [...(portfolio?.holdings || [])].sort(
      (a, b) => number(b.marketValue) - number(a.marketValue)
    ),
    [portfolio]
  );

  const summary = portfolio?.summary || {};
  const authRequired = notice?.status === "AUTH_REQUIRED" || notice?.status === "AUTH_EXPIRED";

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          av3eWidth >= 720 && { width: "100%", maxWidth: 960, alignSelf: "center" },
          av3eWidth < 720 && { paddingHorizontal: 16, paddingBottom: 128 },
          av3eWidth < 480 && { paddingHorizontal: 12 }
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.header, av3eWidth < 520 && { flexWrap: "wrap" }]}>
          <Pressable
            accessibilityRole="button"
            style={styles.backIcon}
            onPress={() => selectedSecurity ? setSelectedSecurity(null) : router.canGoBack?.() ? router.back() : router.replace("/(tabs)/dashboard")}
          >
            <Text style={styles.backIconText}>‹</Text>
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>{selectedSecurity ? selectedSecurity.security.symbol || "Holding" : "Holdings"}</Text>
            <Text style={styles.subtitle}>
              {selectedSecurity
                ? "REAL holding details"
                : `${securities.length} individual securities in your REAL portfolio`}
              {accountScope
                ? ` • ${accountScope === "ALL" ? "All Accounts" : accountScope}`
                : ""}
            </Text>
          </View>
          <Pressable style={styles.homeAction} onPress={() => router.replace("/(tabs)/dashboard")}><Text style={styles.homeActionText}>Home</Text></Pressable>
        </View>

        {notice ? (
          <StatusBanner
            tone="danger"
            title="REAL holdings status"
            message={`${notice.message} GateCEP did not switch to Practice.`}
          />
        ) : null}

        {authRequired ? (
          <Pressable style={styles.signIn} onPress={() => router.push("/login")}>
            <Text style={styles.signInText}>Sign In Again</Text>
          </Pressable>
        ) : null}

        <View style={[styles.summary, av3eWidth < 480 && { flexDirection: "column" }]}>
          <Summary label="Current Value" value={loading ? "Loading…" : hasVerifiedData ? `KES ${money(summary.totalValue)}` : "N/A"} />
          <Summary label="Invested" value={loading ? "Loading…" : hasVerifiedData ? `KES ${money(summary.investedValue)}` : "N/A"} />
          <Summary
            label="Total Return"
            value={loading ? "Loading…" : hasVerifiedData ? `${number(summary.totalGain) >= 0 ? "+" : ""}KES ${money(summary.totalGain)}` : "N/A"}
            positive={hasVerifiedData ? number(summary.totalGain) >= 0 : undefined}
          />
        </View>

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color="#67e8f9" />
            <Text style={styles.muted}>Loading REAL securities…</Text>
          </View>
        ) : securities.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No REAL securities available</Text>
            <Text style={styles.muted}>No verified holdings are available for the selected REAL account.</Text>
            <Pressable style={styles.primary} onPress={() => router.push("/portfolio-sync-center")}>
              <Text style={styles.primaryText}>Open Portfolio Sync</Text>
            </Pressable>
          </View>
        ) : selectedSecurity ? (
          <ContainedPanel
            title={selectedSecurity.security.symbol || `Security ${selectedSecurity.index + 1}`}
            subtitle={selectedSecurity.security.name || selectedSecurity.security.securityName || "Listed security"}
            minHeight={380}
            maxHeight={720}
            heightRatio={0.62}
            testID="holding-focused-detail-panel"
          >
            <HoldingDetailCard security={selectedSecurity.security} totalValue={summary.totalValue} compact={av3eWidth < 520} />
            <Pressable style={styles.listReturn} onPress={() => setSelectedSecurity(null)}><Text style={styles.listReturnText}>‹ Back to Holdings List</Text></Pressable>
          </ContainedPanel>
        ) : (
          <ContainedPanel
            title={`Securities (${securities.length})`}
            subtitle="Tap one holding to inspect its broker position details"
            minHeight={380}
            maxHeight={720}
            heightRatio={0.62}
            testID="holdings-contained-panel"
          >
            {securities.map((security, index) => <HoldingListRow key={`${security.symbol || "SECURITY"}-${security.broker || "ALL"}-${index}`} security={security} totalValue={summary.totalValue} compact={av3eWidth < 520} onPress={() => setSelectedSecurity({ security, index })} />)}
          </ContainedPanel>
        )}
        {!selectedSecurity ? <InvestorJourneyNavigation stage="holdings" onRefresh={load} refreshing={loading} nextLabel="Continue to Goals" /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function HoldingListRow({ security, totalValue, onPress, compact = false }) {
  const gain = number(security.profitLoss);
  const quantity = number(security.quantity);
  const currentPrice = number(security.marketPrice || security.price || security.lastPrice);
  const currentValue = number(security.marketValue || security.value) || quantity * currentPrice;
  const weight = number(totalValue) > 0 ? currentValue / number(totalValue) * 100 : 0;
  return <Pressable accessibilityRole="button" accessibilityLabel={`Open ${security.symbol || "holding"} details`} style={({ pressed }) => [styles.holdingListRow, compact && { flexDirection: "column", alignItems: "stretch" }, pressed && styles.holdingListRowPressed]} onPress={onPress}><View style={styles.securityCopy}><Text style={styles.symbol}>{security.symbol || "N/A"}</Text><Text numberOfLines={1} style={styles.name}>{security.name || security.securityName || "Listed security"}</Text><Text style={styles.sector}>{security.sector || "Other"}{security.broker ? ` • ${security.broker}` : ""}</Text></View><View style={styles.securityValue}><Text style={styles.value}>KES {money(currentValue)}</Text><Text style={gain >= 0 ? styles.positive : styles.negative}>{gain >= 0 ? "+" : ""}KES {money(gain)}</Text><Text style={styles.weight}>{weight.toFixed(1)}% of portfolio</Text></View><Text style={styles.rowChevron}>›</Text></Pressable>;
}

function HoldingDetailCard({ security, totalValue, compact = false }) {
  const gain = number(security.profitLoss);
  const returnPct = number(security.profitLossPct);
  const quantity = number(security.quantity);
  const averagePrice = number(security.averageCost || security.averagePrice);
  const investedValue = number(security.investedValue || security.costValue) || quantity * averagePrice;
  const currentPrice = number(security.marketPrice || security.price || security.lastPrice);
  const currentValue = number(security.marketValue || security.value) || quantity * currentPrice;
  const sellableQuantity = number(security.settledQuantity ?? security.sellableQuantity ?? security.quantity);
  const weight = number(totalValue) > 0 ? currentValue / number(totalValue) * 100 : 0;
  return <View style={styles.security}><View style={[styles.securityHeader, compact && { flexDirection: "column", alignItems: "stretch" }]}><View style={styles.securityCopy}><Text style={styles.symbol}>{security.symbol || "N/A"}</Text><Text numberOfLines={2} style={styles.name}>{security.name || security.securityName || "Listed security"}</Text><Text style={styles.sector}>{security.sector || "Other"}{security.broker ? ` • ${security.broker}` : ""}</Text></View><View style={styles.securityValue}><Text style={styles.value}>KES {money(currentValue)}</Text><Text style={gain >= 0 ? styles.positive : styles.negative}>{gain >= 0 ? "+" : ""}KES {money(gain)}</Text></View></View><View style={styles.details}><Detail label="Portfolio Weight" value={`${weight.toFixed(2)}%`} /><Detail label="Quantity" value={quantity.toLocaleString()} /><Detail label="Avg. Price" value={`KES ${money(averagePrice)}`} /><Detail label="Invested Value" value={`KES ${money(investedValue)}`} /><Detail label="LTP / Current Price" value={`KES ${money(currentPrice)}`} /><Detail label="Current Value" value={`KES ${money(currentValue)}`} /><Detail label="P&L Value" value={`${gain >= 0 ? "+" : ""}KES ${money(gain)}`} positive={gain >= 0} /><Detail label="P&L %" value={`${returnPct >= 0 ? "+" : ""}${returnPct.toFixed(2)}%`} positive={returnPct >= 0} /><Detail label="Sellable Qty" value={sellableQuantity.toLocaleString()} /><Detail label="Settlement" value={security.settlementStatus || "SETTLED"} /></View></View>;
}

function Summary({ label, value, positive }) {
  return (
    <View style={styles.summaryItem}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text numberOfLines={1} style={positive === undefined ? styles.summaryValue : positive ? styles.positive : styles.negative}>{value}</Text>
    </View>
  );
}

function Detail({ label, value, positive }) {
  return (
    <View style={styles.detail}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={positive === undefined ? styles.detailValue : positive ? styles.positive : styles.negative}>{value}</Text>
    </View>
  );
}

function number(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value) {
  return number(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#020617" },
  screen: { flex: 1 },
  content: { padding: 16, paddingBottom: 40, width: "100%", maxWidth: 760, alignSelf: "center" },
  header: { minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12 },
  backIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: "#1e293b", alignItems: "center", justifyContent: "center" },
  backIconText: { color: "#67e8f9", fontSize: 30, fontWeight: "900", marginTop: -3 },
  headerCopy: { flex: 1 },
  title: { color: "white", fontSize: 26, fontWeight: "900" },
  subtitle: { color: "#94a3b8", fontSize: 11, marginTop: 3 },
  homeAction: { minHeight: 42, borderRadius: 13, borderWidth: 1, borderColor: "#334155", backgroundColor: "#1e293b", paddingHorizontal: 11, alignItems: "center", justifyContent: "center" }, homeActionText: { color: "#67e8f9", fontWeight: "900", fontSize: 11 },
  signIn: { minHeight: 48, marginTop: 10, borderRadius: 14, backgroundColor: "#7f1d1d", alignItems: "center", justifyContent: "center" },
  signInText: { color: "white", fontWeight: "900" },
  summary: { flexDirection: "row", gap: 8, marginTop: 12 },
  summaryItem: { flex: 1, minWidth: 0, backgroundColor: "#1d0b38", borderColor: "#6b21a8", borderWidth: 1, borderRadius: 14, padding: 10 },
  summaryLabel: { color: "#c4b5fd", fontSize: 9, fontWeight: "800" },
  summaryValue: { color: "white", fontSize: 11, fontWeight: "900", marginTop: 5 },
  loading: { minHeight: 220, alignItems: "center", justifyContent: "center", gap: 12 },
  empty: { marginTop: 14, backgroundColor: "#0f172a", borderRadius: 19, padding: 18 },
  emptyTitle: { color: "white", fontSize: 18, fontWeight: "900" },
  muted: { color: "#94a3b8", lineHeight: 19, marginTop: 6 },
  primary: { minHeight: 50, marginTop: 15, backgroundColor: "#9333ea", borderRadius: 14, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "white", fontWeight: "900" },
  list: { marginTop: 14, backgroundColor: "#0f172a", borderColor: "#1e293b", borderWidth: 1, borderRadius: 20, padding: 14 },
  listTitle: { color: "#67e8f9", fontSize: 19, fontWeight: "900" },
  listHint: { color: "#94a3b8", fontSize: 11, marginTop: 4, marginBottom: 5 },
  security: { borderTopColor: "#334155", borderTopWidth: 1, paddingVertical: 15, paddingHorizontal: 3 },
  holdingListRow: { minHeight: 78, flexDirection: "row", alignItems: "center", gap: 10, borderTopColor: "#334155", borderTopWidth: 1, paddingVertical: 11, paddingHorizontal: 3 }, holdingListRowPressed: { backgroundColor: "#1e293b" },
  securityHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
  securityCopy: { flex: 1, minWidth: 0 },
  symbol: { color: "white", fontSize: 17, fontWeight: "900" },
  name: { color: "#cbd5e1", fontSize: 11, marginTop: 3 },
  sector: { color: "#67e8f9", fontSize: 10, marginTop: 3 },
  securityValue: { alignItems: "flex-end" },
  value: { color: "white", fontWeight: "900", fontSize: 12 },
  positive: { color: "#86efac", fontWeight: "900", fontSize: 11, marginTop: 4 },
  negative: { color: "#fca5a5", fontWeight: "900", fontSize: 11, marginTop: 4 },
  weight: { color: "#94a3b8", fontSize: 9, marginTop: 4 }, rowChevron: { color: "#67e8f9", fontSize: 25, fontWeight: "900" },
  details: { marginTop: 12, flexDirection: "row", flexWrap: "wrap", gap: 8 },
  detail: { width: "31.5%", minWidth: 138, flexGrow: 1, minHeight: 58, borderRadius: 12, backgroundColor: "#020617", borderColor: "#1e293b", borderWidth: 1, padding: 10 },
  detailLabel: { color: "#94a3b8", fontSize: 9 },
  detailValue: { color: "white", fontWeight: "900", fontSize: 11, marginTop: 5 },
  listReturn: { minHeight: 48, marginTop: 14, borderRadius: 14, backgroundColor: "#1e293b", alignItems: "center", justifyContent: "center" }, listReturnText: { color: "#67e8f9", fontWeight: "900" }
});
