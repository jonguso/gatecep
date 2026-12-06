import React, { useCallback, useMemo, useState } from "react";
import {
  Alert,
  Platform,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import {
  createBasketExecution,
  loadBasketExecution
} from "../src/trade/basketExecutionStore";
import { isActiveOrder } from "../src/trade/orderLifecycle";
import {
  RECOMMENDATION_STATUS
} from "../src/coach/recommendationLifecycleStore";

import { loadInvestorContext } from "../src/features/investor/investorContextStore";
import ActiveUserBanner from "../src/components/ActiveUserBanner";
import { InvestorTopChromeHeader } from "../src/components/mobile/MobileUI";
import { buildCoachPortfolioReview } from "../src/portfolio/coachPortfolioReview";
import { saveTradeBasket } from "../src/trade/tradeBasketStore";
import {
  userGetItem,
  userSetItem
} from "../src/services/auth/userStorage";

export default function Coach() {
  const { width: viewportWidth } = useWindowDimensions();
  const isCompactViewport = viewportWidth < 720;
  const isNarrowViewport = viewportWidth < 480;
  const [portfolio, setPortfolio] = useState([]);
  const [practiceCash, setPracticeCash] = useState(0);
  const [dashboardContext, setDashboardContext] = useState(null);
  const [recommendationHistory, setRecommendationHistory] = useState([]);

  const [amount, setAmount] = useState(10000);
  const [sectorPlan, setSectorPlan] = useState([]);
  const [selectedSector, setSelectedSector] = useState(null);

  const [investorDNA, setInvestorDNA] = useState(null);
  const [wealthBlueprint, setWealthBlueprint] = useState(null);

  const [showSimulator, setShowSimulator] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [practiceExecutionWarning, setPracticeExecutionWarning] =
    useState(null);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [])
  );

  async function load() {
    const investorContext = await loadInvestorContext();
    const practice = investorContext?.practicePortfolio || null;

    const savedPortfolio = Array.isArray(practice?.holdings)
      ? practice.holdings
      : [];

    const savedPracticeCash = Number(
      practice?.availableCash || 0
    );

    const contextRaw = await userGetItem("coachContext");
    const historyRaw = await userGetItem(
      "practiceCoachRecommendationHistory"
    );

    setPortfolio(savedPortfolio);
    setPracticeCash(
      Number.isFinite(savedPracticeCash)
        ? savedPracticeCash
        : 0
    );

    setInvestorDNA(
      investorContext?.investorDNA || null
    );

    setWealthBlueprint(
      investorContext?.wealthBlueprint || null
    );

    const dnaStartingAmount = Number(
      investorContext?.investorDNA?.amount || 0
    );

    if (
      Number.isFinite(dnaStartingAmount) &&
      dnaStartingAmount > 0
    ) {
      setAmount(dnaStartingAmount);
    }

    if (contextRaw) {
      setDashboardContext(JSON.parse(contextRaw));
    }

    setRecommendationHistory(
      historyRaw ? JSON.parse(historyRaw) : []
    );
  }

  const value = useMemo(() => {
    return portfolio.reduce(
      (sum, x) => sum + Number(x.marketValue || x.value || 0),
      0
    );
  }, [portfolio]);

  const sectorRows = useMemo(() => {
    const grouped = {};

    portfolio.forEach((h) => {
      const sector = h.sector || "Unknown";
      const marketValue = Number(h.marketValue || h.value || 0);
      const profitLoss = Number(h.profitLoss || 0);

      if (!grouped[sector]) {
        grouped[sector] = {
          sector,
          totalValue: 0,
          profitLoss: 0,
          securities: []
        };
      }

      grouped[sector].totalValue += marketValue;
      grouped[sector].profitLoss += profitLoss;
      grouped[sector].securities.push(h);
    });

    return Object.values(grouped)
      .map((s) => ({
        ...s,
        weight: value > 0 ? (s.totalValue / value) * 100 : 0
      }))
      .sort((a, b) => b.totalValue - a.totalValue);
  }, [portfolio, value]);

  const largestSectorRow = sectorRows[0];

  const largestSector =
    largestSectorRow?.sector ||
    dashboardContext?.largestSector ||
    "N/A";

  const risk =
    dashboardContext?.risk ||
    (Number(largestSectorRow?.weight || 0) >= 35
      ? "HIGH_RISK"
      : Number(largestSectorRow?.weight || 0) >= 30
      ? "MODERATE"
      : "BALANCED");

  const portfolioReview = useMemo(() => {
    return buildCoachPortfolioReview({
      holdings: portfolio,
      cash: practiceCash,
      currentValue: value,
      sectorRows,
      health: {
        score: dashboardContext?.healthScore,
        rating: dashboardContext?.healthRating,
        strengths: dashboardContext?.healthStrengths || [],
        watchlist: dashboardContext?.healthWatchlist || []
      }
    });
  }, [portfolio, practiceCash, dashboardContext, value, sectorRows]);

  const latestStrategy = recommendationHistory[0];

  const assessedGoal =
    investorDNA?.goal ||
    wealthBlueprint?.goal ||
    "Not available";

  const assessedRiskProfile =
    investorDNA?.riskProfile ||
    wealthBlueprint?.riskProfile ||
    "Not available";

  const assessedInvestorType =
    investorDNA?.investorType ||
    wealthBlueprint?.investorType ||
    "Developing Investor";

  const assessedTimeHorizon =
    investorDNA?.timeHorizon ||
    wealthBlueprint?.timeHorizon ||
    null;

  /*
   * Investor DNA and Wealth Blueprint are authoritative for
   * investor goal / risk context.
   *
   * The Practice recommendation below remains a simulated
   * diversification proposal. It does not recalculate or
   * overwrite Investor DNA.
   */
  function buildSectorRecommendation() {
    if (largestSector === "Banking") {
      return [
        { sector: "Mfg. and Allied", weight: 30 },
        { sector: "Telecom", weight: 25 },
        { sector: "Energy and Petroleum", weight: 15 },
        { sector: "ETF", weight: 15 },
        { sector: "Comm. and Services", weight: 5 },
        { sector: "Cash Reserve", weight: 10, reserve: true }
      ];
    }

    return [
      { sector: "ETF", weight: 30 },
      { sector: "Telecom", weight: 25 },
      { sector: "Mfg. and Allied", weight: 20 },
      { sector: "Insurance", weight: 10 },
      { sector: "Cash Reserve", weight: 15, reserve: true }
    ];
  }

  function simulate() {
    const plan = buildSectorRecommendation().map((x) => ({
      ...x,
      amount: (Number(amount || 0) * x.weight) / 100
    }));

    setSectorPlan(plan);
  }

 async function saveRecommendation() {
  const record = {
    id: `PRACTICE-COACH-${Date.now()}`,
    portfolioValue: value,
    largestSector,
    amount,
    goal: assessedGoal,
    riskProfile: assessedRiskProfile,
    investorType: assessedInvestorType,
    timeHorizon: assessedTimeHorizon,
    assessmentSource: "INVESTOR_DNA_WEALTH_BLUEPRINT",
    sectorPlan,
    status: RECOMMENDATION_STATUS.SAVED,
    executionStatus: "NOT_STARTED",
    source: "PRACTICE_COACH_G_SIMULATION",
    isPractice: true,
    isReal: false,
    createdAt: new Date().toISOString(),
    version: "3.8.1"
  };

  const nextHistory = [record, ...recommendationHistory].slice(0, 100);
  await userSetItem("practiceCoachRecommendationHistory", JSON.stringify(nextHistory));
  setRecommendationHistory(nextHistory);

  Alert.alert("Practice strategy saved", "This simulation was saved only inside the Practice Lab.");

  return record;
}

  async function createTradeBasketFromRecommendation() {
    /*
     * PC-031B4M7C5D7F5H2
     *
     * Caller UX guard only.
     *
     * Check canonical persisted OMS state before saveTradeBasket().
     * This prevents a new Coach G proposal from replacing the trade-basket
     * input while an execution is still recoverable/active.
     *
     * D7F5G remains the authoritative store-level replacement guard.
     */
    const existingExecution = await loadBasketExecution();
    const hasActiveExecution =
      existingExecution?.orders?.some((order) =>
        isActiveOrder(order.status)
      ) === true;

    if (hasActiveExecution) {
      const title = "Practice Execution Already Active";
      const message =
        "Complete or resume the current Practice execution before creating another Coach G basket. The current execution has not been replaced.";

      if (Platform.OS === "web") {
        setPracticeExecutionWarning({ title, message });
      } else {
        Alert.alert(title, message, [
          { text: "Cancel", style: "cancel" },
          {
            text: "Open Current Execution",
            onPress: () =>
              router.push("/basket-execution")
          }
        ]);
      }
      return;
    }

    const actionableSectors = sectorPlan.filter((item) => !item.reserve);
    const basketItems = [];

    actionableSectors.slice(0, 3).forEach((sector) => {
      const details = buildSectorDetails(sector);

      details.holdings.forEach((holding) => {
        basketItems.push({
          symbol: holding.symbol,
          name: holding.name,
          side: "BUY",
          amount: holding.invested,
          quantity: holding.qty,
          price: holding.price,
          reason: `${sector.sector} Practice allocation from Coach G for ${assessedGoal}`
        });
      });
    });

    if (!basketItems.length) {
      Alert.alert(
        "No Basket Created",
        "Coach G could not create full-share basket orders from this allocation."
      );
      return;
    }

    await saveTradeBasket(
      basketItems,
      "COACH_G_SIMULATION",
      {
        executionMode: "PRACTICE",
        brokerId: "GDB",
        brokerAccountId: null
      }
    );

    const nextExecution = await createBasketExecution({
      forceNew: true
    });

    if (!nextExecution?.orders?.length) {
      Alert.alert(
        "Practice Basket Unavailable",
        "GateCEP could not create the Practice basket review. No Practice order was executed."
      );
      return;
    }

setShowResults(false);
setShowSimulator(false);

router.push("/basket-execution");
  }

  function buildSectorDetails(sector) {
    const allocation = Number(sector.amount || 0);

    const stocksBySector = {
      "Mfg. and Allied": [
        ["EABL", 248, "Breweries and manufacturing exposure", "East African Breweries", 5.2],
        ["BAT", 520, "Consumer defensive manufacturer", "BAT Kenya", 7.8],
      ],
      Telecom: [
        ["SCOM", 30.6, "Telecom and mobile money exposure", "Safaricom", 4.7]
      ],
      "Energy and Petroleum": [
        ["KPLC", 16.1, "Power utility exposure", "Kenya Power", 2.8],
        ["KPC", 22.75, "Petroleum infrastructure exposure", "Kenya Pipeline", 3.1],
        ["KEGN", 45.5, "Electricity generation exposure", "KenGen", 4.2]
      ],
      ETF: [
        ["GLD", 5690, "Gold ETF diversification", "Gold ETF", 4.0],
        ["SMWF", 950, "Broad market ETF diversification", "Satrix MSCI World Feeder", 3.5]
      ],
      Insurance: [
        ["KNRE", 34.3, "Insurance sector exposure", "Kenya Re", 4.6],
        ["JUB", 190, "Insurance and financial services exposure", "Jubilee Holdings", 3.8]
      ],
      "Comm. and Services": [
        ["KQ", 3.8, "Transport and services exposure", "Kenya Airways", 0],
        ["NMG", 18.5, "Media and communication services exposure", "Nation Media Group", 2.2]
      ]
    };

    const stocks = stocksBySector[sector.sector] || [];
    const actionable = stocks.filter(([, price]) => allocation >= price);

    const holdings = actionable.map(
      ([symbol, price, reason, name, dividendYield = 0]) => ({
        symbol,
        name,
        price,
        reason,
        dividendYield,
        qty: 0,
        invested: 0
      })
    );

    if (!holdings.length) {
      return {
        holdings: [],
        unused: allocation,
        investedTotal: 0,
        expectedDividend: 0
      };
    }

    const perStock = allocation / holdings.length;
    let investedTotal = 0;

    holdings.forEach((h) => {
      const qty = Math.floor(perStock / h.price);
      const invested = qty * h.price;

      h.qty += qty;
      h.invested += invested;
      investedTotal += invested;
    });

    let remaining = allocation - investedTotal;

    while (true) {
      const affordable = holdings
        .filter((h) => h.price <= remaining)
        .sort((a, b) => a.price - b.price);

      if (!affordable.length) break;

      const buy = affordable[0];

      buy.qty += 1;
      buy.invested += buy.price;
      investedTotal += buy.price;
      remaining -= buy.price;
    }

    const finalHoldings = holdings.filter((h) => h.qty > 0 && h.invested > 0);

    const expectedDividend = finalHoldings.reduce(
      (sum, h) => sum + h.invested * (Number(h.dividendYield || 0) / 100),
      0
    );

    return {
      holdings: finalHoldings,
      unused: remaining,
      investedTotal,
      expectedDividend
    };
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, styles.av3aeContent, !isCompactViewport && styles.av3aeContentWide, isCompactViewport && styles.av3aeContentCompact, isNarrowViewport && styles.av3aeContentNarrow]}>
      <View style={[styles.headerRow, isCompactViewport && styles.av3aeHeaderCompact]}>
        <InvestorTopChromeHeader
          compact={isCompactViewport}
          reserveRight={false}
          style={styles.coachInsightsIdentity}
          testID="coach-insights-top-chrome"
        >
          <Text style={[styles.title, isCompactViewport && styles.av3aeTitleCompact, isNarrowViewport && styles.av3aeTitleNarrow]}>
            Practice Coach G Lab
          </Text>
        </InvestorTopChromeHeader>


      </View>

      <ActiveUserBanner mode="PRACTICE" />

      <View style={styles.practiceBanner}>
        <Text style={styles.practiceLabel}>PRACTICE ONLY</Text>
        <Text style={styles.practiceText}>
          Simulations use your Practice Portfolio as the baseline. They never place broker orders, change REAL holdings or cash, or create REAL execution evidence.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Read-only Scenario Baseline</Text>

        <Text style={styles.metric2}>
          {portfolioReview.score}/100 ({portfolioReview.rating})
        </Text>

        <Text style={styles.body}>
          Portfolio value is KES {money(value)}. Largest exposure is{" "}
          {portfolioReview.largestSector} ({portfolioReview.largestWeight.toFixed(2)}%).
        </Text>

        <Text style={styles.section}>Strengths</Text>
        {portfolioReview.strengths.length ? (
          portfolioReview.strengths.map((item) => (
            <Text key={item} style={styles.body}>✓ {item}</Text>
          ))
        ) : (
          <Text style={styles.body}>No major strengths detected yet.</Text>
        )}

        <Text style={styles.section}>Watchlist</Text>
        {portfolioReview.watchlist.length ? (
          portfolioReview.watchlist.map((item) => (
            <Text key={item} style={styles.body}>⚠ {item}</Text>
          ))
        ) : (
          <Text style={styles.body}>No major watchlist items detected.</Text>
        )}

        <Text style={styles.section}>Recommendations</Text>
        {portfolioReview.recommendations.map((item) => (
          <View key={item.title} style={styles.recommendationRow}>
            <Text style={styles.planTitle}>{item.title}</Text>
            <Text style={styles.body}>{item.detail}</Text>
            {item.symbols?.length ? (
              <Text style={styles.link}>Ideas: {item.symbols.join(", ")}</Text>
            ) : null}
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Practice Records</Text>

        <View style={[styles.quickGrid, isCompactViewport && styles.av3aeQuickGridCompact]}>
          <QuickCard title="Practice Order Book" desc="Review simulated orders only" route="/order-book" />
          <QuickCard title="Practice Trade History" desc="Review simulated trades only" route="/trade-history" />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Risk & Diversification</Text>
        <Text style={styles.body}>Current risk: {risk}</Text>
        <Text style={styles.body}>
          Largest sector: {largestSector}{" "}
          {largestSectorRow ? `(${largestSectorRow.weight.toFixed(2)}%)` : ""}
        </Text>
        <Text style={styles.body}>
          Coach G monitors sector concentration and redirects new money toward underweight sectors.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Latest Practice Strategy</Text>

        {latestStrategy ? (
          <>
            <Text style={styles.body}>Goal: {latestStrategy.goal}</Text>
            <Text style={styles.body}>Scenario: {latestStrategy.scenario}</Text>
            <Text style={styles.body}>Amount: KES {money(latestStrategy.amount)}</Text>
          </>
        ) : (
          <Text style={styles.body}>
            No Practice strategy yet. Run a simulation to create one.
          </Text>
        )}
      </View>

      <Pressable
        style={styles.primary}
        onPress={() => {
          simulate();
          setShowSimulator(true);
        }}
      >
        <Text style={styles.primaryText}>Start Practice Recommendation Simulation</Text>
      </Pressable>

      <View style={styles.card}>
        <Text style={styles.section}>What To Avoid</Text>
        <Text style={styles.body}>
          Avoid adding more exposure to {largestSector} unless it supports your goal and risk level.
        </Text>
      </View>

      <SimulatorModal
        visible={showSimulator}
        onClose={() => setShowSimulator(false)}
        amount={amount}
        setAmount={setAmount}
        investorType={assessedInvestorType}
        assessedGoal={assessedGoal}
        riskProfile={assessedRiskProfile}
        timeHorizon={assessedTimeHorizon}
        simulate={simulate}
        sectorPlan={sectorPlan}
        projectedValue={value + Number(amount || 0)}
        saveRecommendation={saveRecommendation}
        createTradeBasketFromRecommendation={createTradeBasketFromRecommendation}
        practiceExecutionWarning={practiceExecutionWarning}
        setPracticeExecutionWarning={setPracticeExecutionWarning}
        setSelectedSector={setSelectedSector}
        showResults={showResults}
        setShowResults={setShowResults}
      />

      <SectorDetailsModal
        sector={selectedSector}
        onClose={() => setSelectedSector(null)}
        buildSectorDetails={buildSectorDetails}
      />
    </ScrollView>
  );
}

function humanizeAssessment(value) {
  const text = String(value || "").trim();

  if (!text) {
    return "Not available";
  }

  return text
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function AssessmentItem({ label, value }) {
  return (
    <View style={styles.dnaAssessmentItem}>
      <Text style={styles.dnaAssessmentLabel}>{label}</Text>
      <Text style={styles.dnaAssessmentValue}>{value}</Text>
    </View>
  );
}

function QuickCard({ title, desc, route }) {
  const { width } = useWindowDimensions();
  return (
    <Pressable style={[styles.quickCard, width < 720 && styles.av3aeQuickCardCompact]} onPress={() => router.push(route)}>
      <Text style={styles.quickTitle}>{title}</Text>
      <Text style={styles.quickDesc}>{desc}</Text>
    </Pressable>
  );
}

function SimulatorModal({
  visible,
  onClose,
  amount,
  setAmount,
  investorType,
  assessedGoal,
  riskProfile,
  timeHorizon,
  simulate,
  sectorPlan,
  showResults,
  setShowResults,
  projectedValue,
  saveRecommendation,
  createTradeBasketFromRecommendation,
  practiceExecutionWarning,
  setPracticeExecutionWarning,
  setSelectedSector
}) {
  const { width } = useWindowDimensions();
  const compact = width < 720;
  const narrow = width < 480;

  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={[styles.overlay, compact && styles.av3aeOverlayCompact]}>
        <View style={[styles.simulatorModal, styles.av3aeModalFrame, compact && styles.av3aeModalCompact, narrow && styles.av3aeModalNarrow]}>
          <View style={[styles.popupHeader, compact && styles.av3aePopupHeaderCompact]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.popupTitle}>Practice Investment Simulator</Text>
              <Text style={styles.body}>
                Test a hypothetical allocation. No REAL portfolio or broker record will change.
              </Text>
            </View>

            <Pressable onPress={onClose}>
              <Text style={styles.gray}>Close</Text>
            </Pressable>
          </View>

          <View style={styles.dnaAssessmentCard}>
            <Text style={styles.dnaAssessmentEyebrow}>
              COACH G ASSESSMENT
            </Text>

            <Text style={styles.dnaAssessmentIntro}>
              Prepared from your Investor DNA, Wealth Blueprint,
              and current Practice Portfolio.
            </Text>

            <View style={styles.dnaAssessmentGrid}>
              <AssessmentItem
                label="Investor Type"
                value={humanizeAssessment(investorType)}
              />

              <AssessmentItem
                label="Goal"
                value={humanizeAssessment(assessedGoal)}
              />

              <AssessmentItem
                label="Comfort Profile"
                value={humanizeAssessment(riskProfile)}
              />

              {timeHorizon ? (
                <AssessmentItem
                  label="Time Horizon"
                  value={humanizeAssessment(timeHorizon)}
                />
              ) : null}
            </View>

            <Text style={styles.dnaAssessmentNote}>
              Coach G uses this assessment as context. The
              simulation below is a Practice diversification
              proposal and does not change your Investor DNA.
            </Text>
          </View>

          <Text style={styles.inputLabel}>
            Amount to Simulate
          </Text>

          <TextInput
            value={String(amount)}
            onChangeText={(v) => setAmount(Number(v || 0))}
            keyboardType="numeric"
            style={styles.input}
          />

          <Pressable
            style={styles.primary}
            onPress={() => {
              simulate();
              setShowResults(true);
            }}
          >
            <Text style={styles.primaryText}>View Simulation Results</Text>
          </Pressable>

          <Modal visible={showResults} transparent animationType="fade">
            <View style={[styles.resultOverlay, compact && styles.av3aeOverlayCompact]}>
              <View style={[styles.resultModal, styles.av3aeModalFrame, compact && styles.av3aeModalCompact, narrow && styles.av3aeModalNarrow]}>
                <View style={[styles.popupHeader, compact && styles.av3aePopupHeaderCompact]}>
                  <Text style={[styles.popupTitle, narrow && styles.av3aePopupTitleNarrow]}>Simulation Results</Text>

                  <Pressable onPress={() => setShowResults(false)}>
                    <Text style={styles.gray}>Close</Text>
                  </Pressable>
                </View>

                <View style={styles.resultCard}>
                  <Text style={styles.section}>Portfolio Value After Hypothetical Addition</Text>
                  <Text style={styles.metric2}>KES {money(projectedValue)}</Text>
                  <Text style={styles.body}>
                    Practice diversification proposal based on the amount
                    you entered. This is not a return forecast or a claim
                    that portfolio risk will improve.
                  </Text>
                </View>

                <View style={styles.buyCard}>
                  <Text style={styles.section}>Practice Allocation Proposal</Text>

                  {sectorPlan
                    .filter((s) => !s.reserve)
                    .slice(0, 3)
                    .map((s) => (
                      <Pressable
                        key={s.sector}
                        style={styles.recommendationRow}
                        onPress={() => setSelectedSector(s)}
                      >
                        <Text style={styles.planTitle}>{s.sector}</Text>
                        <Text style={styles.body}>
                          Allocate KES {money(s.amount)}
                        </Text>
                        <Text style={styles.link}>Sector Details</Text>
                      </Pressable>
                    ))}
                </View>
                
                {practiceExecutionWarning ? (
                  <View style={styles.practiceExecutionWarning}>
                    <Text style={styles.practiceExecutionWarningTitle}>
                      {practiceExecutionWarning.title}
                    </Text>
                    <Text style={styles.practiceExecutionWarningText}>
                      {practiceExecutionWarning.message}
                    </Text>
                    <View style={styles.practiceExecutionWarningActions}>
                      <Pressable
                        style={styles.secondary}
                        onPress={() =>
                          setPracticeExecutionWarning(null)
                        }
                      >
                        <Text style={styles.primaryText}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        style={styles.primary}
                        onPress={() => {
                          setPracticeExecutionWarning(null);
                          setShowResults(false);
                          onClose();
                          router.push("/basket-execution");
                        }}
                      >
                        <Text style={styles.primaryText}>
                          Open Current Execution
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                <Pressable
                  style={styles.primary}
                  onPress={createTradeBasketFromRecommendation}
                >
                  <Text style={styles.primaryText}>Create Practice Trade Basket</Text>
                </Pressable>
              </View>
            </View>
          </Modal>
        </View>
      </View>
    </Modal>
  );
}

function Dropdown({ label, value, open, setOpen, options, onSelect }) {
  return (
    <View style={{ marginTop: 16 }}>
      <Text style={styles.inputLabel}>{label}</Text>

      <Pressable style={styles.dropdown} onPress={() => setOpen(!open)}>
        <Text style={styles.dropdownText}>{value}</Text>
        <Text style={styles.dropdownArrow}>⌄</Text>
      </Pressable>

      {open && (
        <View style={styles.dropdownList}>
          {options.map((item) => (
            <Pressable
              key={item}
              style={styles.dropdownItem}
              onPress={() => {
                onSelect(item);
                setOpen(false);
              }}
            >
              <Text style={styles.dropdownText}>{item}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function SectorDetailsModal({ sector, onClose, buildSectorDetails }) {
  if (!sector) return null;

  const details = buildSectorDetails(sector);
  const { width } = useWindowDimensions();
  const compact = width < 720;
  const narrow = width < 480;

  return (
    <Modal visible transparent animationType="fade">
      <View style={[styles.overlay, compact && styles.av3aeOverlayCompact]}>
        <View style={[styles.popup, styles.av3aeModalFrame, compact && styles.av3aeModalCompact, narrow && styles.av3aeModalNarrow]}>
          <View style={[styles.popupHeader, compact && styles.av3aePopupHeaderCompact]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.popupTitle, narrow && styles.av3aePopupTitleNarrow]}>{sector.sector}</Text>
              <Text style={styles.body}>Allocation: KES {money(sector.amount)}</Text>
              <Text style={styles.section}>
                Holdings ({details.holdings.length} securities)
              </Text>
            </View>

            <Pressable onPress={onClose}>
              <Text style={styles.gray}>Close</Text>
            </Pressable>
          </View>

          <ScrollView style={{ maxHeight: 320 }}>
            {details.holdings.map((h) => (
              <View key={h.symbol} style={[styles.stockRow, narrow && styles.av3aeStockRowNarrow]}>
                <View style={styles.stockLeft}>
                  <Text style={styles.stockSymbol}>{h.symbol}</Text>
                  <Text style={styles.stockName}>{h.name}</Text>
                  <Text style={styles.stockReason}>{h.reason}</Text>
                </View>

                <View style={[styles.stockRight, narrow && styles.av3aeStockRightNarrow]}>
                  <Text style={styles.stockShares}>{h.qty} shares</Text>
                  <Text style={styles.marketPrice}>@ KES {money(h.price)}</Text>
                  <Text style={styles.stockValue}>KES {money(h.invested)}</Text>
                </View>
              </View>
            ))}
          </ScrollView>

          <View style={[styles.summaryStrip, narrow && styles.av3aeSummaryStripNarrow]}>
            <SummaryItem label="Invested" value={`KES ${money(details.investedTotal)}`} />
            <SummaryItem label="Unused" value={`KES ${money(details.unused)}`} yellow />
            <SummaryItem label="Allocation" value={`KES ${money(sector.amount)}`} />
          </View>

          <View style={styles.dividendBox}>
            <Text style={styles.summaryLabel}>Estimated Annual Dividend</Text>
            <Text style={styles.dividendValue}>
              KES {money(details.expectedDividend)}
            </Text>
          </View>

          {details.unused > 0 && (
            <View style={styles.unused}>
              <Text style={styles.white}>Unused Cash</Text>
              <Text style={styles.metric2}>KES {money(details.unused)}</Text>
              <Text style={styles.body}>
                This amount cannot buy a full additional share and should remain
                in cash.
              </Text>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

function SummaryItem({ label, value, yellow }) {
  return (
    <View style={styles.summaryItem}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={yellow ? styles.summaryValueYellow : styles.summaryValue}>
        {value}
      </Text>
    </View>
  );
}

function money(v) {
  return Number(v || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

const styles = StyleSheet.create({
  dnaAssessmentCard: {
    marginTop: 18,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#155e75",
    backgroundColor: "#082f49",
    borderRadius: 16,
    padding: 16
  },
  dnaAssessmentEyebrow: {
    color: "#67e8f9",
    fontSize: 10,
    fontWeight: "900"
  },
  dnaAssessmentIntro: {
    color: "#e2e8f0",
    marginTop: 6,
    lineHeight: 20
  },
  dnaAssessmentGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 14
  },
  dnaAssessmentItem: {
    flexGrow: 1,
    flexBasis: 180,
    minWidth: 0,
    backgroundColor: "#0f172a",
    borderRadius: 12,
    padding: 12
  },
  dnaAssessmentLabel: {
    color: "#94a3b8",
    fontSize: 10,
    fontWeight: "800"
  },
  dnaAssessmentValue: {
    color: "#f8fafc",
    fontSize: 14,
    fontWeight: "900",
    marginTop: 4
  },
  dnaAssessmentNote: {
    color: "#bae6fd",
    fontSize: 11,
    lineHeight: 17,
    marginTop: 14
  },

  screen: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 20, paddingTop: 60, paddingBottom: 120 },
  coachInsightsIdentity: {
    flex: 1,
    minWidth: 0
  },
  title: { fontSize: 34, fontWeight: "900", color: "white" },
  card: {
    marginTop: 18,
    padding: 18,
    backgroundColor: "#0f172a",
    borderRadius: 20,
    borderColor: "#1e293b",
    borderWidth: 1
  },
  practiceBanner: {
    marginTop: 18,
    padding: 18,
    backgroundColor: "rgba(147,51,234,.16)",
    borderRadius: 20,
    borderColor: "#a855f7",
    borderWidth: 1
  },
  practiceLabel: { color: "#e9d5ff", fontWeight: "900", fontSize: 16 },
  practiceText: { marginTop: 8, color: "#ddd6fe", lineHeight: 20 },
  label: { color: "#94a3b8", marginTop: 8 },
  metric: { fontSize: 30, fontWeight: "900", color: "#67e8f9" },
  metric2: { fontSize: 24, fontWeight: "900", color: "white" },
  section: { color: "#67e8f9", fontWeight: "900", marginTop: 8 },
  body: { marginTop: 8, color: "#cbd5e1", lineHeight: 20 },
  white: { color: "white" },
  gray: { color: "#94a3b8" },
  quickGrid: {
    marginTop: 12,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12
  },
  quickCard: {
    width: "48%",
    backgroundColor: "#020617",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    minHeight: 96,
    justifyContent: "center"
  },
  quickTitle: {
    color: "#67e8f9",
    fontWeight: "900",
    fontSize: 16
  },
  quickDesc: {
    color: "#94a3b8",
    marginTop: 6,
    lineHeight: 18,
    fontSize: 12
  },
  primary: {
    marginTop: 20,
    backgroundColor: "#9333ea",
    padding: 18,
    borderRadius: 16
  },
  secondary: {
    marginTop: 14,
    backgroundColor: "#1e293b",
    padding: 18,
    borderRadius: 16
  },
  primaryText: { color: "white", fontWeight: "900", textAlign: "center" },
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,.72)",
    justifyContent: "flex-start",
    padding: 16,
    paddingTop: 35
  },
  simulatorModal: {
    width: "100%",
    maxHeight: "92%",
    backgroundColor: "#020617",
    padding: 20,
    borderRadius: 24,
    borderColor: "#9333ea",
    borderWidth: 1
  },
  popup: {
    width: "100%",
    maxHeight: "92%",
    backgroundColor: "#020617",
    padding: 20,
    borderRadius: 24,
    borderColor: "#0891b2",
    borderWidth: 1
  },
  popupHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start"
  },
  popupTitle: {
    fontSize: 24,
    fontWeight: "900",
    color: "#67e8f9"
  },
  inputLabel: {
    color: "#94a3b8",
    marginTop: 16
  },
  input: {
    marginTop: 8,
    backgroundColor: "#111827",
    borderColor: "#9333ea",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    color: "white"
  },
  dropdown: {
    marginTop: 8,
    backgroundColor: "#111827",
    borderColor: "#9333ea",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center"
  },
  dropdownText: {
    color: "white",
    fontWeight: "800"
  },
  dropdownArrow: {
    color: "white",
    fontSize: 18
  },
  dropdownList: {
    marginTop: 6,
    backgroundColor: "#111827",
    borderColor: "#9333ea",
    borderWidth: 1,
    borderRadius: 14,
    overflow: "hidden"
  },
  dropdownItem: {
    padding: 14,
    borderBottomColor: "#1e293b",
    borderBottomWidth: 1
  },
  sliderRow: {
    marginTop: 10,
    flexDirection: "row",
    gap: 8
  },
  sliderChip: {
    flex: 1,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#111827",
    borderColor: "#334155",
    borderWidth: 1
  },
  sliderChipActive: {
    backgroundColor: "#9333ea",
    borderColor: "#c084fc"
  },
  sliderText: {
    color: "#94a3b8",
    textAlign: "center",
    fontWeight: "800"
  },
  sliderTextActive: {
    color: "white",
    textAlign: "center",
    fontWeight: "900"
  },
  practiceExecutionWarning: {
    marginTop: 16,
    padding: 14,
    borderRadius: 14,
    backgroundColor: "#221a09",
    borderColor: "#a16207",
    borderWidth: 1
  },
  practiceExecutionWarningTitle: {
    color: "#facc15",
    fontSize: 16,
    fontWeight: "900"
  },
  practiceExecutionWarningText: {
    color: "#fef3c7",
    marginTop: 8,
    lineHeight: 20
  },
  practiceExecutionWarningActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 14
  },
  resultCard: {
    marginTop: 18,
    padding: 16,
    borderRadius: 16,
    backgroundColor: "rgba(147,51,234,.14)",
    borderColor: "rgba(147,51,234,.35)",
    borderWidth: 1
  },
  buyCard: {
    marginTop: 18,
    padding: 16,
    borderRadius: 16,
    backgroundColor: "rgba(16,185,129,.10)",
    borderColor: "rgba(16,185,129,.35)",
    borderWidth: 1
  },
  recommendationRow: {
    marginTop: 12,
    padding: 14,
    borderRadius: 14,
    backgroundColor: "#111827"
  },
  planTitle: {
    color: "white",
    fontWeight: "900"
  },
  link: {
    color: "#67e8f9",
    fontWeight: "900",
    marginTop: 6
  },
  stockRow: {
    marginTop: 12,
    padding: 14,
    backgroundColor: "#111827",
    borderRadius: 14,
    borderColor: "#1f2937",
    borderWidth: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12
  },
  stockLeft: { flex: 1 },
  stockSymbol: { color: "white", fontSize: 16, fontWeight: "900" },
  stockName: { color: "#94a3b8", marginTop: 4 },
  stockReason: { color: "#93c5fd", marginTop: 4, fontSize: 12 },
  stockRight: { alignItems: "flex-end", minWidth: 95 },
  stockShares: { color: "#67e8f9", fontWeight: "900" },
  marketPrice: { color: "#94a3b8", fontSize: 12, marginTop: 2 },
  stockValue: { color: "#cbd5e1", marginTop: 4 },
  summaryStrip: {
    marginTop: 18,
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    justifyContent: "space-between"
  },
  summaryItem: { flex: 1, alignItems: "center" },
  summaryLabel: { color: "#94a3b8", fontSize: 11 },
  summaryValue: { color: "#67e8f9", fontWeight: "900", marginTop: 5 },
  summaryValueYellow: { color: "#fde047", fontWeight: "900", marginTop: 5 },
  dividendBox: {
    marginTop: 14,
    backgroundColor: "rgba(16,185,129,.10)",
    borderColor: "rgba(16,185,129,.45)",
    borderWidth: 1,
    borderRadius: 16,
    padding: 16
  },
  dividendValue: {
    color: "#86efac",
    fontSize: 24,
    fontWeight: "900",
    marginTop: 6
  },
  unused: {
    marginTop: 16,
    padding: 16,
    borderRadius: 16,
    backgroundColor: "#1c1917",
    borderColor: "#854d0e",
    borderWidth: 1
  },
  dropdownRow: {
    flexDirection: "row",
    gap: 10
  },
  dropdownHalf: {
    flex: 1
  },
  resultOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,.75)",
    justifyContent: "center",
    padding: 16
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12
  },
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
  resultModal: {
    backgroundColor: "#020617",
    padding: 20,
    borderRadius: 24,
    borderColor: "#9333ea",
    borderWidth: 1,
    maxHeight: "88%"
  },

  /* PC-030M20AV3B RESPONSIVE CALIBRATION */
  av3bContentWide: {
    width: "100%",
    maxWidth: 960,
    alignSelf: "center",
    paddingHorizontal: 24
  },
  av3bContentCompact: {
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 128
  },
  av3bContentNarrow: {
    paddingHorizontal: 12
  },
  av3bHeaderCompact: {
    flexWrap: "wrap",
    alignItems: "stretch"
  },
  av3bHeaderActionsCompact: {
    width: "100%",
    flexWrap: "wrap"
  },
  av3bTitleCompact: {
    fontSize: 28,
    lineHeight: 34
  },
  av3bTitleNarrow: {
    fontSize: 25,
    lineHeight: 31
  },

  /* PC-030M20AV3AE RESPONSIVE CALIBRATION */
  av3aeContent: {
    width: "100%",
    alignSelf: "center",
    paddingBottom: 128
  },
  av3aeContentWide: {
    maxWidth: 960,
    paddingHorizontal: 24
  },
  av3aeContentCompact: {
    paddingTop: 24,
    paddingHorizontal: 16
  },
  av3aeContentNarrow: {
    paddingHorizontal: 12
  },
  av3aeHeaderCompact: {
    flexDirection: "column",
    alignItems: "stretch"
  },
  av3aeTitleCompact: {
    width: "100%",
    fontSize: 28,
    lineHeight: 34
  },
  av3aeTitleNarrow: {
    fontSize: 25,
    lineHeight: 31
  },
  av3aeQuickGridCompact: {
    flexDirection: "column"
  },
  av3aeQuickCardCompact: {
    width: "100%",
    minHeight: 88
  },
  av3aeModalFrame: {
    width: "100%",
    maxWidth: 960,
    alignSelf: "center"
  },
  av3aeOverlayCompact: {
    padding: 12,
    paddingTop: 18
  },
  av3aeModalCompact: {
    padding: 16,
    maxHeight: "96%"
  },
  av3aeModalNarrow: {
    padding: 12,
    borderRadius: 18
  },
  av3aePopupHeaderCompact: {
    flexWrap: "wrap",
    gap: 10
  },
  av3aePopupTitleNarrow: {
    fontSize: 20,
    lineHeight: 26
  },
  av3aeStackCompact: {
    flexDirection: "column",
    gap: 0
  },
  av3aeSliderWrap: {
    flexWrap: "wrap"
  },
  av3aeStockRowNarrow: {
    flexDirection: "column"
  },
  av3aeStockRightNarrow: {
    width: "100%",
    minWidth: 0,
    alignItems: "flex-start"
  },
  av3aeSummaryStripNarrow: {
    flexDirection: "column",
    gap: 12
  }
});
