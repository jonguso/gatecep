import React, { useCallback, useState } from "react";
import {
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
import { getInvestorProfile } from "../src/features/profile/api/investorProfileApi";
import { loadUnifiedPortfolio } from "../src/portfolio/unifiedPortfolioApi";
import { getUserCash } from "../src/features/cash/api/userCashApi";
import { getUserBrokers } from "../src/features/brokers/api/userBrokerApi";
import { userGetItem } from "../src/services/auth/userStorage";
import ActiveUserBanner from "../src/components/ActiveUserBanner";
import { ContainedPanel } from "../src/components/mobile/MobileUI";
import {
  mergeProfileSources
} from "../src/features/profile/investorProfileContract";

export default function MyProfile() {
  const { user, accessToken, logout } = useAuth();

  const [profile, setProfile] = useState(null);
  const [broker, setBroker] = useState(null);
  const [cash, setCash] = useState(0);
  const [portfolioValue, setPortfolioValue] = useState(0);
  const [activeSection, setActiveSection] = useState("Account");
  const [accountIdentity, setAccountIdentity] = useState(null);
  const [accountStatus, setAccountStatus] = useState("loading");
  const [subscription, setSubscription] = useState(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState("loading");

  useFocusEffect(
    useCallback(() => {
      load();
    }, [])
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setAccountIdentity(null);
      setAccountStatus("loading");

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
            setAccountIdentity(identity);
            setAccountStatus("ready");
          }
        } catch {
          if (active) {
            setAccountIdentity(null);
            setAccountStatus("unavailable");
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

      setSubscription(null);
      setSubscriptionStatus("loading");

      async function refreshSubscription() {
        try {
          if (!accessToken || !user?.id) {
            throw new Error("AUTH_SESSION_MISSING");
          }

          const result =
            await getMyRealSubscription(accessToken);

          if (active) {
            setSubscription(result);
            setSubscriptionStatus("ready");
          }
        } catch {
          if (active) {
            setSubscription(null);
            setSubscriptionStatus("unavailable");
          }
        }
      }

      refreshSubscription();

      return () => {
        active = false;
      };
    }, [accessToken, user?.id])
  );

  async function load() {
    try {
      const [investor, localProfileRaw, portfolio, cashResult, brokerResult] =
        await Promise.all([
          getInvestorProfile().catch(() => ({ profile: null })),
          userGetItem("investorProfile").catch(() => null),
          loadUnifiedPortfolio().catch(() => ({ holdings: [] })),
          getUserCash().catch(() => ({ summary: { totalCash: 0 } })),
          getUserBrokers().catch(() => ({ brokers: [] }))
        ]);

      const localProfile = localProfileRaw
        ? JSON.parse(localProfileRaw)
        : {};
      const cloudProfile =
        investor?.profile ||
        investor?.investorProfile ||
        investor ||
        {};
      const investorProfile = mergeProfileSources(
        cloudProfile,
        localProfile
      );

      const holdings = portfolio?.holdings || [];
      const brokerList = Array.isArray(brokerResult)
        ? brokerResult
        : brokerResult?.brokers || [];

      setProfile(investorProfile);
      setBroker(brokerList.length ? brokerList[0] : null);
      setCash(Number(cashResult?.summary?.totalCash || 0));

      setPortfolioValue(
        holdings.reduce(
          (sum, h) => sum + Number(h.marketValue || h.value || 0),
          0
        )
      );
    } catch (error) {
      console.log("My profile load error:", error.message);
    }
  }

  async function handleLogout() {
    await logout();
    router.replace("/login");
  }

  const constraints = profile?.constraints || {};
const displayName =
  constraints.name ||
  profile?.name ||
  user?.username ||
  user?.email?.split("@")[0] ||
  "Unknown";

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

      <ActiveUserBanner />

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

      {activeSection === "Investor" ? <ContainedPanel title="Investor Profile" testID="profile-investor-panel">
        <View style={styles.cardHeader}>
          <Pressable
            style={styles.editChip}
            onPress={() => router.push("/investor-profile-edit")}
          >
            <Text style={styles.editChipText}>Edit</Text>
          </Pressable>
        </View>

        <Info label="Name" value={profile?.name || constraints.name || displayName || "User"} />
        <Info label="Goal" value={profile?.goal || "Not set"} />
        <Info label="Risk" value={profile?.risk || "Not set"} />
        <Info label="Experience" value={profile?.experience || "Not set"} />
        <Info label="Time Horizon" value={profile?.timeHorizon || profile?.time_horizon || "Not set"} />
        <Info label="Contribution" value={profile?.contribution || "Not set"} />
        <Info label="Market Drop Response" value={profile?.marketDrop || constraints.marketDrop || "Not set"} />
        <Info
          label={
            profile?.contribution === "Monthly"
              ? "Monthly Contribution Amount"
              : profile?.contribution === "Quarterly"
                ? "Quarterly Contribution Amount"
                : "Contribution Amount"
          }
          value={`KES ${money(profile?.amount ?? constraints.amount ?? 0)}`}
        />
      </ContainedPanel> : null}

      {activeSection === "Broker" ? <ContainedPanel title="Broker" testID="profile-broker-panel">
        <Info
          label="Status"
          value={broker ? "Connected / Profile Added" : "No broker connected"}
        />
        <Info label="Broker" value={broker?.broker || broker?.brokerName || broker?.name || "N/A"} />
        <Info label="Client Number" value={broker?.clientNumber || "N/A"} />
        <Info label="CDS Number" value={broker?.cdsNumber || "N/A"} />

        <Pressable
          style={styles.secondary}
          onPress={() => router.push("/broker-accounts")}
        >
          <Text style={styles.secondaryText}>Update Broker Profile</Text>
        </Pressable>
      </ContainedPanel> : null}

      {activeSection === "Portfolio" ? <ContainedPanel title="Portfolio Summary" testID="profile-portfolio-panel">
        <Info label="Available Cash" value={`KES ${money(cash)}`} />
        <Info label="Portfolio Value" value={`KES ${money(portfolioValue)}`} />

        <Pressable
          style={styles.secondary}
          onPress={() => router.push("/portfolio-hub")}
        >
          <Text style={styles.secondaryText}>Open Portfolio Hub</Text>
        </Pressable>
      </ContainedPanel> : null}

      <Pressable
        style={styles.secondary}
        onPress={() => router.push("/portfolio-sync-center")}
      >
        <Text style={styles.secondaryText}>Open Sync Center</Text>
      </Pressable>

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

function money(value) {
  return Number(value || 0).toLocaleString(undefined, {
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
