import React, {
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";

import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";

import {
  userGetItem,
  userSetItem
} from "../../services/auth/userStorage";

import CoachInsightCard from "./components/CoachInsightCard";
import ConfidenceMeter from "./components/ConfidenceMeter";
import LessonCard from "./components/LessonCard";
import PortfolioAllocationCard from "./components/PortfolioAllocationCard";
import useMarketData from "../../services/markets/useMarketData";
import { persistentPracticeOmsEnabled } from "../../services/trade/practiceOmsFrontendAdapter";
import { getPracticeStarterSession, preparePracticeStarter, confirmPracticeStarter } from "../investor/practiceStartupRuntime";

/*
 * ============================================================
 * ALLOCATION EDUCATION
 * ============================================================
 */

/*
 * ============================================================
 * PRACTICE OPENING CAPITAL CONTRACT
 * ============================================================
 *
 * A new Practice Portfolio starts with KES 10,000.
 *
 * The Practice allocation engine attempts to invest as much of
 * that amount as possible into securities.
 *
 * Wealth Blueprint cash remains a wealth/planning concept. It is
 * NOT an investable Practice Portfolio allocation.
 *
 * Any amount that cannot be invested because whole shares cannot
 * be purchased becomes Practice available cash.
 *
 * Additional Practice cash must come from an explicit future
 * Practice deposit. No synthetic buying-power balance is seeded.
 */
const PRACTICE_INITIAL_INVESTMENT_CAPITAL = 10000;

const ALLOCATION_REASONS = {
  "Growth Stocks":
    "These investments may move more in the short term, but they can provide stronger long-term growth potential.",

  "Dividend Stocks":
    "These companies may return part of their profits to investors, which can support steady long-term income.",

  "ETF / Diversifier":
    "This allocation spreads your money across different investments, reducing dependence on a single company.",

  Banking:
    "Banks can provide exposure to Kenya's wider economy through lending, savings, payments, and business activity.",

  "Cash Reserve":
    "Cash gives your portfolio flexibility and allows you to respond calmly when opportunities or unexpected needs arise."
};

/*
 * ============================================================
 * PRACTICE SECURITIES
 * ============================================================
 *
 * These are educational/practice securities.
 * No broker order is placed by this screen.
 */

const PRACTICE_SECURITIES = {
  "Growth Stocks": [
    {
      symbol: "SCOM",
      name: "Safaricom",
      sector: "Telecommunication",
      reason:
        "Provides exposure to telecommunications, digital payments, and long-term business growth."
    },
    {
      symbol: "KEGN",
      name: "KenGen",
      sector: "Energy",
      reason:
        "Provides exposure to electricity generation and Kenya's long-term infrastructure needs."
    },
    {
      symbol: "EQT",
      name: "Equity Group",
      sector: "Banking",
      reason:
        "Provides exposure to banking, regional growth, and financial services."
    }
  ],

  "Dividend Stocks": [
    {
      symbol: "SCOM",
      name: "Safaricom",
      sector: "Telecommunication",
      reason:
        "A familiar company that may combine business growth with dividend income."
    },
    {
      symbol: "EABL",
      name: "East African Breweries",
      sector: "Manufacturing",
      reason:
        "Provides consumer-business exposure and may support an income-focused strategy."
    },
    {
      symbol: "COOP",
      name: "Co-operative Bank",
      sector: "Banking",
      reason:
        "Provides accessible banking exposure for a diversified practice portfolio."
    }
  ],

  "ETF / Diversifier": [
    {
      symbol: "GLD",
      name: "Gold ETF",
      sector: "ETF",
      reason:
        "Provides diversification beyond ordinary company shares."
    },
    {
      symbol: "SMWF",
      name: "Satrix MSCI World Feeder",
      sector: "ETF",
      reason:
        "Provides practice exposure to diversified global-market investing."
    }
  ],

  Banking: [
    {
      symbol: "KCB",
      name: "KCB Group",
      sector: "Banking",
      reason:
        "Provides exposure to a large regional banking institution."
    },
    {
      symbol: "EQT",
      name: "Equity Group",
      sector: "Banking",
      reason:
        "Provides exposure to retail banking and regional financial services."
    },
    {
      symbol: "COOP",
      name: "Co-operative Bank",
      sector: "Banking",
      reason:
        "Provides a lower-priced banking example for practice investing."
    }
  ]
};

/*
 * ============================================================
 * MAIN COMPONENT
 * ============================================================
 */

export default function PracticePortfolio() {
  // Never mount the legacy quote calculator/writer during persistent Practice UAT.
  return persistentPracticeOmsEnabled()
    ? <ServerPracticePortfolio />
    : <LegacyPracticePortfolio />;
}

function ServerPracticePortfolio() {
  const [plan,setPlan]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(null);
  const [busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  const sessionRef=useRef(null);
  const inFlight=useRef(false);

  useEffect(()=>{
    let cancelled=false;
    sessionRef.current=null;
    setPlan(null);setError(null);setLoading(true);
    (async()=>{
      try{
        const session=await getPracticeStarterSession(()=>cancelled);
        const state=await preparePracticeStarter(session);
        if(cancelled)return;
        if(state.status==="DASHBOARD_READY"||state.status==="FIRST_TIME_CONFIRMATION_REQUIRED"){
          router.replace("/");
          return;
        }
        if(state.status!=="FIRST_TIME_STARTER_REQUIRED")throw Error("PRACTICE_STARTER_NOT_READY");
        sessionRef.current=session;
        setPlan(state.plan);
      }catch(err){
        if(!cancelled)setError(err?.code||err?.message||"PRACTICE_STARTER_UNAVAILABLE");
      }finally{if(!cancelled)setLoading(false);}
    })();
    return()=>{cancelled=true;sessionRef.current=null;};
  },[reload]);

  async function confirm(){
    const session=sessionRef.current;
    if(!session||!plan||inFlight.current||error)return;
    inFlight.current=true;setBusy(true);
    try{
      const result=await confirmPracticeStarter(session,plan.planSha256);
      if(session.isCancelled())return;
      if(result?.status!=="READY")throw Error("PRACTICE_STARTER_UNAVAILABLE");
      // The startup authority must restore and verify both records before dashboard.
      router.replace("/");
    }catch(err){
      if(!session.isCancelled())setError(err?.code||err?.message||"PRACTICE_STARTER_UNAVAILABLE");
    }finally{
      inFlight.current=false;
      if(!session.isCancelled())setBusy(false);
    }
  }
  if(loading)return <View style={styles.centerScreen}>
    <ActivityIndicator size="large" />
    <Text style={styles.loadingTitle}>Coach G is preparing your verified Practice plan...</Text>
  </View>;
  const messages={
    PRACTICE_STARTER_NOT_ENABLED:"First-time Practice setup is not enabled for this account in this environment.",
    PRACTICE_STARTER_PREVIEW_CHANGED:"The verified plan changed. Review the current plan before confirming.",
    PRACTICE_STARTER_COMMIT_UNCONFIRMED:"The server could not confirm the result. Reload to restore status before taking another action.",
    PRACTICE_DNA_RECOVERY_REQUIRED:"Existing Practice evidence was found. No replacement portfolio has been created.",
    PRACTICE_STARTER_PARTIAL_STATE:"The server found incomplete Practice records. No replacement has been created.",
    PRACTICE_LEGACY_RECOVERY_REQUIRED:"This account predates the server-backed Practice setup. No replacement has been created.",
    DEPLOYED_INVESTOR_SECURE_WEB_REQUIRED:"Open GateCEP on its approved secure website to continue.",
    PRACTICE_DEPLOYED_WEB_STORAGE_REQUIRED:"Use a supported secure browser to restore your Practice records."
  };
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    <Text style={styles.eyebrow}>Practice Investing</Text>
    <Text style={styles.title}>Let's build your first portfolio.</Text>
    <Text style={styles.subtitle}>This is a virtual portfolio. No real money will be invested and no broker order will be placed.</Text>
    {error&&<CoachInsightCard>{messages[error]||"The server could not verify the Practice starter. Reload the plan or return to startup."}</CoachInsightCard>}
    {plan&&<>
      <CoachInsightCard>
        Based on your Investor DNA, Coach G prepared this Practice plan for a {String(plan.investorType).toLowerCase()} with a {String(plan.riskProfile).toLowerCase()} comfort profile.
      </CoachInsightCard>
      <View style={styles.summaryCard}>
        <Metric label="Starting Amount" value={`KES ${money(plan.startingAmount)}`} />
        <Metric label="Estimated Invested" value={`KES ${money(plan.investedAmount)}`} />
        <Metric label="Available Cash" value={`KES ${money(plan.availableCash)}`} />
        <Metric label="Investor Type" value={plan.investorType} />
      </View>
      <Text style={styles.subtitle}>{plan.quoteSource==="DEPLOYED_VERIFIED_MARKET"?"Verified market prices":"Verified end-of-day prices"}: {plan.quoteAsOf}. Your planning amount and virtual starting capital are separate.</Text>
      <LessonCard title="Why diversification matters"
        summary="Spreading investments across different businesses may reduce concentration risk."
        duration="90 sec" onPress={()=>Alert.alert("Diversification","Diversification cannot remove all investment risk.")} />
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Your Practice Allocation</Text>
        {plan.allocations.map(a=><PortfolioAllocationCard key={a.name} name={a.name}
          weight={a.weight} amount={a.amount} reason={ALLOCATION_REASONS[a.name]} />)}
        <Text style={styles.sectionTitle}>Proposed holdings</Text>
        {plan.holdings.map(h=><View key={h.symbol} style={styles.summaryCard}>
          <Text style={styles.sectionTitle}>{h.symbol} — {h.name}</Text>
          <Metric label="Quantity" value={String(h.quantity)} />
          <Metric label="Verified price" value={`KES ${money(Number(h.marketPrice))}`} />
          <Metric label="Amount" value={`KES ${money(h.marketValue)}`} />
          <Text style={styles.subtitle}>{h.reason}</Text>
        </View>)}
        {plan.missingSymbols.length>0&&<Text style={styles.subtitle}>No verified price: {plan.missingSymbols.join(", ")}. Unallocated money remains virtual cash.</Text>}
        {plan.unaffordableSymbols.length>0&&<Text style={styles.subtitle}>Insufficient whole-share allocation: {plan.unaffordableSymbols.join(", ")}.</Text>}
      </View>
      <ConfidenceMeter level={2} maxLevel={8} label="Building Your Foundation" />
      <Pressable style={[styles.primary,(busy||error)&&styles.buttonDisabled]}
        disabled={busy||!!error} onPress={confirm} accessibilityRole="button">
        {busy?<ActivityIndicator />:<Text style={styles.primaryText}>Build My Practice Portfolio</Text>}
      </Pressable>
    </>}
    {error&&<Pressable style={styles.secondary} disabled={busy} onPress={()=>setReload(v=>v+1)}>
      <Text style={styles.secondaryText}>Reload Verified Practice Plan</Text>
    </Pressable>}
    <Pressable style={styles.secondary} disabled={busy} onPress={()=>router.replace("/")}>
      <Text style={styles.secondaryText}>Return to Investor Journey</Text>
    </Pressable>
  </ScrollView>;
}

function LegacyPracticePortfolio() {
  const marketData = useMarketData();
  const marketRows = Array.isArray(marketData?.rows)
    ? marketData.rows
    : [];

  const [
    savedProfile,
    setSavedProfile
  ] = useState(null);

  const [
    wealthBlueprint,
    setWealthBlueprint
  ] = useState(null);

  const [
    existingPracticePortfolio,
    setExistingPracticePortfolio
  ] = useState(null);

  const [
    loading,
    setLoading
  ] = useState(true);

  const [
    creating,
    setCreating
  ] = useState(false);

  /*
   * ==========================================================
   * LOAD USER-SCOPED DATA
   * ==========================================================
   */

  useEffect(() => {
    loadProfile();
  }, []);

  async function loadProfile() {
    try {
      setLoading(true);

      const [
        profileRaw,
        blueprintRaw,
        practiceRaw
      ] = await Promise.all([
        userGetItem("investorProfile"),
        userGetItem("wealthBlueprint"),
        userGetItem("practicePortfolio")
      ]);

      const parsedProfile =
        parseStoredValue(profileRaw);

      const parsedBlueprint =
        parseStoredValue(blueprintRaw);

      const parsedPractice =
        parseStoredValue(practiceRaw);

      setSavedProfile(
        parsedProfile
      );

      setWealthBlueprint(
        parsedBlueprint
      );

      setExistingPracticePortfolio(
        parsedPractice
      );
    } catch (error) {
      console.error(
        "Unable to load Practice Portfolio data:",
        error
      );

      setSavedProfile(null);
      setWealthBlueprint(null);
      setExistingPracticePortfolio(null);
    } finally {
      setLoading(false);
    }
  }

  /*
   * ==========================================================
   * STARTING AMOUNT
   * ==========================================================
   *
   * Use one source consistently throughout this screen.
   */

  const investorPlanningAmount = useMemo(() => {
    return Number(
      savedProfile?.starterPlan?.startingAmount ??
      savedProfile?.profile?.amount ??
      savedProfile?.investorDNA?.amount ??
      0
    );
  }, [savedProfile]);

  /*
   * The Practice account has its own fixed opening investment
   * capital. Investor DNA amount remains planning evidence only.
   */
  const startingAmount =
    PRACTICE_INITIAL_INVESTMENT_CAPITAL;

  /*
   * ==========================================================
   * BUILD ALLOCATION
   * ==========================================================
   */

  const allocations = useMemo(() => {
    const allocation =
      wealthBlueprint?.allocation;

    if (allocation) {
      const riskProfile =
        savedProfile?.investorDNA?.riskProfile ||
        savedProfile?.profile?.dna?.riskProfile ||
        "";

      const equityName =
        riskProfile === "GROWTH" ||
        riskProfile === "AGGRESSIVE"
          ? "Growth Stocks"
          : "ETF / Diversifier";

      const equityWeight =
        Math.max(
          0,
          Number(
            allocation.equity || 0
          )
        );

      const incomeWeight =
        Math.max(
          0,
          Number(
            allocation.income || 0
          )
        );

      const investableWeight =
        equityWeight +
        incomeWeight;

      /*
       * Wealth cash is intentionally excluded here.
       *
       * Normalize only investable categories so the Practice
       * engine attempts to deploy the full KES 10,000.
       */
      if (investableWeight <= 0) {
        return [];
      }

      const normalizedEquityWeight =
        (
          equityWeight /
          investableWeight
        ) * 100;

      const normalizedIncomeWeight =
        (
          incomeWeight /
          investableWeight
        ) * 100;

      return [
        {
          name: equityName,

          weight:
            normalizedEquityWeight,

          amount:
            startingAmount *
            (
              normalizedEquityWeight /
              100
            )
        },

        {
          name: "Dividend Stocks",

          weight:
            normalizedIncomeWeight,

          amount:
            startingAmount *
            (
              normalizedIncomeWeight /
              100
            )
        }
      ];
    }

    return Array.isArray(
      savedProfile?.starterPlan?.allocations
    )
      ? savedProfile.starterPlan.allocations
      : [];
  }, [
    wealthBlueprint,
    savedProfile,
    startingAmount
  ]);

  /*
   * ==========================================================
   * BUILD PRACTICE HOLDINGS
   * ==========================================================
   */

  const practiceHoldings =
    useMemo(() => {
      return buildPracticeHoldings(
        allocations,
        marketRows
      );
    }, [
      allocations,
      marketRows
    ]);

  /*
   * ==========================================================
   * CASH
   * ==========================================================
   */

    /*
   * ==========================================================
   * PRACTICE OPENING ACCOUNTING
   * ==========================================================
   *
   * Invest the maximum practical amount of the KES 10,000
   * opening capital.
   *
   * Only the unavoidable whole-share remainder becomes
   * Practice available cash.
   *
   * Accounting invariant at creation:
   *
   * openingInvestmentCapital =
   * investedAmount + availableCash
   */

  const investedAmount = useMemo(() => {
    return practiceHoldings.reduce(
      (sum, holding) =>
        sum + Number(holding.marketValue || 0),
      0
    );
  }, [practiceHoldings]);

  const initialAllocationRemainder = useMemo(() => {
    return Math.max(
      0,
      Number(
        (
          startingAmount - investedAmount
        ).toFixed(2)
      )
    );
  }, [
    startingAmount,
    investedAmount
  ]);

  /*
   * ==========================================================
   * CREATE PRACTICE PORTFOLIO
   * ==========================================================
   *
   * IMPORTANT:
   *
   * A Practice Portfolio may only be created once for the
   * current user unless we deliberately implement a future
   * reset/rebuild workflow.
   *
   * Reopening this screen must NEVER keep increasing holdings.
   */

  async function createPracticePortfolio() {
    /*
     * Existing portfolio protection.
     */
    if (
      existingPracticePortfolio?.status ===
        "ACTIVE" ||
      existingPracticePortfolio?.holdings
        ?.length
    ) {
      Alert.alert(
        "Practice Portfolio Already Exists",
        "Coach G has already created your Practice Portfolio. Your existing portfolio will be restored."
      );

      router.replace(
        "/(tabs)/dashboard"
      );

      return;
    }

    /*
     * Investor journey must exist.
     */
    if (!savedProfile) {
      Alert.alert(
        "Investor DNA Required",
        "Complete the Welcome Journey before building a Practice Portfolio."
      );

      return;
    }

    /*
     * Holdings must exist.
     */
    if (!practiceHoldings.length) {
      Alert.alert(
        "Portfolio Not Ready",
        "Coach G could not build practice holdings from the current Wealth Blueprint."
      );

      return;
    }

    try {
      setCreating(true);

      const now =
        new Date().toISOString();

      const practicePortfolio = {
        type:
          "GATECEP_PRACTICE_PORTFOLIO",

        capitalModel:
          "GATECEP_PRACTICE_INVEST_MAX_V1",

        investorPlanningAmount,

        initialInvestmentCapital:
          PRACTICE_INITIAL_INVESTMENT_CAPITAL,

        initialAllocationRemainder,

        status:
          "ACTIVE",

        investorType:
          savedProfile?.investorDNA
            ?.investorType ||
          savedProfile?.profile
            ?.investorType ||
          savedProfile?.profile
            ?.dna?.investorType ||
          null,

        riskProfile:
          savedProfile?.investorDNA
            ?.riskProfile ||
          savedProfile?.profile
            ?.dna?.riskProfile ||
          savedProfile?.profile
            ?.risk ||
          null,

        startingAmount,

        investedAmount,

        availableCash:
          initialAllocationRemainder,

        holdings:
          practiceHoldings,

        createdAt:
          now,

        updatedAt:
          now
      };

      /*
       * ------------------------------------------------------
       * CANONICAL USER-SCOPED PORTFOLIO
       * ------------------------------------------------------
       */

      await userSetItem(
        "practicePortfolio",
        JSON.stringify(
          practicePortfolio
        )
      );

      await userSetItem(
        "practicePortfolioCreated",
        "true"
      );

      /*
       * ------------------------------------------------------
       * USER-SCOPED LEGACY COMPATIBILITY
       * ------------------------------------------------------
       */

      await userSetItem(
        "ManualPortfolio",
        JSON.stringify(
          practiceHoldings
        )
      );

      /*
       * Do not copy Practice available cash into
       * userStorage["availableCash"].
       *
       * That key belongs to the REAL/legacy cash path.
       * Practice cash is canonical only inside
       * practicePortfolio.availableCash.
       */

      /*
       * R82C — Practice creation must not write
       * global portfolio or broker-upload evidence.
       */

      /*
       * Immediately update component state.
       *
       * This prevents another click during the same session
       * from rebuilding the portfolio.
       */

      setExistingPracticePortfolio(
        practicePortfolio
      );

      Alert.alert(
        "Practice Portfolio Ready",
        "Coach G has created your Practice Portfolio. No real money was used."
      );

      router.replace(
        "/(tabs)/dashboard"
      );
    } catch (error) {
      console.error(
        "Unable to create Practice Portfolio:",
        error
      );

      Alert.alert(
        "Coach G",
        error?.message ||
          "Unable to create your Practice Portfolio."
      );
    } finally {
      setCreating(false);
    }
  }

  /*
   * ==========================================================
   * LESSON
   * ==========================================================
   */

  function openLesson() {
    Alert.alert(
      "Why Diversification Matters",
      "Diversification means spreading your money across different investments. It cannot remove all risk, but it can reduce the effect of one poor-performing investment on your entire portfolio."
    );
  }

  /*
   * ==========================================================
   * LOADING
   * ==========================================================
   */

  if (loading) {
    return (
      <View
        style={
          styles.centerScreen
        }
      >
        <ActivityIndicator
          size="large"
        />

        <Text
          style={
            styles.loadingTitle
          }
        >
          Coach G is preparing your
          plan...
        </Text>
      </View>
    );
  }

  /*
   * ==========================================================
   * NO INVESTOR PROFILE
   * ==========================================================
   */

  if (!savedProfile) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={
          styles.content
        }
      >
        <Text
          style={styles.title}
        >
          Practice Portfolio
        </Text>

        <CoachInsightCard>
          I need to understand you
          before I can build a
          portfolio that fits your
          goals. Let's complete your
          Welcome Journey first.
        </CoachInsightCard>

        <Pressable
          style={
            styles.secondary
          }
          onPress={() =>
            router.push(
              "/investor-dna-review"
            )
          }
        >
          <Text
            style={
              styles.secondaryText
            }
          >
            Review My Investor DNA
          </Text>
        </Pressable>
      </ScrollView>
    );
  }

  /*
   * ==========================================================
   * DISPLAY PROFILE
   * ==========================================================
   */

  const firstName =
    savedProfile?.firstName ||
    savedProfile?.profile?.firstName ||
    savedProfile?.profile?.name
      ?.split?.(" ")?.[0] ||
    "";

  const investorType =
    savedProfile?.investorDNA
      ?.investorType ||
    savedProfile?.profile
      ?.investorType ||
    savedProfile?.profile
      ?.dna?.investorType ||
    "Developing Investor";

  const comfortProfile =
    savedProfile?.investorDNA
      ?.riskProfile ||
    savedProfile?.profile
      ?.dna?.riskProfile ||
    savedProfile?.profile?.risk ||
    "balanced";

  const alreadyCreated =
    existingPracticePortfolio
      ?.status === "ACTIVE" ||
    Boolean(
      existingPracticePortfolio
        ?.holdings?.length
    );

  /*
   * ==========================================================
   * SCREEN
   * ==========================================================
   */

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={
        styles.content
      }
    >
      <Text
        style={styles.eyebrow}
      >
        Practice Investing
      </Text>

      <Text
        style={styles.title}
      >
        {firstName
          ? `${firstName}, let's build your first portfolio.`
          : "Let's build your first portfolio."}
      </Text>

      <Text
        style={styles.subtitle}
      >
        This portfolio is for
        learning. No real money will
        be invested and no live
        broker order will be placed.
      </Text>

      <CoachInsightCard>
        Based on what you've shared,
        I prepared a Practice
        Portfolio for a{" "}
        {String(
          investorType
        ).toLowerCase()}{" "}
        with a{" "}
        {String(
          comfortProfile
        ).toLowerCase()}{" "}
        comfort profile. I'll explain
        why each part is included
        before you decide what to do.
      </CoachInsightCard>

      {alreadyCreated && (
        <View
          style={
            styles.existingCard
          }
        >
          <Text
            style={
              styles.existingTitle
            }
          >
            Practice Portfolio
            Already Created
          </Text>

          <Text
            style={
              styles.existingText
            }
          >
            Coach G found your
            existing Practice
            Portfolio. It will not be
            recreated or added to
            again.
          </Text>
        </View>
      )}

      <View
        style={
          styles.summaryCard
        }
      >
        <Metric
          label="Starting Amount"
          value={`KES ${money(
            startingAmount
          )}`}
        />

        <Metric
          label="Estimated Invested"
          value={`KES ${money(
            investedAmount
          )}`}
        />

        <Metric
          label="Available Cash"
          value={`KES ${money(
            initialAllocationRemainder
          )}`}
        />

        <Metric
          label="Investor Type"
          value={investorType}
        />
      </View>

      <LessonCard
        title="Why diversification matters"
        summary="Spreading money across different investments can reduce dependence on one company or one part of the market."
        duration="90 sec"
        onPress={openLesson}
      />

      <View
        style={styles.section}
      >
        <Text
          style={
            styles.sectionTitle
          }
        >
          Your Practice Allocation
        </Text>

        <Text
          style={
            styles.sectionIntro
          }
        >
          Each allocation has a
          different role. Together,
          they form a more balanced
          learning portfolio.
        </Text>

        {allocations.map(
          (allocation) => (
            <PortfolioAllocationCard
              key={
                allocation.name
              }
              name={
                allocation.name
              }
              weight={
                allocation.weight
              }
              amount={
                allocation.amount
              }
              reason={
                ALLOCATION_REASONS[
                  allocation.name
                ] ||
                "This allocation supports your current Wealth Blueprint."
              }
            />
          )
        )}
      </View>

      <ConfidenceMeter
        level={2}
        maxLevel={8}
        label="Building Your Foundation"
      />

      <View
        style={styles.section}
      >
        <Text
          style={
            styles.sectionTitle
          }
        >
          What Coach G Wants You to
          Learn
        </Text>

        {[
          "Why different investments serve different purposes",
          "Why cash can provide flexibility",
          "Why diversification matters",
          "Why short-term price movement is not the whole story",
          "Why every investment decision should connect to a goal"
        ].map((item) => (
          <Text
            key={item}
            style={
              styles.learningItem
            }
          >
            ✓ {item}
          </Text>
        ))}
      </View>

      <View
        style={
          styles.promiseCard
        }
      >
        <Text
          style={
            styles.promiseTitle
          }
        >
          The GateCEP Promise
        </Text>

        <Text
          style={
            styles.promiseText
          }
        >
          Coach G will explain the
          options. You remain in
          control of every decision.
        </Text>

        <Text
          style={
            styles.promiseTagline
          }
        >
          We advise. You decide.
        </Text>
      </View>

      {alreadyCreated ? (
        <Pressable
          style={styles.primary}
          onPress={() =>
            router.replace(
              "/(tabs)/dashboard"
            )
          }
        >
          <Text
            style={
              styles.primaryText
            }
          >
            Open My Practice
            Portfolio
          </Text>
        </Pressable>
      ) : (
        <Pressable
          style={[
            styles.primary,
            creating &&
              styles.buttonDisabled
          ]}
          disabled={creating}
          onPress={
            createPracticePortfolio
          }
        >
          {creating ? (
            <ActivityIndicator />
          ) : (
            <Text
              style={
                styles.primaryText
              }
            >
              Build My Practice
              Portfolio
            </Text>
          )}
        </Pressable>
      )}

      <Pressable
        style={styles.secondary}
        onPress={() =>
          router.push(
            "/investor-dna-review"
          )
        }
      >
        <Text
          style={
            styles.secondaryText
          }
        >
          Review My Investor DNA
        </Text>
      </Pressable>
    </ScrollView>
  );
}

