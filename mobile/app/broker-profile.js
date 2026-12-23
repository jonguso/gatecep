import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { realOnboardingEnabled, shouldResumeInitialRealSetup } from "../src/features/investor-dna/realEntrySetupRuntime";
import {
  userGetItem,
  userSetItem
} from "../src/services/auth/userStorage";
import { getStoredUser } from "../src/features/auth/storage/authStorage";
import { addUserBroker } from "../src/features/brokers/api/userBrokerApi";
import { BROKERS, getDefaultBroker } from "../src/constants/brokers";
import { upsertBrokerAccount, resolveCanonicalBrokerId } from "../src/services/brokers/brokerAccountStore";
import { ContainedPanel } from "../src/components/mobile/MobileUI";

const brokers = [
"GATECEP-DEMO",
"AIB-AXYS",
"ABC",
"Dyer & Blair",
"NCBA Investment Bank",
"Standard Investment Bank",
"Other"
];

// PC-030M20AV3K RESPONSIVE CALIBRATION
export default function BrokerProfile() {
  const params = useLocalSearchParams();
  const initialRealSetup = params?.entry === "REAL_SETUP";
  const [form, setForm] = useState({
    broker: initialRealSetup ? "" : getDefaultBroker().code,
    clientNumber: "",
    cdsNumber: "",
    brokerEmail: ""
  });

  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const saveInProgressRef = useRef(false);
  const confirmedRegistrationRef = useRef(null);

  useEffect(() => {
    if (initialRealSetup) {
      confirmedRegistrationRef.current = null;
      setForm({ broker: "", clientNumber: "", cdsNumber: "", brokerEmail: "" });
      setStatus("");
      return;
    }
    loadExistingProfile();
  }, [initialRealSetup]);

  async function requireInitialSetupSession() {
    if (!initialRealSetup) return;
    if (!realOnboardingEnabled() || !await shouldResumeInitialRealSetup()) {
      throw new Error("REAL account setup is no longer authorized. Return to REAL setup.");
    }
  }

  async function loadExistingProfile() {
    try {
      const raw = await userGetItem("brokerProfile");

      if (raw) {
        const saved = JSON.parse(raw);

        setForm({
          broker: saved.broker || saved.name || saved.brokerName || "AIB-AXYS",
          clientNumber: saved.clientNumber || "",
          cdsNumber: saved.cdsNumber || "",
          brokerEmail: saved.brokerEmail || ""
        });

        setStatus("Existing broker profile loaded.");
      }
    } catch (error) {
      setStatus(`Could not load broker profile: ${error.message}`);
    }
  }

  async function saveProfile() {
    if (saveInProgressRef.current) return false;

    const selectedBroker = BROKERS.find(
      (item) => item.code === form.broker
    );

    if (!selectedBroker) {
      Alert.alert(
        "Broker selection required",
        "Select a supported broker."
      );
      return false;
    }

    const isPractice = selectedBroker.type === "demo";
    if (initialRealSetup && selectedBroker.type !== "broker") {
      Alert.alert("REAL broker required", "Select a supported REAL broker.");
      return false;
    }

    const clientNumber = String(
      form.clientNumber || ""
    ).trim();

    const cdsNumber = String(
      form.cdsNumber || ""
    ).trim();

    if (!isPractice && selectedBroker.type !== "broker") {
      Alert.alert(
        "Broker unavailable",
        "This broker is not yet supported for account registration."
      );
      return false;
    }

    if (!isPractice && (!clientNumber || !cdsNumber)) {
      Alert.alert(
        "Broker identity required",
        "Enter your broker client ID and investor CDS number."
      );
      return false;
    }

    saveInProgressRef.current = true;
    setSaving(true);
    let registrationConfirmed = false;

    try {
      await requireInitialSetupSession();
      let cloudBroker = null;

      if (!isPractice) {
        const authUser = await getStoredUser();
        const authenticatedUserId = String(
          authUser?.id || ""
        ).trim().toLowerCase();

        if (!authenticatedUserId) {
          confirmedRegistrationRef.current = null;
          throw new Error(
            "An authenticated user identity is required to register a broker."
          );
        }

        const identityKey = JSON.stringify([
          authenticatedUserId,
          selectedBroker.code,
          clientNumber,
          cdsNumber
        ]);

        const cached = confirmedRegistrationRef.current;

        if (cached?.identityKey === identityKey) {
          cloudBroker = cached.cloudBroker;
        } else {
          confirmedRegistrationRef.current = null;
          await requireInitialSetupSession();
          cloudBroker = await addUserBroker({
            broker: selectedBroker.code,
            clientNumber,
            cdsNumber
          });
        }

        if (
          !cloudBroker ||
          !cloudBroker.id ||
          !cloudBroker.userId ||
          String(cloudBroker.userId).trim().toLowerCase() !== authenticatedUserId ||
          cloudBroker.broker !== selectedBroker.code ||
          String(cloudBroker.clientNumber || "").trim() !== clientNumber ||
          String(cloudBroker.cdsNumber || "").trim() !== cdsNumber
        ) {
          throw new Error(
            "Broker registration response did not confirm the requested identity."
          );
        }
        confirmedRegistrationRef.current = {
          identityKey,
          cloudBroker
        };
        registrationConfirmed = true;
      }

      if (cloudBroker) {
        const currentAuthUser = await getStoredUser();
        const currentAuthUserId = String(
          currentAuthUser?.id || ""
        ).trim().toLowerCase();

        if (
          currentAuthUserId !==
          String(cloudBroker.userId).trim().toLowerCase()
        ) {
          confirmedRegistrationRef.current = null;
          throw new Error(
            "Authenticated user changed during broker registration."
          );
        }
      }

      const baseProfile = {
        id: cloudBroker?.id || "GATECEP_PRACTICE",
        broker: selectedBroker.code,
        name: selectedBroker.name,
        brokerName: selectedBroker.name,
        nickname: selectedBroker.name,
        clientNumber: isPractice ? "" : clientNumber,
        cdsNumber: isPractice ? "" : cdsNumber,
        brokerEmail: String(form.brokerEmail || "").trim(),
        defaultBroker: true,
        linked: !isPractice,
        connected: true,
        status: isPractice ? "PRACTICE" : "ACTIVE",
        connectionMode: isPractice
          ? "PRACTICE"
          : "MANUAL_PROFILE",
        verificationMode: isPractice
          ? "PRACTICE"
          : "STATEMENT_MATCH",
        source: isPractice
          ? "LOCAL_PRACTICE"
          : "CLOUD_CONFIRMED",
        updatedAt: new Date().toISOString()
      };

      const assertRegistrationUser = async () => {
        await requireInitialSetupSession();
        if (!cloudBroker) return;

        const activeUser = await getStoredUser();
        const activeUserId = String(
          activeUser?.id || ""
        ).trim().toLowerCase();

        if (
          !activeUserId ||
          activeUserId !==
            String(cloudBroker.userId).trim().toLowerCase()
        ) {
          confirmedRegistrationRef.current = null;
          throw new Error(
            "Authenticated user changed during broker profile synchronization."
          );
        }
      };

      await assertRegistrationUser();

      const previousRaw = await userGetItem("brokerProfiles");

      let profiles = [];

      if (previousRaw) {
        try {
          const parsed = JSON.parse(previousRaw);
          if (Array.isArray(parsed)) profiles = parsed;
        } catch {
          throw new Error(
            "Existing broker profiles could not be read safely."
          );
        }
      }

      const existingIndex = profiles.findIndex(
        (item) =>
          item?.broker === baseProfile.broker &&
          String(item?.clientNumber || "").trim() ===
            baseProfile.clientNumber
      );

      if (existingIndex >= 0) {
        profiles[existingIndex] = {
          ...profiles[existingIndex],
          ...baseProfile
        };
      } else {
        profiles.push(baseProfile);
      }

      await assertRegistrationUser();

      if (cloudBroker) {
        await upsertBrokerAccount({
          brokerId: resolveCanonicalBrokerId(
            selectedBroker.code
          ),
          brokerName: selectedBroker.name,
          clientNumber,
          cloudBrokerId: cloudBroker.id,
          cdsNumber: cloudBroker.cdsNumber,
          nickname: selectedBroker.name,
          defaultBroker: true,
          status: "ACTIVE",
          connectionMode: "MANUAL_PROFILE",
          apiMode: "PENDING_BROKER_API"
        });
      }

      await assertRegistrationUser();
        await userSetItem(
        "brokerProfiles",
        JSON.stringify(profiles)
      );

      await assertRegistrationUser();
        await userSetItem(
        "brokerProfile",
        JSON.stringify(baseProfile)
      );

      if (isPractice) {
        await assertRegistrationUser();
        await userSetItem(
          "defaultBrokerProfile",
          JSON.stringify(baseProfile)
        );
      }

      await assertRegistrationUser();
        await userSetItem("brokerProfileSkipped", "false");

      if (cloudBroker) {
        await assertRegistrationUser();
        await userSetItem(
          "cloudBrokerProfile",
          JSON.stringify(cloudBroker)
        );
      }

      await assertRegistrationUser();

      setStatus(
        isPractice
          ? "GateCEP Practice profile saved."
          : "Broker registration confirmed and profile saved."
      );

      confirmedRegistrationRef.current = null;
      return true;

    } catch (error) {
      setStatus(
        registrationConfirmed
          ? `Broker registration confirmed, but local synchronization is incomplete: ${error.message}`
          : `Save failed: ${error.message}`
      );

      Alert.alert(
        registrationConfirmed
          ? "Local synchronization incomplete"
          : "Save failed",
        registrationConfirmed
          ? `${error.message} Retry Save to complete local synchronization.`
          : error.message
      );

      return false;

    } finally {
      saveInProgressRef.current = false;
      setSaving(false);
    }
  }

  async function saveAndContinue() {
    const ok = await saveProfile();
    if (!ok) return;

    if (initialRealSetup) {
      try {
        await requireInitialSetupSession();
        router.replace("/portfolio-sync-center");
      } catch (error) {
        setStatus(error?.message || "Return to REAL setup and verify the broker.");
      }
      return;
    }

    router.push("/broker-upload");
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Broker Profile</Text>

        <Pressable
          style={styles.dashboardButton}
          onPress={() => router.replace(initialRealSetup ? "/real-entry-setup" : "/(tabs)/dashboard")}
        >
          <Text style={styles.dashboardButtonText}>{initialRealSetup ? "REAL Setup" : "Dashboard"}</Text>
        </Pressable>
      </View>

      <Text style={styles.subtitle}>
        Compatibility profile for statement matching. Linked broker accounts,
        fee evidence and execution readiness are managed in Broker Accounts.
      </Text>

      <ContainedPanel title="Broker Identity" subtitle="Scroll to review and save broker matching details" minHeight={420} maxHeight={610} heightRatio={0.66} testID="broker-profile-form-panel">

      <View style={styles.notice}>
        <Text style={styles.noticeTitle}>Informational Only</Text>
        <Text style={styles.noticeText}>
          Gatecep uses this information to reduce statement mix-ups, especially
          if you use more than one broker.
        </Text>
      </View>

      <Text style={styles.label}>Broker</Text>

      <View style={styles.brokerGrid}>
        {BROKERS.filter(broker => !initialRealSetup || broker.type === "broker").map((broker) => {
  const active = form.broker === broker.code;

  return (
    <Pressable
      key={broker.code}
      onPress={() => setForm({ ...form, broker: broker.code })}
      style={[styles.brokerOption, active && styles.brokerOptionActive]}
    >
      <Text
        style={[
          styles.brokerOptionText,
          active && styles.brokerOptionTextActive
        ]}
      >
        {broker.name}
      </Text>
    </Pressable>
  );
})}
      </View>

      <Input
        label="Client / Account Number"
        placeholder={initialRealSetup ? "Required" : "Optional"}
        value={form.clientNumber}
        onChangeText={(value) =>
          setForm({
            ...form,
            clientNumber: value
          })
        }
      />

      <Input
        label="CDS Number"
        placeholder={initialRealSetup ? "Required" : "Optional"}
        value={form.cdsNumber}
        onChangeText={(value) =>
          setForm({
            ...form,
            cdsNumber: value
          })
        }
      />

      <Input
        label="Broker Email"
        placeholder="Optional"
        value={form.brokerEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        onChangeText={(value) =>
          setForm({
            ...form,
            brokerEmail: value
          })
        }
      />

      {status ? (
        <View
          style={[
            styles.statusBox,
            status.toLowerCase().includes("failed") ||
            status.toLowerCase().includes("could not")
              ? styles.statusError
              : styles.statusSuccess
          ]}
        >
          <Text style={styles.statusText}>{status}</Text>
        </View>
      ) : null}

      <Pressable style={styles.primaryButton} onPress={saveAndContinue} disabled={saving}>
        <Text style={styles.primaryText}>Save and Continue to Upload</Text>
      </Pressable>

      {!initialRealSetup ? (
        <Pressable style={styles.secondaryButton} onPress={saveProfile} disabled={saving}>
          <Text style={styles.secondaryText}>Save Broker Profile Only</Text>
        </Pressable>
      ) : null}

      <Pressable onPress={() => initialRealSetup ? router.replace("/real-entry-setup") : router.push("/broker-account-center")}>
        <Text style={styles.backLink}>{initialRealSetup ? "Back to REAL Setup" : "Back to Broker Account Center"}</Text>
      </Pressable>
      </ContainedPanel>
    </ScrollView>
  );
}

function Input({ label, ...props }) {
  return (
    <View style={styles.inputWrap}>
      <Text style={styles.label}>{label}</Text>

      <TextInput
        {...props}
        placeholderTextColor="#64748b"
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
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
  dashboardButtonText: {
    color: "#67e8f9",
    fontWeight: "900"
  },
  notice: {
    marginTop: 22,
    backgroundColor: "rgba(6, 182, 212, 0.10)",
    borderColor: "rgba(6, 182, 212, 0.35)",
    borderWidth: 1,
    borderRadius: 20,
    padding: 16
  },
  noticeTitle: { color: "#67e8f9", fontWeight: "900" },
  noticeText: { color: "#cbd5e1", marginTop: 8, lineHeight: 20 },
  label: { color: "#94a3b8", fontSize: 13, marginTop: 20, marginBottom: 8 },
  brokerGrid: { gap: 10 },
  brokerOption: {
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 16,
    padding: 14
  },
  brokerOptionActive: {
    borderColor: "#9333ea",
    backgroundColor: "rgba(147, 51, 234, 0.18)"
  },
  brokerOptionText: { color: "#cbd5e1", fontWeight: "800" },
  brokerOptionTextActive: { color: "#c084fc" },
  inputWrap: { marginTop: 2 },
  input: {
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    color: "white"
  },
  statusBox: {
    marginTop: 18,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14
  },
  statusSuccess: {
    backgroundColor: "rgba(34, 197, 94, 0.10)",
    borderColor: "rgba(34, 197, 94, 0.35)"
  },
  statusError: {
    backgroundColor: "rgba(239, 68, 68, 0.12)",
    borderColor: "rgba(239, 68, 68, 0.35)"
  },
  statusText: { color: "#e2e8f0", lineHeight: 20 },
  primaryButton: {
    backgroundColor: "#9333ea",
    padding: 18,
    borderRadius: 18,
    marginTop: 24
  },
  primaryText: { color: "white", textAlign: "center", fontWeight: "900" },
  secondaryButton: {
    backgroundColor: "#1e293b",
    padding: 16,
    borderRadius: 18,
    marginTop: 12
  },
  secondaryText: { color: "#67e8f9", textAlign: "center", fontWeight: "900" },
  backLink: { color: "#94a3b8", textAlign: "center", marginTop: 24 }
});
