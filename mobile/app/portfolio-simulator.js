import React, { useEffect, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { router } from "expo-router";
import { useAuth } from "../src/features/auth/hooks/useAuth";
import { getPracticeAdmissionRuntimeStatus } from "../src/features/investor/practiceAdmissionRuntime";
import { readPracticeSimulatorPortfolio, savePracticeSimulatorScenario } from "../src/features/investor/practiceSimulatorScenarioService";

const scenarios = [
  { key: "market_drop", title: "Market Drops 10%", growthRate: -10, monthly: 0 },
  { key: "steady_growth", title: "Steady Growth 8%", growthRate: 8, monthly: 0 },
  { key: "monthly_5000", title: "Add KES 5,000 Monthly", growthRate: 8, monthly: 5000 },
  { key: "monthly_10000", title: "Add KES 10,000 Monthly", growthRate: 8, monthly: 10000 },
  { key: "aggressive", title: "Aggressive Growth 15%", growthRate: 15, monthly: 5000 },
  { key: "conservative", title: "Conservative Growth 4%", growthRate: 4, monthly: 3000 }
];

export default function PortfolioSimulator() {
  const { user, loading: authLoading, isAuthenticated } = useAuth();
  const ownerId = user?.id || null;
  const activeOwner = typeof ownerId === "string"
    ? ownerId.trim().toLowerCase()
    : null;

  const [snapshot, setSnapshot] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [loadingPortfolio, setLoadingPortfolio] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedScenario, setSelectedScenario] = useState(scenarios[1]);
  const [months, setMonths] = useState("12");
  const [customMonthly, setCustomMonthly] = useState("");
  const [result, setResult] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setSnapshot(null);
    setResult(null);
    setLoadError(null);
    setLoadingPortfolio(true);

    if (authLoading) {
      return () => { cancelled = true; };
    }

    if (!isAuthenticated || !activeOwner) {
      setLoadError("An authenticated investor account is required.");
      setLoadingPortfolio(false);
      return () => { cancelled = true; };
    }

    async function load() {
      try {
        const admission = getPracticeAdmissionRuntimeStatus();

        if (
          admission.state !== "READY" ||
          admission.activeOwner !== activeOwner ||
          admission.transitioning ||
          admission.pendingAuthIntents !== 0
        ) {
          throw new Error("Practice session is not ready.");
        }

        const next = await readPracticeSimulatorPortfolio(activeOwner);

        if (!cancelled) {
          setSnapshot(next);
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(
            error?.message || "Unable to load Practice Portfolio."
          );
        }
      } finally {
        if (!cancelled) setLoadingPortfolio(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [activeOwner, authLoading, isAuthenticated]);

  const admissionStatus = getPracticeAdmissionRuntimeStatus();

  const admissionOwnerMatches =
    admissionStatus.state === "READY" &&
    admissionStatus.activeOwner === activeOwner &&
    !admissionStatus.transitioning &&
    admissionStatus.pendingAuthIntents === 0;

  const ownerMatches =
    !authLoading &&
    isAuthenticated &&
    !!snapshot &&
    !!activeOwner &&
    snapshot.ownerId === activeOwner &&
    admissionOwnerMatches;

  const holdings = ownerMatches ? snapshot.holdings : [];
  const cash = ownerMatches ? snapshot.cash : 0;
  const portfolioValue = ownerMatches ? snapshot.portfolioValue : 0;
  const startingValue = ownerMatches ? snapshot.startingValue : 0;

  function sessionReady() {
    if (
      authLoading ||
      !isAuthenticated ||
      !ownerMatches ||
      loadingPortfolio ||
      loadError
    ) return false;

    const admission = getPracticeAdmissionRuntimeStatus();

    return (
      admission.state === "READY" &&
      admission.activeOwner === activeOwner &&
      !admission.transitioning &&
      admission.pendingAuthIntents === 0
    );
  }

  function runScenario() {
    if (!sessionReady()) {
      Alert.alert("Practice Portfolio", "Practice session is not ready.");
      return;
    }

    const durationText = months.trim();
    const duration = Number(durationText);

    if (
      !durationText ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > 600
    ) {
      Alert.alert("Invalid Period", "Enter 1 to 600 whole months.");
      return;
    }

    const monthly = customMonthly.trim() !== ""
      ? Number(customMonthly.trim())
      : Number(selectedScenario.monthly);

    if (!Number.isFinite(monthly) || monthly < 0) {
      Alert.alert(
        "Invalid Contribution",
        "Enter a non-negative monthly amount."
      );
      return;
    }

    const annualRate = Number(selectedScenario.growthRate);
    const monthlyRate = annualRate / 1200;

    let projectedPortfolio = portfolioValue;
    let totalContributions = 0;

    for (let i = 0; i < duration; i++) {
      projectedPortfolio =
        projectedPortfolio * (1 + monthlyRate) + monthly;
      totalContributions += monthly;

      if (
        !Number.isFinite(projectedPortfolio) ||
        !Number.isFinite(totalContributions)
      ) {
        Alert.alert("Invalid Projection", "Projection exceeds supported limits.");
        return;
      }
    }

    const projectedTotal = projectedPortfolio + cash;
    const gainLoss = projectedTotal - startingValue - totalContributions;

    if (
      !Number.isFinite(projectedTotal) ||
      !Number.isFinite(gainLoss) ||
      projectedTotal < 0
    ) {
      Alert.alert("Invalid Projection", "Projection is invalid.");
      return;
    }

    setResult({
      scenario: selectedScenario.title,
      months: duration,
      monthly,
      growthRate: annualRate,
      startingValue,
      projectedTotal,
      totalContributions,
      gainLoss,
      ownerId: activeOwner,
      portfolioFingerprint: snapshot.portfolioFingerprint
    });
  }

  async function saveScenario() {
    if (!result || saving || !sessionReady()) {
      Alert.alert(
        "Practice Portfolio",
        "Run a scenario in an active Practice session."
      );
      return;
    }

    if (
      result.ownerId !== activeOwner ||
      result.portfolioFingerprint !== snapshot.portfolioFingerprint
    ) {
      setResult(null);
      Alert.alert("Practice Portfolio", "Scenario is out of date.");
      return;
    }

    setSaving(true);

    try {
      const {
        ownerId: resultOwner,
        portfolioFingerprint,
        ...scenario
      } = result;

      await savePracticeSimulatorScenario(
        activeOwner,
        scenario,
        portfolioFingerprint
      );

      if (sessionReady()) {
        Alert.alert("Saved", "Practice scenario saved.");
      }
    } catch (error) {
      setResult(null);
      Alert.alert(
        "Unable to Save",
        error?.message || "Practice scenario could not be saved."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Portfolio Simulator</Text>

      <Text style={styles.subtitle}>
        Test how your Practice Portfolio could change under different contribution and market scenarios.
      </Text>

      {loadingPortfolio && (
        <Text style={styles.note}>Loading Practice Portfolio...</Text>
      )}
      {!!loadError && (
        <Text style={styles.note}>{loadError}</Text>
      )}
      <View style={styles.summaryCard}>
        <Metric label="Portfolio Value" value={`KES ${money(portfolioValue)}`} />
        <Metric label="Cash" value={`KES ${money(cash)}`} />
        <Metric label="Starting Total" value={`KES ${money(startingValue)}`} />
        <Metric label="Holdings" value={String(holdings.length)} />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Choose Scenario</Text>

        {scenarios.map((scenario) => (
          <Pressable
            key={scenario.key}
            style={[
              styles.scenarioRow,
              selectedScenario.key === scenario.key && styles.scenarioActive
            ]}
            onPress={() => {
              setSelectedScenario(scenario);
              setCustomMonthly("");
              setResult(null);
            }}
          >
            <View>
              <Text style={styles.scenarioTitle}>{scenario.title}</Text>
              <Text style={styles.small}>
                Growth: {scenario.growthRate}% yearly • Monthly: KES {money(scenario.monthly)}
              </Text>
            </View>
          </Pressable>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Customize</Text>

        <Text style={styles.label}>Months</Text>
        <TextInput
          value={months}
          onChangeText={value => {
            setMonths(value);
            setResult(null);
          }}
          keyboardType="numeric"
          placeholder="12"
          placeholderTextColor="#64748b"
          style={styles.input}
        />

        <Text style={styles.label}>Custom Monthly Contribution Optional</Text>
        <TextInput
          value={customMonthly}
          onChangeText={value => {
            setCustomMonthly(value);
            setResult(null);
          }}
          keyboardType="numeric"
          placeholder="Leave blank to use scenario default"
          placeholderTextColor="#64748b"
          style={styles.input}
        />
      </View>

      <Pressable
        style={[styles.primary, !ownerMatches && { opacity: 0.45 }]}
        disabled={!ownerMatches || loadingPortfolio || saving || !!loadError}
        onPress={runScenario}
      >
        <Text style={styles.primaryText}>Run Scenario</Text>
      </Pressable>

      {result && (
        <View style={styles.resultCard}>
          <Text style={styles.cardTitle}>Scenario Result</Text>

          <Metric label="Scenario" value={result.scenario} full />
          <Metric label="Projected Value" value={`KES ${money(result.projectedTotal)}`} full />
          <Metric label="Total Contributions" value={`KES ${money(result.totalContributions)}`} full />
          <Metric
            label="Estimated Gain/Loss"
            value={`KES ${money(result.gainLoss)}`}
            full
            positive={result.gainLoss >= 0}
          />

          <Text style={styles.note}>
            This is a planning estimate only. Actual market results will differ.
          </Text>

          <Pressable
            style={[styles.secondary, saving && { opacity: 0.45 }]}
            disabled={saving || !ownerMatches || !!loadError}
            onPress={saveScenario}
          >
            <Text style={styles.secondaryText}>Save Preferred Scenario</Text>
          </Pressable>
        </View>
      )}

      <Pressable style={styles.backButton} onPress={() => router.replace("/(tabs)/coach")}>
  <Text style={styles.backText}>Back to Coach G Insights</Text>
</Pressable>

<Pressable
  style={styles.backButton}
  onPress={() => router.replace("/starter-plan")}
>
  <Text style={styles.backText}>Back to Starter Plan</Text>
</Pressable>

    </ScrollView>
  );
}

function Metric({ label, value, full, positive }) {
  return (
    <View style={[styles.metric, full && styles.metricFull]}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text
        style={[
          styles.metricValue,
          positive === true && styles.green,
          positive === false && styles.red
        ]}
      >
        {value}
      </Text>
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
  content: { /* PC-030M20AV3S RESPONSIVE CALIBRATION */ width: "100%", maxWidth: 960, alignSelf: "center", padding: 22, paddingTop: 70, paddingBottom: 128 },
  title: { color: "white", fontSize: 34, fontWeight: "900" },
  subtitle: { color: "#94a3b8", marginTop: 10, lineHeight: 22 },
  summaryCard: {
    marginTop: 22,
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
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 16,
    padding: 14
  },
  metricFull: {
    width: "100%",
    marginTop: 10
  },
  metricLabel: { color: "#94a3b8", fontSize: 12 },
  metricValue: {
    color: "white",
    fontWeight: "900",
    marginTop: 6
  },
  card: {
    marginTop: 22,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 22,
    padding: 18
  },
  resultCard: {
    marginTop: 22,
    backgroundColor: "rgba(6,182,212,.10)",
    borderColor: "rgba(6,182,212,.35)",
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
  scenarioRow: {
    marginTop: 12,
    backgroundColor: "#020617",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 16,
    padding: 16
  },
  scenarioActive: {
    borderColor: "#9333ea",
    backgroundColor: "rgba(147,51,234,.14)"
  },
  scenarioTitle: {
    color: "white",
    fontWeight: "900"
  },
  small: {
    color: "#94a3b8",
    marginTop: 6,
    lineHeight: 19
  },
  label: {
    color: "#94a3b8",
    marginTop: 14
  },
  input: {
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    color: "white",
    marginTop: 8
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
    marginTop: 18,
    backgroundColor: "#1e293b",
    padding: 16,
    borderRadius: 18
  },
  secondaryText: {
    color: "#67e8f9",
    textAlign: "center",
    fontWeight: "900"
  },
  backButton: {
    marginTop: 14,
    backgroundColor: "#1e293b",
    padding: 16,
    borderRadius: 18
  },
  backText: {
    color: "#cbd5e1",
    textAlign: "center",
    fontWeight: "900"
  },
  note: {
    color: "#fde68a",
    marginTop: 16,
    lineHeight: 20
  },
  green: { color: "#86efac" },
  red: { color: "#fca5a5" }
});