/*
 * ============================================================
 * PRACTICE HOLDINGS BUILDER
 * ============================================================
 */

function buildPracticeHoldings(
  allocations = [],
  marketRows = []
) {
  const quoteBySymbol = new Map();

  (Array.isArray(marketRows) ? marketRows : []).forEach((quote) => {
    const symbol = String(quote?.symbol || "")
      .toUpperCase()
      .trim();

    const price = Number(
      quote?.price ??
      quote?.lastPrice ??
      quote?.close ??
      0
    );

    if (symbol && Number.isFinite(price) && price > 0) {
      quoteBySymbol.set(symbol, quote);
    }
  });


  const holdings = [];

  allocations.forEach(
    (allocation) => {
      if (
        allocation.name ===
        "Cash Reserve"
      ) {
        return;
      }

      const securities =
        PRACTICE_SECURITIES[
          allocation.name
        ] || [];

      const allocationAmount =
        Number(
          allocation.amount || 0
        );

      if (
        !securities.length ||
        allocationAmount <= 0
      ) {
        return;
      }

      const amountPerSecurity =
        allocationAmount /
        securities.length;

      securities.forEach(
        (security) => {
          const quote =
            quoteBySymbol.get(
              String(security.symbol || "")
                .toUpperCase()
                .trim()
            );

          const price =
            Number(
              quote?.price ??
              quote?.lastPrice ??
              quote?.close ??
              0
            );

          if (price <= 0) {
            return;
          }

          const quantity =
            Math.floor(
              amountPerSecurity /
                price
            );

          if (quantity <= 0) {
            return;
          }

          const marketValue =
            quantity * price;

          holdings.push({
            symbol:
              security.symbol,

            name:
              security.name,

            sector:
              security.sector,

            quantity:
              quantity,

            averagePrice:
              String(price),

            marketPrice:
              String(price),

            marketValue,

            profitLoss:
              0,

            reason:
              security.reason,

            source:
              "GATECEP_PRACTICE_PORTFOLIO",

            isPractice:
              true
          });
        }
      );
    }
  );

  return combineDuplicateHoldings(
    holdings
  );
}

