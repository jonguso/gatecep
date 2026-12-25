import React, { useCallback, useRef, useState } from "react";
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { router, useFocusEffect } from "expo-router";

import { useAuth } from "../src/features/auth/hooks/useAuth";
import { getCurrentUser } from "../src/features/auth/api/authApi";
import { getMyRealSubscription } from "../src/features/auth/api/realSubscriptionStatusApi.p9h29f";
import { getUserBrokers } from "../src/features/brokers/api/userBrokerApi";
import { getStoredUser, getStoredAccessToken } from "../src/features/auth/storage/authStorage";
import { readProductMode, subscribePracticeSelection } from "../src/features/auth/realProductModeSession.uat01k1";
import { readRealGrant, getRealGrantExpiry } from "../src/features/auth/realGrantSession.uat01j3";
import { loadScopedPracticeContextIfEnabled } from "../src/features/investor/practiceScopedContextRuntime";
import { loadServerRealInvestorContext } from "../src/features/investor-dna/realDNARuntime";
import { getRealPortfolio } from "../src/features/portfolio/api/realReadOnlyApi.uat01j3";
import { REAL_DNA_CHOICES } from "../src/features/investor-dna/api/realDNAClient";
import { loadCanonicalNseQuotes, overlayCanonicalNseQuotes } from "../src/services/markets/canonicalNseQuoteService";
import { calculatePortfolioSummary } from "../src/shared/portfolio/engine";
import { applySecurityMaster } from "../src/utils/nseSecurityMaster";
import { ContainedPanel } from "../src/components/mobile/MobileUI";
import {
  createMyProfileReader, sameProfileSession, profileSessionAuthorized, profileAuthorizationError
} from "../src/features/profile/myProfileAuthority";

function selectedSession(user, token) {
  const productMode = token ? readProductMode(token) : null;
  const grant = productMode === "REAL" ? readRealGrant(token) : null;
  return { ownerId: user?.id, role: user?.role, token, productMode, grant,
    expiry: grant ? getRealGrantExpiry(token) : null };
}

const readProfile = createMyProfileReader({
  readSession: async () => {
    const token = await getStoredAccessToken();
    const user = await getStoredUser();
    if (!token || await getStoredAccessToken() !== token) return null;
    return selectedSession(user, token);
  },
  loadPractice: loadScopedPracticeContextIfEnabled,
  loadRealDNA: loadServerRealInvestorContext,
  loadRealBrokers: () => getUserBrokers({ requireCloud: true }),
  loadRealPortfolio: () => getRealPortfolio({ broker: "ALL" }),
  loadQuotes: loadCanonicalNseQuotes,
  overlayQuotes: overlayCanonicalNseQuotes,
  calculateSummary: calculatePortfolioSummary,
  normalizePracticeHolding: applySecurityMaster
});

