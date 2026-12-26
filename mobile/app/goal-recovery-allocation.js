import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";

import { loadRecoverySecurityEvidence } from "../src/features/wealth-journey/goalRecoverySecurityEvidenceRuntime";

import {
  buildGoalPreservingDiversifiedRecoveryAllocation
} from "../src/features/wealth-journey/goalRecoveryDiversifiedAllocationService";

import {
  startDecisionConversation
} from "../src/features/trading/coachGDecisionConversationSession";

import {
  requestFloatingCoachGOpen
} from "../src/features/trading/floatingCoachGActivationService";

import { buildRecoveryBasketExecution } from "../src/features/wealth-journey/goalRecoveryBasketHandoffService";
import {
  saveBrokerActionPlan,
  requireRealAdvisoryContext
} from "../src/services/trade/brokerActionPlanStore";
import { buildRecoveryBrokerActionPlan } from "../src/features/wealth-journey/goalRecoveryBrokerActionPlanBridge";
import { InvestorTopChromeHeader } from "../src/components/mobile/MobileUI";

function first(params, names = []) {
  for (const name of names) {
    const value = params?.[name];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return null;
}

function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

function safeJson(value, fallback = {}) {
  if (!value) return fallback;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function money(v) {
  const x = num(v);
  if (x === null) return "N/A";
  return `KES ${x.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function pct(v) {
  const x = num(v);
  return x === null ? "N/A" : `${x.toFixed(2)}%`;
}

// PC-030M20AV3C RESPONSIVE CALIBRATION
export default function GoalRecoveryAllocation() {
  const [admission, setAdmission] = useState(null);
  const [checking, setChecking] = useState(true);
  const generationRef = useRef(0);
  const admissionRef = useRef(null);

  useFocusEffect(useCallback(() => {
    let active = true;
    let pending = false;

    const generation = ++generationRef.current;

    admissionRef.current = null;
    setAdmission(null);
    setChecking(true);

    function invalidate() {
      if (!active || generationRef.current !== generation) return;

      generationRef.current += 1;
      admissionRef.current = null;
      setAdmission(null);
      setChecking(false);
    }

    async function admit() {
      try {
        const context = await requireRealAdvisoryContext();

        if (!active || generationRef.current !== generation) return;

        const admitted = {
          context,
          generation,

          async requireCurrent() {
            if (
              !active ||
              generationRef.current !== generation ||
              admissionRef.current !== admitted
            ) {
              throw new Error("REAL_STEP_UP_REQUIRED");
            }

            try {
              await requireRealAdvisoryContext(context);
            } catch (error) {
              invalidate();
              throw error;
            }

            if (
              !active ||
              generationRef.current !== generation ||
              admissionRef.current !== admitted
            ) {
              throw new Error("REAL_STEP_UP_REQUIRED");
            }

            return context;
          }
        };

        admissionRef.current = admitted;
        setAdmission(admitted);
        setChecking(false);

      } catch {
        invalidate();
      }
    }

    admit();

    const timer = setInterval(async () => {
      const admitted = admissionRef.current;

      if (!active || pending || !admitted) return;

      pending = true;

      try {
        await admitted.requireCurrent();
      } catch {
        invalidate();
      } finally {
        pending = false;
      }
    }, 250);

    return () => {
      active = false;
      clearInterval(timer);
      generationRef.current += 1;
      admissionRef.current = null;
      setAdmission(null);
    };
  }, []));

  if (!admission) {
    return (
      <View style={{
        flex: 1,
        padding: 24,
        justifyContent: "center"
      }}>
        <Text style={{
          fontSize: 20,
          fontWeight: "700"
        }}>
          {checking ? "Verifying REAL access" : "REAL Access Required"}
        </Text>

        <Text style={{ marginTop: 12 }}>
          {checking
            ? "Checking your authorized investor session."
            : "Return to Portfolio and reauthenticate before opening Goal Recovery."}
        </Text>

        <Pressable
          style={{ paddingVertical: 16 }}
          onPress={() => router.back()}
        >
          <Text>Go Back</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <GoalRecoveryAllocationContent
      key={admission.generation}
      admission={admission}
    />
  );
}

function GoalRecoveryAllocationContent({ admission }) {
  const { width: av3cWidth } = useWindowDimensions();
  const params = useLocalSearchParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [realWealth, setRealWealth] = useState(null);
  const [opportunities, setOpportunities] = useState([]);
  const [marketScreen,setMarketScreen]=useState(null);

  const goalName = first(params, ["goalName"]) || "Financial Goal";
  const targetAmount = num(first(params, ["targetAmount"]));
  const targetDate = first(params, ["targetDate"]);
  const monthlyContribution = num(first(params, ["monthlyContribution"]));
  const recoveryAmount = num(
    first(params, ["recoveryAmount", "additionalAmountNow", "decisionAmount", "amount"])
  );
  const targetSectorWeights = safeJson(
    first(params, ["targetSectorWeights", "sectorTargetsJson"]),
    {}
  );

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        await admission.requireCurrent();

        if (!active) return;

        setLoading(true);
        setError("");

        const {wealth,evidence} = await loadRecoverySecurityEvidence(admission.context);
        await admission.requireCurrent();
        if (!active) return;
        if (evidence.status !== "AVAILABLE") {
          setRealWealth(null);setOpportunities([]);
          setError(evidence.message + " This does not establish that no eligible securities exist.");
          return;
        }
        setRealWealth(wealth);
        setMarketScreen(evidence.marketScreen??null);
        setOpportunities(evidence.buyCandidates);
      } catch (e) {
        if (!active) return;
        setRealWealth(null);
        setOpportunities([]);
        setError("Unable to load the authenticated REAL wealth or investment evidence. Return and retry. This does not establish that no eligible securities exist.");
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, []);

  const allocation = useMemo(
    () =>
      buildGoalPreservingDiversifiedRecoveryAllocation({
        holdings: realWealth?.holdings || [],
        opportunities,
        targetSectorWeights,
        recoveryAmount,
        sectorLimitPercent: 40,
        minimumDistinctSectors: 2,
        maximumSecurities: 4
      }),
    [
      realWealth,
      opportunities,
      targetSectorWeights,
      recoveryAmount
    ]
  );

  async function openProjectedPortfolioPreview() {
    try {
      await admission.requireCurrent();
    } catch {
      return;
    }

    router.push({
      pathname: "/goal-recovery-preview",
      params: {
        goalName,
        targetAmount: String(targetAmount || 0),
        targetDate: targetDate || "",
        monthlyContribution: String(monthlyContribution || 0),
        recoveryAmount: String(recoveryAmount || 0),
        projectedShortfallBeforeRecovery: params?.projectedShortfall ?? params?.goalGap ?? "",
        projectedValueBeforeRecovery: params?.projectedValue ?? "",
        allocationJson: JSON.stringify(allocation?.allocation || [])
      }
    });
  }

  async function reviewDiversifiedBasket() {
    let expected;

    try {
      expected = await admission.requireCurrent();
    } catch {
      return;
    }

    const handoff = buildRecoveryBasketExecution({
      allocation: allocation?.allocation || [],
      recoveryAmount,
      goalContext: { goalName, targetAmount, targetDate, monthlyContribution }
    });

    if (!handoff?.ok || !handoff?.execution) {
      setError("A diversified allocation with at least two priced securities is required before basket review.");
      return;
    }


    const brokerPlan = buildRecoveryBrokerActionPlan({
      execution: handoff.execution,
      recoveryAmount,
      goalContext: { goalName, targetAmount, targetDate, monthlyContribution }
    });

    if (!brokerPlan?.ok || !brokerPlan?.plan) {
      setError("The diversified recovery basket could not be prepared for Broker Action Plan review.");
      return;
    }

    try {
      await admission.requireCurrent();

      await saveBrokerActionPlan(
        brokerPlan.plan,
        expected
      );

      await admission.requireCurrent();

    } catch (error) {
      try {
        await admission.requireCurrent();

        setError(
          error?.message || "Unable to save Broker Action Plan."
        );

      } catch {
        // The protected screen is no longer authorized.
      }

      return;
    }

    router.push({
      pathname: "/basket-execution",
      params: {
        mode: "BROKER_PLAN",
        source: "GOAL_RECOVERY",
        scenarioFunding: String(recoveryAmount || 0),
        goalName
      }
    });
  }

  async function discussWithCoachG() {
    try {
      await admission.requireCurrent();
    } catch {
      return;
    }

    const scenario = {
      source: "COACH_G_RECOVERY",
      action: "EXPLORE",
      amount: recoveryAmount,
      security: null,
      quantity: null,
      price: null,
      investorReason:
        `Deploy additional recovery capital for ${goalName} while preserving the goal and improving diversification.`,
      decisionPriority: "GOAL_RECOVERY_DIVERSIFICATION",
      goalContext: {
        goalName,
        targetAmount,
        targetDate,
        monthlyContribution,
        additionalAmountNow: recoveryAmount,
        preserveGoal: true,
        preserveTargetDate: true,
        preserveContribution: true
      },
      recommendationContext: {
        type: "DIVERSIFIED_RECOVERY_ALLOCATION",
        allocation: allocation?.allocation || [],
        rejected: allocation?.rejected || [],
        targetSectorWeights
      }
    };

    const openingText =
      allocation?.status === "AVAILABLE"
        ? `I found an evidence-backed way to spread ${money(recoveryAmount)} across ${allocation.allocation.length} securities without automatically adding more money to an already concentrated sector.`
        : "I do not have enough evidence-supported opportunities across multiple compatible sectors to manufacture a diversified recovery basket.";

    const openingQuestion =
      allocation?.status === "AVAILABLE"
        ? "Would you like to review why each security is included before we simulate the basket?"
        : "Would you like me to explain which evidence is missing before we consider another recovery path?";

    startDecisionConversation({
      scenario,
      openingText,
      openingQuestion
    });

    requestFloatingCoachGOpen({
      source: "GOAL_RECOVERY_DIVERSIFIED_ALLOCATION",
      question: openingQuestion,
      context: scenario
    });
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, av3cWidth >= 720 && { width: "100%", maxWidth: 960, alignSelf: "center" }, av3cWidth < 720 && { paddingHorizontal: 16, paddingBottom: 128 }, av3cWidth < 480 && { paddingHorizontal: 12 }]}
    >
      <InvestorTopChromeHeader
        compact={av3cWidth < 720}
        testID="goal-recovery-allocation-top-chrome"
      >
        <Text style={styles.eyebrow}>COACH G · RECOVERY ALLOCATION</Text>
        <Text style={[styles.title, av3cWidth < 720 && { fontSize: 28, lineHeight: 34 }, av3cWidth < 480 && { fontSize: 25, lineHeight: 31 }]}>Use the new money without worsening concentration</Text>
      </InvestorTopChromeHeader>

      <Text style={styles.body}>
        This is a temporary recovery scenario. Your REAL cash and holdings remain unchanged.
        Coach G reviews existing REAL holdings and quoted NSE equities with approved published fundamentals and sufficient research evidence. No new security is selected from price alone.
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{goalName}</Text>
        <View style={styles.grid}>
          <Metric label="Additional recovery funding" value={money(recoveryAmount)} />
          <Metric label="Goal target" value={money(targetAmount)} />
          <Metric label="Target date" value={targetDate || "N/A"} />
          <Metric label="Monthly contribution" value={money(monthlyContribution)} />
        </View>
        <Text style={styles.preserved}>
          Goal target, target date and monthly contribution remain unchanged.
        </Text>
      </View>

      {loading ? (
        <View style={styles.card}>
          <ActivityIndicator />
          <Text style={styles.body}>Reviewing REAL holdings and Coach G investment evidence…</Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.warningCard}>
          <Text style={styles.warningTitle}>Unable to build allocation</Text>
          <Text style={styles.body}>{error}</Text>
        </View>
      ) : null}

      {!loading && !error && marketScreen ? (
        <View style={styles.card}>
          <Text style={styles.section}>Published NSE research coverage</Text>
          <Text style={styles.body}>{marketScreen.quotedCandidateCount} quoted non-held equity candidates · {marketScreen.reviewedCount} modeled · {marketScreen.eligibleNewCount} passed the research gate.</Text>
          <Text style={styles.small}>{marketScreen.missingCount} without published records · {marketScreen.rejectedCount} insufficient or unsuitable · {marketScreen.failedCount} failed reads/models · {marketScreen.excludedInstrumentCount} ETF/REIT candidates need instrument-specific research.</Text>
          {marketScreen.status!=="COMPLETE"?<Text style={styles.body}>Market screen incomplete or unavailable ({marketScreen.reason}). A missing recommendation does not establish market-wide ineligibility.</Text>:null}
        </View>
      ) : null}
      {!loading && !error && allocation?.status === "AVAILABLE" ? (
        <>
          <View style={styles.card}>
            <Text style={styles.section}>Coach G proposed use of the recovery funding</Text>
            <Text style={styles.body}>
              The allocation is spread across distinct evidence-supported sectors.
              A sector at or above its applicable sector target, or one that would breach the existing
              40% concentration guard, is not eligible for new recovery capital. Each allocation slice is also tested independently; some scenario funding may remain unallocated.
            </Text>

            {(allocation?.allocation || []).map((row) => (
              <View key={row.symbol} style={styles.allocationRow}>
                <View style={[styles.rowTop, av3cWidth < 480 && { flexDirection: "column", alignItems: "flex-start" }]}>
                  <Text style={styles.symbol}>{row.symbol}</Text>
                  <Text style={styles.amount}>{money(row.proposedAmount)}</Text>
                </View>
                <Text style={styles.sector}>{row.sector}</Text>
                <Text style={styles.body}>{row.rationale}</Text>
                {opportunities.find(x=>x.symbol===row.symbol)?.publication ? <Text style={styles.small}>New NSE security · published financial period {opportunities.find(x=>x.symbol===row.symbol).publication.periodEnd} · revision {opportunities.find(x=>x.symbol===row.symbol).publication.revisionNumber} · modeled buy ceiling {money(opportunities.find(x=>x.symbol===row.symbol).modelBuyUnder)}</Text> : <Text style={styles.small}>Existing REAL holding · Coach G holding evidence</Text>}
                <Text style={styles.small}>{opportunities.find(x=>x.symbol===row.symbol)?.priceStatus} · {opportunities.find(x=>x.symbol===row.symbol)?.marketDate} · {opportunities.find(x=>x.symbol===row.symbol)?.priceSource}</Text>
                <Text style={styles.small}>
                  Sector: {pct(row.currentSectorWeight)} → {pct(row.projectedSectorWeight)}
                  {row.targetSectorWeight !== null
                    ? ` · sector target ${pct(row.targetSectorWeight)}`
                    : ""}
                </Text>
                <Text style={styles.small}>
                  {row.approximateQuantity !== null
                    ? `Approx. ${row.approximateQuantity.toLocaleString()} shares using price evidence ${money(row.price)} before detailed execution charges.`
                    : "Quantity not estimated because valid price evidence is unavailable."}
                </Text>
              </View>
            ))}

            <View style={styles.summaryBox}>
              <Metric
                label="Allocated"
                value={money(allocation.allocatedAmount)}
              />
              <Metric
                label="Unallocated scenario funding"
                value={money(allocation.unallocatedAmount)}
              />
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.section}>Current sector exposure</Text>
            {(allocation?.exposures || []).map((row) => (
              <View key={row.sector} style={[styles.exposureRow, av3cWidth < 480 && { flexDirection: "column", alignItems: "flex-start", gap: 4 }]}>
                <Text style={styles.body}>{row.sector}</Text>
                <Text style={styles.value}>{pct(row.weight)}</Text>
              </View>
            ))}
          </View>
        </>
      ) : null}

      {!loading &&
      !error &&
      allocation?.status !== "AVAILABLE" ? (
        <View style={styles.warningCard}>
          <Text style={styles.warningTitle}>No eligible diversified basket from the reviewed evidence</Text>
          <Text style={styles.body}>
            The reviewed holdings and available published research do not provide enough evidence-supported eligible securities
            across at least two compatible sectors. Coach G will not force the full recovery
            amount into one security merely to create a recommendation.
          </Text>
          <Text style={styles.small}>
            Scope: existing REAL holdings and screened quoted NSE equities. Incomplete source coverage is not a conclusion about the entire market.
            Status: {allocation?.status || "UNAVAILABLE"} · {allocation?.reason || "Evidence unavailable"}
          </Text>
        </View>
      ) : null}

      {!loading && !error && allocation?.status === "AVAILABLE" ? (
        <Pressable
          style={styles.primary}
          onPress={openProjectedPortfolioPreview}
          disabled={loading}
        >
          <Text style={styles.primaryText}>
            Review projected portfolio
          </Text>
        </Pressable>
      ) : null}


      <View style={styles.safeguard}>
        <Text style={styles.safeguardTitle}>Recovery funding is scenario funding</Text>
        <Text style={styles.small}>
          The additional amount is not treated as existing REAL available cash.
          Nothing on this screen deposits cash, changes holdings, changes your goal,
          changes Investor DNA, or creates a broker order.
        </Text>
      </View>

      <Pressable style={styles.back} onPress={() => router.back()}>
        <Text style={styles.backText}>Back</Text>
      </Pressable>
    </ScrollView>
  );
}

function Metric({ label, value }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 20, paddingBottom: 80, gap: 16 },
  eyebrow: { color: "#22d3ee", fontWeight: "900", fontSize: 12 },
  title: { color: "#f8fafc", fontSize: 27, fontWeight: "900" },
  body: { color: "#cbd5e1", lineHeight: 21 },
  small: { color: "#94a3b8", lineHeight: 18, fontSize: 12 },
  card: {
    backgroundColor: "#111827",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 12
  },
  warningCard: {
    backgroundColor: "#1c1917",
    borderColor: "#f59e0b",
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 10
  },
  warningTitle: { color: "#fde68a", fontSize: 18, fontWeight: "900" },
  cardTitle: { color: "#67e8f9", fontSize: 20, fontWeight: "900" },
  section: { color: "#67e8f9", fontSize: 18, fontWeight: "900" },
  preserved: { color: "#86efac", fontWeight: "800" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  metric: {
    minWidth: 190,
    flexGrow: 1,
    backgroundColor: "#020617",
    padding: 12,
    borderRadius: 12
  },
  metricLabel: { color: "#94a3b8", fontSize: 12 },
  value: { color: "#f8fafc", fontWeight: "800" },
  allocationRow: {
    backgroundColor: "#020617",
    borderRadius: 14,
    padding: 14,
    gap: 6
  },
  rowTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10
  },
  symbol: { color: "#f8fafc", fontSize: 18, fontWeight: "900" },
  amount: { color: "#86efac", fontSize: 17, fontWeight: "900" },
  sector: { color: "#67e8f9", fontWeight: "800" },
  summaryBox: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  exposureRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderBottomColor: "#334155",
    borderBottomWidth: 1,
    paddingVertical: 8
  },
  primary: {
    backgroundColor: "#0891b2",
    borderRadius: 12,
    padding: 14,
    alignItems: "center"
  },
  primaryText: { color: "#fff", fontWeight: "900" },
  safeguard: {
    backgroundColor: "#0f172a",
    borderColor: "#22d3ee",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 6
  },
  safeguardTitle: { color: "#67e8f9", fontWeight: "900" },
  back: { padding: 12, alignSelf: "flex-start" },
  backText: { color: "#67e8f9", fontWeight: "800" }
});