/*
 * ============================================================
 * DUPLICATE SECURITY CONSOLIDATION
 * ============================================================
 *
 * Example:
 *
 * SCOM can appear in Growth Stocks and Dividend Stocks.
 *
 * It must appear as one holding in the resulting portfolio.
 */

function combineDuplicateHoldings(
  holdings = []
) {
  const combined =
    new Map();

  holdings.forEach(
    (holding) => {
      const existing =
        combined.get(
          holding.symbol
        );

      if (!existing) {
        combined.set(
          holding.symbol,
          { ...holding }
        );

        return;
      }

      const existingQuantity =
        Number(
          existing.quantity || 0
        );

      const incomingQuantity =
        Number(
          holding.quantity || 0
        );

      const totalQuantity =
        existingQuantity +
        incomingQuantity;

      const existingValue =
        Number(
          existing.marketValue || 0
        );

      const incomingValue =
        Number(
          holding.marketValue || 0
        );

      const totalValue =
        existingValue +
        incomingValue;

      combined.set(
        holding.symbol,
        {
          ...existing,

          quantity:
            String(
              totalQuantity
            ),

          averagePrice:
            totalQuantity > 0
              ? String(
                  totalValue /
                    totalQuantity
                )
              : existing.averagePrice,

          marketValue:
            totalValue
        }
      );
    }
  );

  return Array.from(
    combined.values()
  );
}

