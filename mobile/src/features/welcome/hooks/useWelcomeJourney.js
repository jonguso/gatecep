import { useState } from "react";
import { router } from "expo-router";

import { createInvestorDNA } from "../../investor-dna/api/investorDNAApi";
import { persistentPracticeOmsEnabled } from "../../../services/trade/practiceOmsFrontendAdapter";
import { completeServerPracticeWelcome } from "../../investor/practiceStartupRuntime";
import {
  userGetItem,
  userSetItem
} from "../../../services/auth/userStorage";

const INITIAL_ANSWERS = {
  goal: null,
  timeHorizon: null,
  marketDrop: null,
  contribution: null,
  experience: null,
  amount: "10000"
};

export function useWelcomeJourney() {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState(INITIAL_ANSWERS);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  function updateAnswer(field, value) {
    setAnswers((current) => ({
      ...current,
      [field]: value
    }));

    setStep((current) => current + 1);
  }

  function goBack() {
    setStep((current) => Math.max(current - 1, 0));
  }

  function updateAmount(value) {
    setAnswers((current) => ({
      ...current,
      amount: value
    }));
  }

  function toDNAApiPayload() {
    const mapGoal = {
      home: "HOME_PURCHASE",
      family: "FINANCIAL_FREEDOM",
      retirement: "RETIREMENT",
      growth: "WEALTH_GROWTH",
      exploring: "WEALTH_GROWTH"
    };

    const mapTime = {
      soon: "UNDER_1_YEAR",
      few_years: "1_3_YEARS",
      later: "5_PLUS_YEARS",
      unsure: "3_5_YEARS"
    };

    const mapDrop = {
      calm: "BUY_MORE",
      wait: "WAIT",
      guidance: "UNSURE",
      worried: "SELL"
    };

    const mapContribution = {
      monthly: "MONTHLY",
      flexible: "FLEXIBLE",
      quarterly: "QUARTERLY",
      one_time: "ONE_TIME"
    };

    const mapExperience = {
      first_step: "NONE",
      learning: "BEGINNER",
      invested_before: "INTERMEDIATE",
      comfortable: "ADVANCED"
    };

    return {
      goal: mapGoal[answers.goal] || "WEALTH_GROWTH",
      timeHorizon: mapTime[answers.timeHorizon] || "3_5_YEARS",
      marketDrop: mapDrop[answers.marketDrop] || "WAIT",
      contribution: mapContribution[answers.contribution] || "MONTHLY",
      experience: mapExperience[answers.experience] || "BEGINNER",
      amount: Number(answers.amount || 10000)
    };
  }

  function buildStarterPlanFromBlueprint(dna, blueprint) {
    const startingAmount = Number(dna.amount || answers.amount || 0);
    const allocation = blueprint?.allocation || { equity: 60, cash: 20, income: 20 };

    const equityName =
      dna.riskProfile === "GROWTH" || dna.riskProfile === "AGGRESSIVE"
        ? "Growth Stocks"
        : "ETF / Diversifier";

    const allocations = [
      [equityName, allocation.equity || 60],
      ["Dividend Stocks", allocation.income || 20],
      ["Cash Reserve", allocation.cash || 20]
    ];

    return {
      startingAmount,
      investPct: 100 - Number(allocation.cash || 20),
      cashPct: Number(allocation.cash || 20),
      totalInvested: startingAmount * ((100 - Number(allocation.cash || 20)) / 100),
      cashReserve: startingAmount * (Number(allocation.cash || 20) / 100),
      reviewFrequency:
        dna.contribution === "MONTHLY"
          ? "Monthly"
          : dna.contribution === "QUARTERLY"
          ? "Quarterly"
          : "Every 60–90 days",
      allocations: allocations.map(([name, weight]) => ({
        name,
        weight,
        amount: (startingAmount * weight) / 100
      }))
    };
  }

 async function completeJourney() {
  try {
    setLoading(true);

    const authoritativeStarter = persistentPracticeOmsEnabled();
    const data = authoritativeStarter
      ? await completeServerPracticeWelcome(toDNAApiPayload())
      : await createInvestorDNA(toDNAApiPayload());

    // The persistent endpoint can return an existing authoritative record.
    // Do not reset flags or replay starter-plan creation in that case.
    if (data?.created === false) {
      router.replace("/");
      return;
    }
    if (data?.created !== true || data?.dna?.productScope !== "PRACTICE") {
      throw new Error("PRACTICE_DNA_CREATE_NOT_CONFIRMED");
    }

    const dna = data.dna;
    const wealthBlueprint = data.wealthBlueprint;

    const starterPlan =
      buildStarterPlanFromBlueprint(
        dna,
        wealthBlueprint
      );

    /*
     * Preserve identity and other investor-profile fields
     * collected before the questionnaire.
     *
     * /onboarding/name writes firstName / lastName into the
     * canonical user-scoped investorProfile. The Welcome
     * Journey must extend that record, never replace it.
     */
    const existingProfileRaw = authoritativeStarter ? null :
      await userGetItem(
        "investorProfile"
      );

    let existingProfile = {};

    if (existingProfileRaw) {
      try {
        existingProfile =
          typeof existingProfileRaw === "string"
            ? JSON.parse(
                existingProfileRaw
              )
            : existingProfileRaw;
      } catch {
        existingProfile = {};
      }
    }

    const existingNestedProfile =
      existingProfile?.profile &&
      typeof existingProfile.profile === "object"
        ? existingProfile.profile
        : {};

    const firstName =
      (authoritativeStarter ? data.identity?.firstName : null) ||
      existingProfile?.firstName ||
      existingNestedProfile?.firstName ||
      null;

    const lastName =
      (authoritativeStarter ? data.identity?.lastName : null) ||
      existingProfile?.lastName ||
      existingNestedProfile?.lastName ||
      null;

    const saved = {
      ...existingProfile,

      firstName,
      lastName,

      profile: {
        ...existingNestedProfile,
        ...answers,

        firstName,
        lastName,

        dna,
        wealthBlueprint,
        risk: String(
          dna.riskProfile || ""
        ).toLowerCase(),
        investorType: dna.investorType,
        amount: Number(
          dna.amount ||
          answers.amount ||
          0
        ),
        customerPath: "DEMO_INVESTOR",
        questionnaireCompleted: true,
        createdAt: dna.createdAt,
        updatedAt: dna.updatedAt
      },

      broker: {
        name: "GateCEP Demo Broker",
        beginnerScore: 100,
        feeScore: 100,
        researchScore: 100,
        supportScore: 100,
        onboardingScore: 100,
        reason:
          "Practice safely before connecting a real broker.",
        reasons: [
          "No real money required",
          "Built for learning first",
          "Coach G explains before action",
          "You decide when to connect a broker"
        ]
      },

      starterPlan,
      investorDNA: dna,
      wealthBlueprint,
      coachG: data.coachG
    };

    if (authoritativeStarter) {
      // Render the existing Wealth Blueprint without writing shared context.
      // Startup will restore the scoped DNA and both server records after confirmation.
      setResult(saved);
      setStep(7);
      return;
    }

    await userSetItem(
      "investorProfile",
      JSON.stringify(saved)
    );

    await userSetItem(
      "investorDNA",
      JSON.stringify(dna)
    );

    await userSetItem(
      "wealthBlueprint",
      JSON.stringify(wealthBlueprint)
    );

    await userSetItem(
      "onboardingCompleted",
      "false"
    );

    await userSetItem(
      "questionnaireCompleted",
      "true"
    );

    setResult(saved);
    setStep(7);
  } catch (error) {
    console.error(
      "Welcome Journey completion failed:",
      error
    );

    throw error;
  } finally {
    setLoading(false);
  }
}

  function goToStarterPlan() {
    if (persistentPracticeOmsEnabled()) {
      router.replace("/");
      return;
    }
    router.push("/starter-plan");
  }

  function goToDashboard() {
    if (persistentPracticeOmsEnabled()) {
      router.replace("/");
      return;
    }
    router.replace("/(tabs)/dashboard");
  }

  return {
    step,
    answers,
    result,
    loading,
    updateAnswer,
    updateAmount,
    goBack,
    completeJourney,
    goToStarterPlan,
    goToDashboard
  };
}