export default function MyProfile() {
  const { user, accessToken, logout } = useAuth();

  const [scopedView, setScopedView] = useState(null);
  const logoutPending = useRef(false);
  const [activeSection, setActiveSection] = useState("Account");
  const [accountRecord, setAccountRecord] = useState(null);
  const [subscriptionRecord, setSubscriptionRecord] = useState(null);
  const matchesAccount = record => !!record && record.ownerId === user?.id && record.token === accessToken;
  const accountIdentity = matchesAccount(accountRecord) ? accountRecord.value : null;
  const accountStatus = matchesAccount(accountRecord) ? accountRecord.status : "loading";
  const subscription = matchesAccount(subscriptionRecord) ? subscriptionRecord.value : null;
  const subscriptionStatus = matchesAccount(subscriptionRecord) ? subscriptionRecord.status : "loading";

  // Product/identity/grant changes and focus loss invalidate all old
  // results. Never silently switch expired REAL data to Practice data.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let generation = 0;
      let expected = null;
      let expiryTimer = null;
      const identity = { id: user?.id, role: user?.role };
      const getSelection = () => selectedSession(identity, accessToken);
      const cancelTimer = () => {
        if (expiryTimer !== null) clearTimeout(expiryTimer);
        expiryTimer = null;
      };

      function refresh() {
        if (!active || logoutPending.current) return;
        const n = ++generation;
        cancelTimer();
        expected = getSelection();
        const session = expected;
        const current = () => active && !logoutPending.current && generation === n &&
          sameProfileSession(session, getSelection());
        if (!profileSessionAuthorized(session)) {
          setScopedView({ session, status: session.productMode === "REAL" ? "reauth" : "unavailable" });
          return;
        }
        setScopedView({ session, status: "loading" });
        if (session.productMode === "REAL") {
          expiryTimer = setTimeout(refresh, Math.max(1, session.expiry - Date.now() + 1));
        }
        readProfile(session, current).then(result => {
          if (current() && profileSessionAuthorized(session)) {
            setScopedView({ session, status: "ready", result });
          }
        }).catch(error => {
          if (current()) {
            setScopedView({ session,
              status: session.productMode === "REAL" && profileAuthorizationError(error)
                ? "reauth" : "unavailable" });
          }
        });
      }
      refresh();
      const unsubscribe = subscribePracticeSelection(refresh);
      // The shared mode/grant stores are synchronous, not React stores.
      // Observe changes even if navigation remains on this route.
      const watch = setInterval(() => {
        if (active && !sameProfileSession(expected, getSelection())) refresh();
      }, 250);
      const appState = AppState.addEventListener("change", state => {
        if (state === "active") refresh();
      });
      return () => {
        active = false;
        ++generation;
        cancelTimer();
        clearInterval(watch);
        unsubscribe();
        appState.remove();
        setScopedView(null);
      };
    }, [user?.id, user?.role, accessToken])
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const scope = { ownerId: user?.id, token: accessToken };
      setAccountRecord({ ...scope, status: "loading", value: null });

      async function refreshAccount() {
        try {
          if (!accessToken || !user?.id) {
            throw new Error("AUTH_SESSION_MISSING");
          }
          const identity = await getCurrentUser(accessToken);
          if (!identity?.id ||
              String(identity.id) !== String(user?.id || "")) {
            throw new Error("ACCOUNT_IDENTITY_MISMATCH");
          }
          if (active) {
            setAccountRecord({ ...scope, status: "ready", value: identity });
          }
        } catch {
          if (active) {
            setAccountRecord({ ...scope, status: "unavailable", value: null });
          }
        }
      }

      refreshAccount();
      return () => { active = false; };
    }, [user?.id, accessToken])
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;

      const scope = { ownerId: user?.id, token: accessToken };
      setSubscriptionRecord({ ...scope, status: "loading", value: null });

      async function refreshSubscription() {
        try {
          if (!accessToken || !user?.id) {
            throw new Error("AUTH_SESSION_MISSING");
          }

          const result =
            await getMyRealSubscription(accessToken);

          if (active) {
            setSubscriptionRecord({ ...scope, status: "ready", value: result });
          }
        } catch {
          if (active) {
            setSubscriptionRecord({ ...scope, status: "unavailable", value: null });
          }
        }
      }

      refreshSubscription();

      return () => {
        active = false;
      };
    }, [accessToken, user?.id])
  );

  async function handleLogout() {
    logoutPending.current = true;
    setScopedView(null);
    await logout();
    router.replace("/login");
  }

  const selection = selectedSession(user, accessToken);
  const mode = selection.productMode;
  const same = sameProfileSession(scopedView?.session, selection);
  const viewStatus = !mode || logoutPending.current ? "unavailable"
    : mode === "REAL" && !profileSessionAuthorized(selection) ? "reauth"
      : same ? scopedView.status : "loading";
  const result = viewStatus === "ready" && profileSessionAuthorized(selection)
    ? scopedView.result : null;
  const investor = result?.investor;
  const broker = result?.broker;
  const portfolio = result?.portfolio;
  const dna = investor?.status === "ready" ? investor.value : null;
  const totals = portfolio?.status === "ready" ? portfolio.value : null;
  const links = broker?.status === "ready" ? broker.value : [];
  const name = [accountIdentity?.firstName, accountIdentity?.lastName]
    .filter(Boolean).join(" ") || accountIdentity?.username || user?.username || "N/A";
  const real = mode === "REAL";
  const realUsable = real && viewStatus === "ready" && profileSessionAuthorized(selection);
  const sectionMessage = item => viewStatus === "reauth" ? "Log in to REAL again to view this information."
    : viewStatus === "loading" ? "Loading…"
      : item?.status === "missing" ? "Not configured" : "Unavailable";

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>My Profile</Text>

        <Pressable
          style={styles.dashboardButton}
          onPress={() => router.replace("/(tabs)/dashboard")}
        >
          <Text style={styles.dashboardButtonText}>Dashboard</Text>
        </Pressable>
      </View>

      <Text style={styles.subtitle}>
        Account, investor profile, broker status, and portfolio summary.
      </Text>

      <View style={styles.scopeBanner}>
        <View>
          <Text style={styles.infoLabel}>Active Account</Text>
          <Text style={styles.infoValue}>{user?.username || "N/A"}</Text>
        </View>
        <View style={styles.scopeRight}>
          <Text style={styles.scopeText}>{mode || "Not signed in"}</Text>
          <Text style={styles.infoLabel}>{dna ? labelValue("riskProfile", dna.riskProfile) : sectionMessage(investor)}</Text>
          <Text style={styles.infoLabel}>{links.length
            ? links.length === 1 ? links[0].broker : `${links.length} connected brokers`
            : broker?.status === "missing" ? "No broker connected" : sectionMessage(broker)}</Text>
        </View>
      </View>
      {viewStatus === "reauth" ? (
        <Pressable style={styles.secondary} onPress={() => router.push("/real-password-reauth")}>
          <Text style={styles.secondaryText}>Log in to REAL again</Text>
        </Pressable>
      ) : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {["Account", "Investor", "Broker", "Portfolio"].map((item) => (
          <Pressable key={item} style={[styles.tab, activeSection === item && styles.tabActive]} onPress={() => setActiveSection(item)}>
            <Text style={[styles.tabText, activeSection === item && styles.tabTextActive]}>{item}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {activeSection === "Account" ? <ContainedPanel title="Account" testID="profile-account-panel">
        <View style={styles.cardHeader}>
          <Pressable
            style={styles.editChip}
            onPress={() => router.push("/account-edit")}
          >
            <Text style={styles.editChipText}>Edit</Text>
          </Pressable>
        </View>

        <Info label="Username" value={accountIdentity?.username || user?.username || "N/A"} />
        <Info label="Email" value={accountIdentity?.email || accountFallback(accountStatus)} />
        <Info label="Email Verification" value={verificationLabel(accountIdentity?.emailVerifiedAt, accountStatus)} />
        <Info label="Phone" value={accountIdentity?.phoneNumber || accountFallback(accountStatus)} />
        <Info label="Phone Verification" value={verificationLabel(accountIdentity?.phoneVerifiedAt, accountStatus)} />
        {accountStatus === "ready" &&
          accountIdentity?.id === user?.id &&
          accountIdentity?.role === "USER" &&
          accountIdentity?.status === "ACTIVE" &&
          (!accountIdentity.emailVerifiedAt ||
            !accountIdentity.phoneVerifiedAt) ? (
          <View>
            <Text style={styles.subtitle}>
              You can continue using Practice. Verify both contacts
              before accessing REAL.
            </Text>
            <Pressable
              accessibilityRole="button"
              style={styles.secondary}
              onPress={() => router.push("/verify-registration")}
            >
              <Text style={styles.secondaryText}>
                Verify email and phone
              </Text>
            </Pressable>
          </View>
        ) : null}
        <Info label="User ID" value={accountIdentity?.id || user?.id || "N/A"} />
        <Info
          label="REAL Subscription"
          value={
            subscriptionStatus === "loading"
              ? "Loading..."
              : subscriptionStatus === "unavailable"
                ? "Unavailable"
                : subscription?.status || "Unavailable"
          }
        />
        <Info
          label="Subscription Expiration"
          value={
            subscriptionStatus === "loading"
              ? "Loading..."
              : subscriptionStatus === "unavailable"
                ? "Unavailable"
                : subscription?.expiresAt
                  ? new Date(subscription.expiresAt).toLocaleString()
                  : "N/A"
          }
        />
      </ContainedPanel> : null}

      {activeSection === "Investor" ? <ContainedPanel title={`${mode || ""} Investor Profile`} testID="profile-investor-panel">
        <Info label="Name" value={name} />
        {dna ? <>
          <Info label="Investor Type" value={dna.investorType} />
          <Info label="Goal" value={labelValue("goal", dna.goal)} />
          <Info label="Risk" value={labelValue("riskProfile", dna.riskProfile)} />
          <Info label="Experience" value={labelValue("experience", dna.experience)} />
          <Info label="Time Horizon" value={labelValue("timeHorizon", dna.timeHorizon)} />
          <Info label="Contribution" value={labelValue("contribution", dna.contribution)} />
          <Info label="Market Drop Response" value={labelValue("marketDrop", dna.marketDrop)} />
          <Info label="Planned Contribution Amount" value={`KES ${money(dna.amount)}`} />
          {real ? <Info label="Starting Capital (planning only)" value={dna.startingCapital === null
            ? "Not recorded" : `KES ${money(dna.startingCapital)}`} /> : null}
          <Text style={styles.subtitle}>Confirmed Investor DNA. Account contact information can be corrected under Account → Edit.</Text>
        </> : <Text style={styles.subtitle}>{sectionMessage(investor)}</Text>}
      </ContainedPanel> : null}

      {activeSection === "Broker" ? <ContainedPanel title={`${mode || ""} Broker`} testID="profile-broker-panel">
        {links.length ? links.map(link => (
          <View key={link.id}>
            <Info label="Broker" value={link.broker} />
            <Info label="Status" value={link.status || "Not recorded"} />
            {real ? <>
              <Info label="Client Number" value={link.clientNumber || "Not recorded"} />
              <Info label="CDS Number" value={link.cdsNumber || "Not recorded"} />
            </> : null}
          </View>
        )) : <Text style={styles.subtitle}>{broker?.status === "missing" ? "No broker connected" : sectionMessage(broker)}</Text>}
        {realUsable ? <Pressable style={styles.secondary} onPress={() => router.push("/broker-accounts")}>
          <Text style={styles.secondaryText}>Manage Broker Accounts</Text>
        </Pressable> : null}
      </ContainedPanel> : null}

      {activeSection === "Portfolio" ? <ContainedPanel title={`${mode || ""} Portfolio Summary`} testID="profile-portfolio-panel">
        {totals ? <>
          <Info label="Scope" value={real ? "All REAL broker accounts" : "GDB virtual portfolio"} />
          {!real && totals.openingCapital !== null ? <Info label="Initial Virtual Capital" value={`KES ${money(totals.openingCapital)}`} /> : null}
          <Info label="Available Cash" value={`KES ${money(totals.cash)}`} />
          <Info label="Portfolio Value (holdings)" value={`KES ${money(totals.holdingsValue)}`} />
          <Info label="Net Worth" value={`KES ${money(totals.netWorth)}`} />
          <Info label="Holdings" value={String(totals.holdingsCount)} />
          <Info label="Valuation Source" value={totals.valuationSource} />
          {totals.marketDate ? <Info label="Market Date" value={totals.marketDate} /> : null}
        </> : <Text style={styles.subtitle}>{portfolio?.status === "missing" ? "No verified portfolio uploaded" : sectionMessage(portfolio)}</Text>}
        {realUsable ? <Pressable style={styles.secondary} onPress={() => router.push("/portfolio-hub")}>
          <Text style={styles.secondaryText}>Open Portfolio Hub</Text>
        </Pressable> : null}
      </ContainedPanel> : null}

      {realUsable ? <Pressable
        style={styles.secondary}
        onPress={() => router.push("/portfolio-sync-center")}
      >
        <Text style={styles.secondaryText}>Open Sync Center</Text>
      </Pressable> : null}

      <Pressable style={styles.logout} onPress={handleLogout}>
        <Text style={styles.logoutText}>Logout</Text>
      </Pressable>
    </ScrollView>
  );
}

function accountFallback(status) {
  return status === "loading" ? "Loading..." : "Unavailable";
}

function verificationLabel(timestamp, status) {
  if (status !== "ready") return accountFallback(status);
  return timestamp ? "Verified" : "Not verified";
}

function Info({ label, value }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{String(value || "N/A")}</Text>
    </View>
  );
}

function labelValue(field, value) {
  return REAL_DNA_CHOICES[field]?.find(([key]) => key === value)?.[1] ||
    String(value || "Not set").toLowerCase().replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
}

function money(value) {
  return Number(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#020617" },
  content: { /* PC-030M20AV3R RESPONSIVE CALIBRATION */ width: "100%", maxWidth: 960, alignSelf: "center", padding: 22, paddingTop: 70, paddingBottom: 128 },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12
  },
  title: { color: "white", fontSize: 34, fontWeight: "900" },
  subtitle: { color: "#94a3b8", marginTop: 10, lineHeight: 22 },
  dashboardButton: {
    backgroundColor: "#1e293b",
    borderColor: "#334155",
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14
  },
  dashboardButtonText: { color: "#67e8f9", fontWeight: "900" },
  card: {
    marginTop: 20,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 22,
    padding: 18
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12
  },
  cardTitle: { color: "#67e8f9", fontSize: 18, fontWeight: "900" },
  scopeBanner: { marginTop: 16, padding: 14, backgroundColor: "#0b1a29", borderColor: "#164e63",
    borderWidth: 1, borderRadius: 16, flexDirection: "row", alignItems: "center",
    justifyContent: "space-between", flexWrap: "wrap", gap: 12 },
  scopeRight: { alignItems: "flex-end", flexShrink: 1 },
  scopeText: { color: "#67e8f9", fontWeight: "900" },
  tabs: { gap: 8, marginTop: 18, paddingRight: 8 },
  tab: { minHeight: 42, minWidth: 92, paddingHorizontal: 14, borderRadius: 14, backgroundColor: "#1e293b", alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: "#9333ea" },
  tabText: { color: "#94a3b8", fontWeight: "900" },
  tabTextActive: { color: "white" },
  editChip: {
    backgroundColor: "#1e293b",
    borderColor: "#334155",
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12
  },
  editChipText: { color: "#67e8f9", fontWeight: "900", fontSize: 12 },
  infoRow: {
    borderBottomColor: "#1e293b",
    borderBottomWidth: 1,
    paddingVertical: 12
  },
  infoLabel: { color: "#94a3b8", fontSize: 12 },
  infoValue: { color: "white", fontWeight: "900", marginTop: 4 },
  secondary: {
    marginTop: 16,
    backgroundColor: "#1e293b",
    padding: 16,
    borderRadius: 16
  },
  secondaryText: { color: "#67e8f9", textAlign: "center", fontWeight: "900" },
  logout: {
    marginTop: 24,
    backgroundColor: "rgba(239,68,68,.12)",
    borderColor: "rgba(239,68,68,.35)",
    borderWidth: 1,
    padding: 16,
    borderRadius: 18
  },
  logoutText: { color: "#fca5a5", textAlign: "center", fontWeight: "900" }
});
