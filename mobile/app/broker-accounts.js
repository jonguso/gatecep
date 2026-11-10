import React, { useCallback, useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { router, useFocusEffect } from "expo-router";

import ActiveUserBanner from "../src/components/ActiveUserBanner";
import { ContainedPanel } from "../src/components/mobile/MobileUI";
import { userGetItem, userSetItem } from "../src/services/auth/userStorage";
import { loadBrokerAccounts, migrateLegacyBrokerProfileToCanonicalAccounts, updateBrokerAccountProfile, setDefaultBrokerAccount, disconnectBrokerAccount } from "../src/services/brokers/brokerAccountStore";
import { buildBrokerFeeSchedule, describeBrokerFeeSchedule } from "../src/services/brokers/brokerFeeScheduleManagementService";

const BROKER_ACCOUNTS_KEY = "brokerAccounts";
const DEFAULT_BROKER_KEY = "defaultBrokerProfile";

const AVAILABLE_BROKERS = [
  {
    id: "AIB",
    name: "AIB-AXYS",
    shortName: "AIB",
    bestFor: "All-round NSE execution"
  },
  {
    id: "ABC",
    name: "ABC Capital",
    shortName: "ABC",
    bestFor: "Digital onboarding and research"
  },
  {
    id: "NCBA",
    name: "NCBA Investment Bank",
    shortName: "NCBA",
    bestFor: "Banking integration"
  },
  {
    id: "DYER",
    name: "Dyer & Blair",
    shortName: "Dyer",
    bestFor: "Full-service advisory"
  },
  {
    id: "FAIDA",
    name: "Faida Investment Bank",
    shortName: "Faida",
    bestFor: "Retail investor access"
  }
];

// PC-030M20AV3K RESPONSIVE CALIBRATION
export default function BrokerAccounts() {
  const [accounts, setAccounts] = useState([]);
  const [activePanel, setActivePanel] = useState("connected");
  const [editingBroker, setEditingBroker] = useState(null);
  const [form, setForm] = useState({
    accountNumber: "",
    cdsNumber: "",
    nickname: "",
    commissionRatePct: "",
    otherChargesRatePct: "",
    minimumCommission: "",
    fixedCharges: "",
    feeCurrency: "KES",
    feeSource: "",
    feeVerifiedAt: "",
    feeVerificationConfirmed: false
  });

  useFocusEffect(
    useCallback(() => {
      load();
    }, [])
  );

  async function load() {
    let canonical = await loadBrokerAccounts();
    if (!canonical.length) {
      const migration = await migrateLegacyBrokerProfileToCanonicalAccounts();
      canonical = migration?.accounts || [];
    }
    setAccounts(Array.isArray(canonical) ? canonical : []);
  }

  const activeAccounts = useMemo(() => {
    return accounts.filter(
      (item) =>
        item.connected === true &&
        item.linked === true &&
        !["INACTIVE", "DISCONNECTED", "SUSPENDED"].includes(
          String(item.status || "").toUpperCase()
        )
    );
  }, [accounts]);

  const connectedIds = useMemo(() => {
    return activeAccounts.map((item) => item.brokerId || item.id);
  }, [activeAccounts]);

  const availableBrokers = useMemo(() => {
  return AVAILABLE_BROKERS.filter(
    (broker) => !connectedIds.includes(broker.id)
  );
}, [connectedIds]);

  const defaultBroker = accounts.find((item) => item.defaultBroker);

  function startConnect(broker) {
    const existing = accounts.find(
      item => item.id === broker.id
    );

    // Broker registry IDs are not account identities.
    // Never select the first account sharing a broker ID.
    if (!existing) {
      Alert.alert(
        "Broker registration required",
        "Select an existing account card to edit, or use Broker Profile to register a new real broker."
      );
      return;
    }

    setEditingBroker(existing);

    setForm({
      accountNumber: existing?.clientNumber || existing?.accountNumber || "",
      cdsNumber: existing?.cdsNumber || "",
      nickname: existing?.nickname || broker.shortName || broker.name,
      commissionRatePct: existing?.feeSchedule?.commissionRatePct != null ? String(existing.feeSchedule.commissionRatePct) : "",
      otherChargesRatePct: existing?.feeSchedule?.otherChargesRatePct != null ? String(existing.feeSchedule.otherChargesRatePct) : "",
      minimumCommission: existing?.feeSchedule?.minimumCommission != null ? String(existing.feeSchedule.minimumCommission) : "",
      fixedCharges: existing?.feeSchedule?.fixedCharges != null ? String(existing.feeSchedule.fixedCharges) : "",
      feeCurrency: existing?.feeSchedule?.currency || "KES",
      feeSource: existing?.feeSchedule?.source || "",
      feeVerifiedAt: existing?.feeSchedule?.verifiedAt || "",
      feeVerificationConfirmed: existing?.feeSchedule?.verified === true
    });
  }

  async function saveBrokerConnection() {
    if (!editingBroker) return;

    const existing = accounts.find(
      item => item.id === editingBroker.id
    );

    if (!existing) {
      Alert.alert(
        "Broker registration required",
        "Use Broker Profile to register a new real broker."
      );
      return;
    }

    if (
      form.accountNumber.trim() !==
        String(existing.clientNumber || existing.accountNumber || "").trim() ||
      form.cdsNumber.trim() !==
        String(existing.cdsNumber || "").trim()
    ) {
      Alert.alert(
        "Broker identity protected",
        "Client ID and CDS identity cannot be changed here."
      );
      return;
    }

    const hasAnyFeeInput = Boolean(
      String(form.commissionRatePct || "").trim() ||
      String(form.otherChargesRatePct || "").trim() ||
      String(form.minimumCommission || "").trim() ||
      String(form.fixedCharges || "").trim() ||
      String(form.feeSource || "").trim() ||
      String(form.feeVerifiedAt || "").trim()
    );

    const feeSchedule = hasAnyFeeInput
      ? buildBrokerFeeSchedule({
          commissionRatePct: form.commissionRatePct,
          otherChargesRatePct: form.otherChargesRatePct,
          minimumCommission: form.minimumCommission,
          fixedCharges: form.fixedCharges,
          currency: form.feeCurrency || "KES",
          source: form.feeSource,
          verifiedAt: form.feeVerifiedAt,
          verificationConfirmed: form.feeVerificationConfirmed === true
        })
      : (existing.feeSchedule || null);

    try {
      await updateBrokerAccountProfile({
        accountId: existing.id,
        expectedUpdatedAt: editingBroker.updatedAt,
        nickname: form.nickname.trim() || existing.nickname,
        feeSchedule
      });

      await load();
      setEditingBroker(null);

      Alert.alert(
        "Broker Profile Updated",
        "Nickname and fee schedule saved."
      );
    } catch (error) {
      const stale = String(error?.message || "").includes(
        "BROKER_PROFILE_STALE_RELOAD_REQUIRED"
      );

      Alert.alert(
        stale ? "Broker Profile Changed" : "Unable to Save",
        stale
          ? "This broker account changed while you were editing. Reload the account before trying again."
          : String(error?.message || "Broker profile update failed.")
      );

      if (stale) {
        await load();
        setEditingBroker(null);
      }
    }
  }

  async function setDefaultBroker(account) {
    try {
      await setDefaultBrokerAccount(account.id);
      await load();
    } catch (error) {
      Alert.alert(
        "Unable to Change Default Broker",
        String(error?.message || "Default broker update failed.")
      );
    }
  }

  async function disconnectBroker(account) {
    Alert.alert(
      "Disconnect Broker",
      `Disconnect ${account.name || account.brokerName || account.nickname}? This will not delete portfolio history.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: async () => {
            try {
              await disconnectBrokerAccount(account.id);
              await load();
            } catch (error) {
              Alert.alert(
                "Unable to Disconnect Broker",
                String(error?.message || "Broker disconnect failed.")
              );
            }
          }
        }
      ]
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Broker Accounts</Text>

        <Pressable
          style={styles.dashboardButton}
          onPress={() => router.replace("/(tabs)/dashboard")}
        >
          <Text style={styles.dashboardButtonText}>Dashboard</Text>
        </Pressable>
      </View>

      <Text style={styles.subtitle}>
        Connect broker profiles so GateCEP can route orders and later sync
        holdings, cash, trades, and confirmations.
      </Text>

      <ActiveUserBanner />

      <View style={styles.summaryCard}>
        <Metric label="Connected" value={String(accounts.length)} />
        <Metric
          label="Default Broker"
          value={defaultBroker?.shortName || defaultBroker?.name || "None"}
        />
        <Metric label="Execution Mode" value="Broker-Agnostic" />
        <Metric label="API Status" value="Manual Now" />
      </View>

      {editingBroker ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Connect {editingBroker.name}</Text>

          <Text style={styles.label}>Nickname</Text>
          <TextInput
            value={form.nickname}
            onChangeText={(value) => setForm({ ...form, nickname: value })}
            placeholder="Main Broker"
            placeholderTextColor="#64748b"
            style={styles.input}
          />

          <Text style={styles.label}>Broker Account / Client Number</Text>
          <TextInput
            value={form.accountNumber}
            onChangeText={(value) =>
              setForm({ ...form, accountNumber: value })
            }
            placeholder="Optional for now"
            placeholderTextColor="#64748b"
            style={styles.input}
          />

          <Text style={styles.label}>
  CDS Number (Optional)
</Text>
          <TextInput
            value={form.cdsNumber}
            onChangeText={(value) => setForm({ ...form, cdsNumber: value })}
            placeholder="Optional for now"
            placeholderTextColor="#64748b"
            style={styles.input}
          />

          <View style={styles.feePanel}>
            <Text style={styles.feeTitle}>Broker Fee Schedule</Text>
            <Text style={styles.small}>Optional. GateCEP only uses these charges when you confirm they were checked against broker-published evidence.</Text>

            <Text style={styles.label}>Commission Rate (%)</Text>
            <TextInput value={form.commissionRatePct} onChangeText={(value) => setForm({ ...form, commissionRatePct: value })} keyboardType="decimal-pad" placeholder="e.g. 1.30" placeholderTextColor="#64748b" style={styles.input} />

            <Text style={styles.label}>Other Charges Rate (%)</Text>
            <TextInput value={form.otherChargesRatePct} onChangeText={(value) => setForm({ ...form, otherChargesRatePct: value })} keyboardType="decimal-pad" placeholder="e.g. 0.34" placeholderTextColor="#64748b" style={styles.input} />

            <Text style={styles.label}>Minimum Commission (KES)</Text>
            <TextInput value={form.minimumCommission} onChangeText={(value) => setForm({ ...form, minimumCommission: value })} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#64748b" style={styles.input} />

            <Text style={styles.label}>Fixed Charges (KES)</Text>
            <TextInput value={form.fixedCharges} onChangeText={(value) => setForm({ ...form, fixedCharges: value })} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#64748b" style={styles.input} />

            <Text style={styles.label}>Evidence Source</Text>
            <TextInput value={form.feeSource} onChangeText={(value) => setForm({ ...form, feeSource: value })} placeholder="Broker-published tariff / statement reference" placeholderTextColor="#64748b" style={styles.input} />

            <Text style={styles.label}>Verified Date</Text>
            <TextInput value={form.feeVerifiedAt} onChangeText={(value) => setForm({ ...form, feeVerifiedAt: value })} placeholder="YYYY-MM-DD" placeholderTextColor="#64748b" style={styles.input} />

            <Pressable style={[styles.verifyRow, form.feeVerificationConfirmed && styles.verifyRowActive]} onPress={() => setForm({ ...form, feeVerificationConfirmed: !form.feeVerificationConfirmed })}>
              <Text style={styles.verifyMark}>{form.feeVerificationConfirmed ? "✓" : "○"}</Text>
              <Text style={styles.verifyText}>I verified these fee values against the evidence source above.</Text>
            </Pressable>

            {form.feeVerificationConfirmed && (!String(form.feeSource || "").trim() || !String(form.feeVerifiedAt || "").trim()) ? (
              <Text style={styles.feeWarning}>Evidence source and verified date are required before GateCEP can mark this fee schedule verified.</Text>
            ) : null}
          </View>

          <Pressable style={styles.primary} onPress={saveBrokerConnection}>
            <Text style={styles.primaryText}>Save Broker Profile</Text>
          </Pressable>

          <Pressable
            style={styles.secondary}
            onPress={() => setEditingBroker(null)}
          >
            <Text style={styles.secondaryText}>Cancel</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.panelTabs}>
        <Pressable
          style={[styles.panelTab, activePanel === "connected" && styles.panelTabActive]}
          onPress={() => setActivePanel("connected")}
        >
          <Text style={[styles.panelTabText, activePanel === "connected" && styles.panelTabTextActive]}>
            Connected ({activeAccounts.length})
          </Text>
        </Pressable>
        <Pressable
          style={[styles.panelTab, activePanel === "available" && styles.panelTabActive]}
          onPress={() => setActivePanel("available")}
        >
          <Text style={[styles.panelTabText, activePanel === "available" && styles.panelTabTextActive]}>
            Available ({availableBrokers.length})
          </Text>
        </Pressable>
      </View>

      {activePanel === "connected" ? (
      <ContainedPanel title="Connected Brokers" subtitle="Scroll linked broker accounts" emptyMessage="No brokers connected yet. Open Available to add one." testID="connected-brokers-panel">
        {accounts.length === 0 ? (
          null
        ) : (
          accounts.map((account) => (
            <View key={account.id} style={styles.accountCard}>
              <View style={styles.accountTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.brokerName}>{account.name}</Text>
                  <Text style={styles.small}>
                    {account.nickname} • {account.status}
                  </Text>
                </View>

                <Text
                  style={
                    account.defaultBroker
                      ? styles.defaultBadge
                      : styles.connectedBadge
                  }
                >
                  {account.status === "INACTIVE" || account.connected === false
                    ? "INACTIVE"
                    : account.defaultBroker
                      ? "DEFAULT"
                      : "CONNECTED"}
                </Text>
              </View>

              <Text style={styles.detail}>
  CDS: {account.cdsNumber || "Not Provided"}
</Text>
        
              <Text style={styles.detail}>
                API Mode: {account.apiMode || "PENDING_BROKER_API"}
              </Text>

              <Text style={styles.detail}>Fee Evidence: {describeBrokerFeeSchedule(account.feeSchedule).label}</Text>
              {account?.feeSchedule?.verified === true ? (
                <Text style={styles.detail}>Verified: {account.feeSchedule.verifiedAt || "N/A"} - {account.feeSchedule.source || "N/A"}</Text>
              ) : null}

              <View style={styles.buttonRow}>
                {activeAccounts.some(
                  (item) => item.id === account.id
                ) && !account.defaultBroker ? (
                  <Pressable
                    style={styles.smallButton}
                    onPress={() => setDefaultBroker(account)}
                  >
                    <Text style={styles.smallButtonText}>Set Default</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  style={styles.smallButton}
                  onPress={() => startConnect(account)}
                >
                  <Text style={styles.smallButtonText}>Edit</Text>
                </Pressable>

                <Pressable
                  style={styles.dangerSmallButton}
                  onPress={() => disconnectBroker(account)}
                >
                  <Text style={styles.dangerSmallText}>Disconnect</Text>
                </Pressable>
              </View>
            </View>
          ))
        )}
      </ContainedPanel>
      ) : (

      <ContainedPanel title="Available Brokers" subtitle="Scroll supported brokers" emptyMessage="All supported brokers are already connected." testID="available-brokers-panel">

  {availableBrokers.length === 0 ? (
    null
  ) : (
    availableBrokers.map((broker) => (
      <View key={broker.id} style={styles.availableRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.brokerName}>{broker.name}</Text>
          <Text style={styles.small}>{broker.bestFor}</Text>
        </View>

        <Pressable
          style={styles.connectButton}
          onPress={() => router.push("/broker-profile")}
        >
          <Text style={styles.connectButtonText}>Connect</Text>
        </Pressable>
      </View>
    ))
  )}
</ContainedPanel>
      )}
         
      <Pressable
  style={styles.primary}
  onPress={() => router.replace("/(tabs)/trading")}
>
  <Text style={styles.primaryText}>Return to Trading</Text>
</Pressable>

    </ScrollView>
  );
}

function Metric({ label, value }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{String(value || "N/A")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  feePanel: { marginTop: 18, backgroundColor: "#020617", borderColor: "#334155", borderWidth: 1, borderRadius: 16, padding: 14 },
  feeTitle: { color: "#67e8f9", fontWeight: "900", fontSize: 16 },
  verifyRow: { marginTop: 16, flexDirection: "row", gap: 10, alignItems: "center", backgroundColor: "#0f172a", borderColor: "#334155", borderWidth: 1, borderRadius: 14, padding: 12 },
  verifyRowActive: { borderColor: "#22c55e", backgroundColor: "rgba(34,197,94,.10)" },
  verifyMark: { color: "#67e8f9", fontSize: 18, fontWeight: "900" },
  verifyText: { color: "#cbd5e1", flex: 1, lineHeight: 18 },
  feeWarning: { color: "#fde68a", marginTop: 10, lineHeight: 18, fontSize: 12 },
  screen: { flex: 1, backgroundColor: "#020617" },
  content: { width: "100%", maxWidth: 960, alignSelf: "center", padding: 22, paddingTop: 70, paddingBottom: 128 },
  headerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12
  },
  title: { color: "white", fontSize: 32, fontWeight: "900", flex: 1 },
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
  summaryCard: {
    marginTop: 20,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 22,
    padding: 18,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10
  },
  metric: {
    width: "47%",
    flexGrow: 1,
    minWidth: 140,
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 16,
    padding: 14
  },
  metricLabel: { color: "#94a3b8", fontSize: 12 },
  metricValue: {
    color: "white",
    fontWeight: "900",
    marginTop: 6,
    fontSize: 13
  },
  card: {
    marginTop: 20,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 22,
    padding: 18
  },
  cardTitle: {
    color: "#67e8f9",
    fontSize: 18,
    fontWeight: "900",
    marginBottom: 12
  },
  panelTabs: { flexDirection: "row",
    flexWrap: "wrap", gap: 10, marginTop: 20 },
  panelTab: { flex: 1, minHeight: 44, borderRadius: 14, backgroundColor: "#1e293b", alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  panelTabActive: { backgroundColor: "#9333ea" },
  panelTabText: { color: "#94a3b8", fontWeight: "900", fontSize: 12 },
  panelTabTextActive: { color: "white" },
  body: {
    color: "#cbd5e1",
    marginTop: 8,
    lineHeight: 21
  },
  label: {
    color: "#94a3b8",
    marginTop: 14,
    marginBottom: 7,
    fontSize: 12
  },
  input: {
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    color: "white"
  },
  accountCard: {
    marginTop: 14,
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 18,
    padding: 14
  },
  accountTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12
  },
  brokerName: {
    color: "white",
    fontWeight: "900",
    fontSize: 16
  },
  small: {
    color: "#94a3b8",
    marginTop: 4,
    fontSize: 12
  },
  detail: {
    color: "#cbd5e1",
    marginTop: 8,
    fontSize: 12
  },
  defaultBadge: {
    color: "#86efac",
    fontWeight: "900",
    fontSize: 11
  },
  connectedBadge: {
    color: "#67e8f9",
    fontWeight: "900",
    fontSize: 11
  },
  buttonRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 14
  },
  smallButton: {
    backgroundColor: "#1e293b",
    borderColor: "#334155",
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12
  },
  smallButtonText: {
    color: "#67e8f9",
    fontWeight: "900",
    fontSize: 12
  },
  dangerSmallButton: {
    backgroundColor: "rgba(239,68,68,.12)",
    borderColor: "rgba(239,68,68,.35)",
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12
  },
  dangerSmallText: {
    color: "#fca5a5",
    fontWeight: "900",
    fontSize: 12
  },
  availableRow: {
    marginTop: 12,
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 18,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  connectButton: {
    backgroundColor: "#9333ea",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12
  },
  connectButtonText: {
    color: "white",
    fontWeight: "900",
    fontSize: 12
  },
  connectedButton: {
    backgroundColor: "#1e293b",
    borderColor: "#334155",
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12
  },
  connectedButtonText: {
    color: "#67e8f9",
    fontWeight: "900",
    fontSize: 12
  },
  primary: {
    marginTop: 22,
    backgroundColor: "#9333ea",
    padding: 18,
    borderRadius: 18
  },
  primaryText: {
    color: "white",
    textAlign: "center",
    fontWeight: "900"
  },
  secondary: {
    marginTop: 14,
    backgroundColor: "#1e293b",
    padding: 16,
    borderRadius: 18
  },
  secondaryText: {
    color: "#67e8f9",
    textAlign: "center",
    fontWeight: "900"
  }
});