/*
 * ============================================================
 * STORAGE PARSER
 * ============================================================
 */

function parseStoredValue(
  value
) {
  if (!value) {
    return null;
  }

  if (
    typeof value ===
    "object"
  ) {
    return value;
  }

  try {
    return JSON.parse(
      value
    );
  } catch {
    return null;
  }
}

/*
 * ============================================================
 * METRIC
 * ============================================================
 */

function Metric({
  label,
  value
}) {
  return (
    <View
      style={styles.metric}
    >
      <Text
        style={
          styles.metricLabel
        }
      >
        {label}
      </Text>

      <Text
        style={
          styles.metricValue
        }
      >
        {String(
          value || "N/A"
        )}
      </Text>
    </View>
  );
}

/*
 * ============================================================
 * MONEY
 * ============================================================
 */

function money(value) {
  return Number(
    value || 0
  ).toLocaleString(
    undefined,
    {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }
  );
}

/*
 * ============================================================
 * STYLES
 * ============================================================
 */

// PC-030M20AV3AQ — Final Responsive UAT Closure: Starter Plan / Practice Portfolio calibrated for compact and desktop widths
const styles =
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor:
        "#020617"
    },

    content: {
      padding: 22,
      paddingTop: 70,
      paddingBottom: 128,
      width: "100%",
      maxWidth: 960,
      alignSelf: "center"
    },

    centerScreen: {
      flex: 1,
      backgroundColor:
        "#020617",
      justifyContent:
        "center",
      alignItems:
        "center",
      padding: 24
    },

    loadingTitle: {
      color: "white",
      fontSize: 18,
      fontWeight: "900",
      marginTop: 18,
      textAlign: "center"
    },

    eyebrow: {
      color: "#c084fc",
      fontSize: 13,
      fontWeight: "900",
      textTransform:
        "uppercase",
      letterSpacing: 1.2
    },

    title: {
      color: "white",
      fontSize: 32,
      fontWeight: "900",
      marginTop: 8
    },

    subtitle: {
      color: "#94a3b8",
      marginTop: 12,
      lineHeight: 22
    },

    existingCard: {
      marginTop: 22,
      backgroundColor:
        "rgba(34,197,94,.10)",
      borderColor:
        "rgba(34,197,94,.35)",
      borderWidth: 1,
      borderRadius: 22,
      padding: 18
    },

    existingTitle: {
      color: "#86efac",
      fontSize: 17,
      fontWeight: "900"
    },

    existingText: {
      color: "#bbf7d0",
      lineHeight: 21,
      marginTop: 8
    },

    summaryCard: {
      marginTop: 22,
      backgroundColor:
        "#0f172a",
      borderColor:
        "#1e293b",
      borderWidth: 1,
      borderRadius: 22,
      padding: 18,
      flexDirection:
        "row",
      flexWrap: "wrap",
      gap: 10
    },

    metric: {
      width: "47%",
      minWidth: 140,
      flexGrow: 1,
      backgroundColor:
        "#020617",
      borderColor:
        "#334155",
      borderWidth: 1,
      borderRadius: 16,
      padding: 14
    },

    metricLabel: {
      color: "#94a3b8",
      fontSize: 12
    },

    metricValue: {
      color: "white",
      fontWeight: "900",
      marginTop: 6
    },

    section: {
      marginTop: 22,
      backgroundColor:
        "#0f172a",
      borderColor:
        "#1e293b",
      borderWidth: 1,
      borderRadius: 22,
      padding: 18
    },

    sectionTitle: {
      color: "#67e8f9",
      fontSize: 18,
      fontWeight: "900"
    },

    sectionIntro: {
      color: "#94a3b8",
      lineHeight: 21,
      marginTop: 8
    },

    learningItem: {
      color: "#cbd5e1",
      lineHeight: 21,
      marginTop: 10
    },

    promiseCard: {
      marginTop: 22,
      backgroundColor:
        "rgba(245,158,11,.10)",
      borderColor:
        "rgba(245,158,11,.35)",
      borderWidth: 1,
      borderRadius: 22,
      padding: 18
    },

    promiseTitle: {
      color: "#fde68a",
      fontSize: 18,
      fontWeight: "900"
    },

    promiseText: {
      color: "#fef3c7",
      lineHeight: 22,
      marginTop: 10
    },

    promiseTagline: {
      color: "white",
      fontWeight: "900",
      marginTop: 14
    },

    primary: {
      backgroundColor:
        "#9333ea",
      padding: 18,
      borderRadius: 18,
      marginTop: 24
    },

    buttonDisabled: {
      opacity: 0.65
    },

    primaryText: {
      color: "white",
      textAlign: "center",
      fontWeight: "900"
    },

    secondary: {
      backgroundColor:
        "#1e293b",
      padding: 16,
      borderRadius: 18,
      marginTop: 14
    },

    secondaryText: {
      color: "#67e8f9",
      textAlign: "center",
      fontWeight: "900"
    }
  });
