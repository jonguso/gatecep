import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";

import { loadRealCurrentInvestorWealthJourney } from "../src/features/wealth-journey/realWealthJourneyRuntime";
import { loadUnifiedPortfolioRuntime } from "../src/portfolio/unifiedPortfolioApi";
import { buildGoalDiversificationScenario } from "../src/features/wealth-journey/goalDiversificationScenarioService";
import { readRecoveryOptionContext, initialRecoveryProposal, buildRecoveryOptionProjection } from "../src/features/wealth-journey/goalRecoveryOptionScenarioService";
import {loadCurrentGoalRecoveryOptions} from "../src/features/wealth-journey/goalRecoveryOptionsService";
import {recoveryPortfolioIdentity} from "../src/features/wealth-journey/goalRecoveryMarketEvidenceService";
import {readRankedRecoveryContext,buildRankedRecoveryProjection,rankedRecoveryBackRoute} from "../src/features/wealth-journey/goalRecoveryRankedScenarioService";
import {requireRealAdvisoryContext} from "../src/services/trade/brokerActionPlanStore";
import RecoverySecurityDrilldown from "../src/features/wealth-journey/components/RecoverySecurityDrilldown";
import InvestorJourneyNavigation from "../src/components/mobile/InvestorJourneyNavigation";
import { InvestorTopChromeHeader } from "../src/components/mobile/MobileUI";

export default function GoalScenarioPlanner() {
  const params = useLocalSearchParams();
  const serialized = JSON.stringify(params);
  const context = useMemo(() => readRecoveryOptionContext(JSON.parse(serialized)), [serialized]);
  if (params.rankedRecoveryGoalId !== undefined || params.rankedRecoveryId !== undefined) {
    return <RankedRecoverySimulation key={JSON.stringify([params.rankedRecoveryGoalId,params.rankedRecoveryId])} goalId={params.rankedRecoveryGoalId} id={params.rankedRecoveryId}/>;
  }
  if (params.recoveryOption !== undefined) {
    return <RecoveryOptionSimulation key={JSON.stringify([context.option, context.origin])} context={context} />;
  }
  return <StandardGoalScenarioPlanner />;
}


function RankedRecoverySimulation({goalId,id}) {
  const {width}=useWindowDimensions();
  const [loading,setLoading]=useState(true),[error,setError]=useState(""),[context,setContext]=useState(null),[edits,setEdits]=useState({});
  const admission=React.useRef(null);
  useFocusEffect(React.useCallback(()=>{
    let active=true,pending=false;
    admission.current=null;setContext(null);setError("");setLoading(true);
    (async()=>{
      try {
        const expected=await requireRealAdvisoryContext();
        const data=await loadCurrentGoalRecoveryOptions({goalId,includeRecoveryWealth:true});
        const wealth=data.wealth;
        await requireRealAdvisoryContext(expected);
        if(!active)return;
        const next=readRankedRecoveryContext(data,wealth,goalId,id);
        if(!next.valid){setError(next.message);return;}
        admission.current=expected;setContext({...next,portfolioIdentity:recoveryPortfolioIdentity(wealth)});setEdits(Object.fromEntries(Object.entries(next.initial).map(([k,v])=>[k,String(v)])));
      }catch{if(active)setError("Unable to verify the selected REAL goal and portfolio evidence.");}
      finally{if(active)setLoading(false);}
    })();
    const timer=setInterval(async()=>{
      if(!admission.current||pending)return;pending=true;
      try{await requireRealAdvisoryContext(admission.current);}
      catch{if(active){admission.current=null;setContext(null);setError("REAL access expired. Reauthenticate from Portfolio.");}}
      finally{pending=false;}
    },250);
    return()=>{active=false;clearInterval(timer);admission.current=null;};
  },[goalId,id]));
  const projection=useMemo(()=>context?buildRankedRecoveryProjection(context,edits):null,[context,edits]);
  const edit=k=>value=>setEdits(old=>({...old,[k]:value}));
  const b=context?.b,type=context?.type;
  async function reviewFunding(){
    const expected=admission.current;
    if(!expected||!projection?.valid||type!=="ADD_NOW")return;
    try{
      await requireRealAdvisoryContext(expected);
      if(admission.current!==expected)return;
      router.push({pathname:"/goal-recovery-allocation",params:{
        goalName:String(context.goal.name||"Financial Goal"),targetAmount:String(b.targetAmount),
        targetDate:b.targetDate,monthlyContribution:String(b.monthlyContribution),
        recoveryAmount:String(projection.additionalNow),projectedShortfall:String(context.baseline.goalGap),
        projectedValue:String(context.baseline.trajectory.projectedValue),
        sectorTargetsJson:JSON.stringify(Object.fromEntries(context.baseline.sectorPlan.map(x=>[x.sector,x.targetPercentage])))
      }});
    }catch{setContext(null);setError("REAL access expired. Reauthenticate from Portfolio.");}
  }
  return <ScrollView style={styles.screen} contentContainerStyle={[styles.content,width>=720&&styles.av3bContentWide,width<720&&styles.av3bContentCompact,width<480&&styles.av3bContentNarrow]}>
    <InvestorTopChromeHeader compact={width<720}>
      <Text style={styles.eyebrow}>COACH G • SIMULATION ONLY</Text>
      <Text style={styles.title}>{context?.option?.title||"Recovery Simulation"}</Text>
      <Text style={styles.subtitle}>Compare the selected recovery option. Nothing changes automatically.</Text>
    </InvestorTopChromeHeader>
    {loading?<ActivityIndicator color="#67e8f9"/>:null}
    {error?<View style={styles.warning}><Text style={styles.warningTitle}>Scenario unavailable</Text><Text style={styles.body}>{error}</Text></View>:null}
    {!loading&&!error&&context&&b?<><View style={styles.card}>
      <Text style={styles.cardTitle}>{context.goal.name}</Text>
      <Text style={styles.muted}>Assumptions as of {b.asOfDate} · illustrative annual return {b.annualReturnPercentage}%</Text>
      <View style={styles.metrics}>
        <Metric label="Saved target" value={`KES ${money(b.targetAmount)}`}/>
        <Metric label="Saved target date" value={b.targetDate}/>
        <Metric label="Original monthly contribution" value={`KES ${money(b.monthlyContribution)}`}/>
        <Metric label="Original projected shortfall" value={`KES ${money(context.baseline.goalGap)}`}/>
      </View></View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Compare recovery assumptions</Text>
        {["MONTHLY","BALANCED"].includes(type)?<Field label="Simulated monthly contribution (KES)" value={edits.monthlyContribution} onChangeText={edit("monthlyContribution")} numeric/>:<Metric label="Unchanged monthly contribution" value={`KES ${money(b.monthlyContribution)}`}/>}
        {["TIMELINE","BALANCED"].includes(type)?<Field label="Simulated target date (YYYY-MM-DD)" value={edits.targetDate} onChangeText={edit("targetDate")}/>:<Metric label="Unchanged target date" value={b.targetDate}/>}
        {type==="TARGET"?<Field label="Illustrative reduced target (KES)" value={edits.targetAmount} onChangeText={edit("targetAmount")} numeric/>:null}
        {type==="ADD_NOW"?<Field label="Additional one-time scenario funding (KES)" value={edits.additionalNow} onChangeText={edit("additionalNow")} numeric/>:null}
        {["ALLOCATION","LIQUIDITY","CONTINUE"].includes(type)?<Text style={styles.body}>Review only. No increase in return, sale proceeds or new cash is assumed.</Text>:null}
        <Text style={styles.muted}>{context.option.tradeoff}</Text>
      </View>
      {projection?.valid?<><View style={styles.card}>
        <Text style={styles.cardTitle}>Goal impact</Text>
        <View style={styles.metrics}>
          <Metric label="Original projected value" value={`KES ${money(projection.originalProjectedValue)}`}/>
          <Metric label="Simulated projected value" value={`KES ${money(projection.trajectory.projectedValue)}`}/>
          <Metric label="Simulated target" value={`KES ${money(projection.trajectory.targetAmount)}`}/>
          <Metric label="Remaining simulated shortfall" value={`KES ${money(projection.goalGap)}`} danger={projection.goalGap>0}/>
          {type==="TARGET"?<Metric label="Shortfall against saved target" value={`KES ${money(Math.max(0,b.targetAmount-projection.trajectory.projectedValue))}`}/>:null}
          <Metric label="Months remaining" value={String(projection.trajectory.monthsRemaining)}/>
        </View>
        <Text style={projection.goalGap>0?styles.warningText:styles.successText}>{projection.goalGap>0?"This scenario still has a projected shortfall.":"The simulated target is reached under these assumptions. Returns are not guaranteed."}</Text>
      </View>
      {type==="ADD_NOW"?<Pressable style={styles.preset} onPress={reviewFunding}><Text style={styles.presetText}>Review evidence-supported funding allocation</Text></Pressable>:null}
      {!["ADD_NOW","LIQUIDITY","CONTINUE"].includes(type)?<View style={styles.card}>
        <Text style={styles.cardTitle}>Illustrative contribution routing</Text>
        <RouteRow label="Defensive allocation target" value={projection.contributionPlan.defensive}/>
        <RouteRow label="Future equity contributions" value={projection.contributionPlan.equitySectors}/>
        {projection.sectorPlan.map(row=><View key={row.sector}>
          <View style={styles.sectorRow}><Text style={styles.sectorName}>{row.sector}</Text><Text style={styles.muted}>{row.currentPercentage.toFixed(1)}% → {row.simulatedPercentage.toFixed(1)}%</Text></View>
          <RecoverySecurityDrilldown sectorRow={row} sectorPlan={projection.sectorPlan} months={projection.trajectory.monthsRemaining} currentValue={b.currentValue} includeCash={context.includeCash} expectedPortfolioIdentity={context.portfolioIdentity}/>
        </View>)}
      </View>:null}
      </>:<View style={styles.warning}><Text style={styles.warningTitle}>Invalid assumptions</Text><Text style={styles.body}>{projection?.message||"Enter valid simulation assumptions."}</Text></View>}
      <View style={styles.warning}><Text style={styles.warningTitle}>Simulation safeguards</Text><Text style={styles.body}>No saved goal, contribution, cash, holdings, Investor DNA or order has changed. Coach G is available separately from the top-right control.</Text></View>
    </>:null}
    <Pressable style={styles.preset} onPress={()=>router.replace(rankedRecoveryBackRoute(goalId,id))}><Text style={styles.presetText}>‹ Back to selected recovery option</Text></Pressable>
  </ScrollView>;
}

function StandardGoalScenarioPlanner() {
  const { width: viewportWidth } = useWindowDimensions();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [portfolio, setPortfolio] = useState(null);
  const [goal, setGoal] = useState(null);
  const [monthlyContribution, setMonthlyContribution] = useState("0");
  const [targetAmount, setTargetAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [annualReturn, setAnnualReturn] = useState("8");
  const [defensiveTarget, setDefensiveTarget] = useState("5");
  const [sectorTargets, setSectorTargets] = useState({});
  const [scenarioAsOfDate, setScenarioAsOfDate] = useState(() => new Date().toISOString().slice(0, 10));

  async function load() {
    try {
      setLoading(true);
      setError("");
      const [journey, realPortfolio] = await Promise.all([
        loadRealCurrentInvestorWealthJourney(),
        loadUnifiedPortfolioRuntime({ broker: "ALL" })
      ]);
      const goalSummary = journey?.experience?.goalsSummary?.goals?.[0] || null;
      const priority = journey?.experience?.journey?.topPriorityGoal || journey?.experience?.journey?.goalAdvice?.[0] || null;
      const trajectory = priority?.progress?.trajectory || priority?.trajectory || null;
      const resolvedGoal = {
        name: goalSummary?.name || priority?.goal?.name || "Financial Goal",
        targetAmount: goalSummary?.targetAmount ?? trajectory?.targetAmount,
        targetDate: goalSummary?.targetDate || priority?.goal?.targetDate,
        monthlyContribution: trajectory?.monthlyContribution ?? priority?.contributionBehavior?.monthlyContribution ?? 0
      };
      setGoal(resolvedGoal);
      setTargetAmount(String(resolvedGoal.targetAmount ?? ""));
      setTargetDate(String(resolvedGoal.targetDate ?? ""));
      setMonthlyContribution(String(resolvedGoal.monthlyContribution || 0));
      setPortfolio(realPortfolio);
      setSectorTargets({});
      setScenarioAsOfDate(new Date().toISOString().slice(0, 10));
    } catch (loadError) {
      setError(loadError?.message || "Unable to build the goal scenario.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  const sectorRows = useMemo(() => groupSectors(portfolio?.holdings), [portfolio]);
  const scenario = useMemo(() => buildGoalDiversificationScenario({
    currentValue: portfolio?.summary?.netWorth ?? portfolio?.netWorth ?? portfolio?.summary?.totalValue,
    targetAmount,
    targetDate,
    monthlyContribution,
    annualReturnPercentage: annualReturn,
    defensiveTargetPercentage: defensiveTarget,
    currentDefensiveValue: defensiveValue(portfolio?.holdings),
    asOfDate: scenarioAsOfDate,
    sectors: sectorRows.map((row) => ({ ...row, targetPercentage: sectorTargets[row.sector] }))
  }), [portfolio, targetAmount, targetDate, monthlyContribution, annualReturn, defensiveTarget, sectorRows, sectorTargets, scenarioAsOfDate]);

  const canContinue = !loading && !error && scenario?.valid === true;

  function continueToRecommendations() {
    if (!canContinue) return;
    router.push({
      pathname: "/goal-recovery-choice",
      params: {
        scenario: "goal-aware",
        scenarioAsOfDate,
        scenarioCurrentValue: String(scenario?.trajectory?.currentValue ?? ""),
        goalName: goal?.name || "Financial Goal",
        targetAmount: String(targetAmount),
        targetDate: String(targetDate),
        monthlyContribution: String(monthlyContribution),
        annualReturn: String(annualReturn),
        defensiveTarget: String(defensiveTarget),
        projectedValue: String(scenario?.trajectory?.projectedValue ?? ""),
        goalGap: String(scenario?.goalGap ?? ""),
        requiredMonthlyContribution: String(scenario?.requiredMonthlyContribution ?? ""),
        defensiveGap: String(scenario?.defensivePlan?.gap ?? ""),
        largestSector: scenario?.concentration?.currentLargestSector || "",
        largestCurrent: String(scenario?.concentration?.currentLargestPercentage ?? ""),
        largestSimulated: String(scenario?.concentration?.simulatedLargestPercentage ?? ""),
        sectorTargetsJson: JSON.stringify(sectorTargets || {})
      }
    });
  }

  if (loading) return <View style={styles.center}><ActivityIndicator size="large" color="#67e8f9" /><Text style={styles.muted}>Building a read-only scenario…</Text></View>;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, viewportWidth >= 720 && styles.av3bContentWide, viewportWidth < 720 && styles.av3bContentCompact, viewportWidth < 480 && styles.av3bContentNarrow]}>
      <InvestorTopChromeHeader
        compact={viewportWidth < 720}
        testID="goal-scenario-planner-top-chrome"
      >
        <Text style={styles.eyebrow}>COACH G • SIMULATION ONLY</Text>
        <Text style={[styles.title, viewportWidth < 720 && styles.av3bTitleCompact, viewportWidth < 480 && styles.av3bTitleNarrow]}>Goal Recovery Simulator</Text>
        <Text style={styles.subtitle}>Change the assumptions and see the impact. Your REAL portfolio, goal, Investor DNA, and contributions will not be changed.</Text>
      </InvestorTopChromeHeader>

      {!canContinue ? <View style={styles.warning}><Text style={styles.warningTitle}>Scenario unavailable</Text><Text style={styles.body}>{error || scenario?.message || "Provide valid goal assumptions and a portfolio value before continuing."}</Text></View> : null}

      <View style={[styles.card, viewportWidth < 480 && styles.av3ahCardNarrow]}>
        <Text style={styles.cardTitle}>{goal?.name || "Goal assumptions"}</Text>
        <View style={[styles.inputGrid, styles.av3bInputGrid]}>
          <Field label="Target amount (KES)" value={targetAmount} onChangeText={setTargetAmount} numeric />
          <Field label="Target date (YYYY-MM-DD)" value={targetDate} onChangeText={setTargetDate} />
          <Field label="Monthly contribution (KES)" value={monthlyContribution} onChangeText={setMonthlyContribution} numeric />
          <Field label="Expected annual return (%)" value={annualReturn} onChangeText={setAnnualReturn} numeric />
          <Field label="Defensive/MMF target (%)" value={defensiveTarget} onChangeText={setDefensiveTarget} numeric />
        </View>
        <View style={[styles.presetRow, viewportWidth < 480 && styles.av3ahPresetRowNarrow]}>
          <Preset label="+ KES 5,000/month" onPress={() => setMonthlyContribution(String(number(monthlyContribution) + 5000))} />
          <Preset label="+ 6 months" onPress={() => setTargetDate(addMonths(targetDate, 6))} />
          <Preset label="Reduce target 5%" onPress={() => setTargetAmount(String(Math.round(number(targetAmount) * 0.95)))} />
        </View>
      </View>

      {canContinue ? <>
        <View style={[styles.card, viewportWidth < 480 && styles.av3ahCardNarrow]}>
          <Text style={styles.cardTitle}>Goal impact</Text>
          <View style={[styles.metrics, viewportWidth < 560 && styles.av3ahMetricsNarrow]}>
            <Metric label="Projected value" value={`KES ${money(scenario.trajectory.projectedValue)}`} />
            <Metric label="Goal shortfall" value={`KES ${money(scenario.goalGap)}`} danger={scenario.goalGap > 0} />
            <Metric label="Required monthly" value={`KES ${money(scenario.requiredMonthlyContribution)}`} />
            <Metric label="Additional monthly" value={`KES ${money(scenario.additionalMonthlyContribution)}`} danger={scenario.additionalMonthlyContribution > 0} />
          </View>
          <Text style={scenario.goalGap > 0 ? styles.warningText : styles.successText}>{scenario.goalGap > 0 ? `This scenario still falls short by KES ${money(scenario.goalGap)}.` : `This scenario reaches the goal with a KES ${money(scenario.goalSurplus)} surplus.`}</Text>
        </View>

        <View style={[styles.card, viewportWidth < 480 && styles.av3ahCardNarrow]}>
          <Text style={styles.cardTitle}>Contribution routing</Text>
          <Text style={styles.body}>MMF is one allocation destination—not the entire goal solution.</Text>
          <RouteRow label="Illustrative MMF / fixed-income allocation" value={scenario.contributionPlan.defensive} compact={viewportWidth < 520} />
          <RouteRow label="Underweight equity sectors" value={scenario.contributionPlan.equitySectors} compact={viewportWidth < 520} />
          <RouteRow label="Total planned contributions" value={scenario.contributionPlan.total} compact={viewportWidth < 520} />
          <Text style={styles.muted}>Defensive allocation gap: KES {money(scenario.defensivePlan.gap)} at a {scenario.defensivePlan.targetPercentage.toFixed(1)}% illustrative target.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Diversification simulation</Text>
          <Text style={styles.body}>Edit illustrative sector targets. Future equity contributions are redirected toward underweight sectors; no sale is created.</Text>
          {scenario.sectorPlan.map((row) => <View key={row.sector} style={[styles.sectorRow, viewportWidth < 560 && styles.av3ahSectorRowCompact, viewportWidth < 480 && styles.av3ahSectorRowNarrow]}>
            <View style={styles.sectorCopy}><Text style={styles.sectorName}>{row.sector}</Text><Text style={styles.muted}>Current {row.currentPercentage.toFixed(1)}% → simulated {row.simulatedPercentage.toFixed(1)}%</Text><Text style={styles.successText}>Direct KES {money(row.directedContribution)}</Text></View>
            <View style={viewportWidth < 560 && styles.av3ahTargetWrap}><Text style={styles.inputLabel}>Target %</Text><TextInput style={[styles.targetInput, viewportWidth < 560 && styles.av3ahTargetInputCompact]} keyboardType="decimal-pad" value={String(sectorTargets[row.sector] ?? row.targetPercentage)} onChangeText={(value) => setSectorTargets((current) => ({ ...current, [row.sector]: value }))} /></View>
          </View>)}
          <Text style={styles.muted}>Largest sector: {scenario.concentration.currentLargestSector} {number(scenario.concentration.currentLargestPercentage).toFixed(1)}% → {number(scenario.concentration.simulatedLargestPercentage).toFixed(1)}% simulated.</Text>
        </View>

        <View style={styles.warning}><Text style={styles.warningTitle}>Simulation safeguards</Text><Text style={styles.body}>No trades, transfers, goal updates, contribution changes, or REAL portfolio changes have been made.</Text></View>
      </> : null}

      <InvestorJourneyNavigation stage="scenario" onRefresh={load} refreshing={loading} onNext={continueToRecommendations} nextDisabled={!canContinue} nextLabel="Continue with this scenario" />
    </ScrollView>
  );
}

// The existing REAL simulator route, portfolio authority, styling and projection engine
// are reused. All edits here are temporary and cannot update a saved goal or trade.
function RecoveryOptionSimulation({ context }) {
  const { width } = useWindowDimensions();
  const [loading, setLoading] = useState(context.valid);
  const [error, setError] = useState(context.valid ? "" : context.message);
  const [evidence, setEvidence] = useState(null);
  const [monthly, setMonthly] = useState("");
  const [date, setDate] = useState("");
  const [notice, setNotice] = useState(null);
  useEffect(() => {
    if (!context.valid) return;
    let active = true;
    (async () => {
      try {
        // Match the standard simulator's authenticated REAL read path.
        const [, portfolio] = await Promise.all([loadRealCurrentInvestorWealthJourney(), loadUnifiedPortfolioRuntime({ broker: "ALL" })]);
        if (!active) return;
        const nextEvidence = { currentValue: portfolio?.summary?.netWorth ?? portfolio?.netWorth ?? portfolio?.summary?.totalValue,
          currentDefensiveValue: defensiveValue(portfolio?.holdings), sectors: groupSectors(portfolio?.holdings) };
        const proposal = initialRecoveryProposal(context, nextEvidence);
        if (!proposal.valid) { setError(proposal.message); return; }
        setEvidence(nextEvidence);
        setMonthly(String(proposal.monthlyContribution));
        setDate(proposal.targetDate || "");
        setNotice(proposal.notice || null);
      } catch { if (active) setError("Unable to load the authenticated REAL planning evidence. Return and try again."); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [context]);
  const projection = useMemo(() => evidence ? buildRecoveryOptionProjection(context, evidence, { monthlyContribution: monthly, targetDate: date }) : null,
    [context, evidence, monthly, date]);
  const b = context.baseline;
  const title = { MONTHLY: "Monthly Contribution Simulation", TIMELINE: "Timeline Simulation", BALANCED: "Balanced Recovery Simulation" }[context.option] || "Goal Recovery Simulator";
  function backToChoices() { router.replace({ pathname: "/goal-recovery-choice", params: context.origin }); }
  return <ScrollView style={styles.screen} contentContainerStyle={[styles.content, width >= 720 && styles.av3bContentWide, width < 720 && styles.av3bContentCompact, width < 480 && styles.av3bContentNarrow]}>
    <InvestorTopChromeHeader compact={width < 720} testID="goal-recovery-option-top-chrome">
      <Text style={styles.eyebrow}>COACH G • SIMULATION ONLY</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.subtitle}>Compare the selected recovery option without changing your saved goal, REAL portfolio or practice account.</Text>
    </InvestorTopChromeHeader>
    {loading ? <ActivityIndicator size="large" color="#67e8f9" /> : null}
    {error ? <View style={styles.warning}><Text style={styles.warningTitle}>Scenario unavailable</Text><Text style={styles.body}>{error}</Text>
      <Pressable style={styles.preset} onPress={() => router.replace("/goal-scenario-planner")}><Text style={styles.presetText}>Recalculate from the Goal Recovery Simulator</Text></Pressable></View> : null}
    {!loading && !error && evidence && b ? <>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{context.goalName}</Text>
        <Text style={styles.muted}>Originating assumptions as of {b.asOfDate} · illustrative annual return {b.annualReturnPercentage}%</Text>
        <View style={styles.metrics}>
          <Metric label="Unchanged target" value={`KES ${money(b.targetAmount)}`} />
          <Metric label="Original target date" value={b.targetDate} />
          <Metric label="Original monthly contribution" value={`KES ${money(b.monthlyContribution)}`} />
          <Metric label="Original projected shortfall" value={`KES ${money(b.projectedShortfall)}`} />
        </View>
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Compare recovery assumptions</Text>
        {context.option !== "TIMELINE" ? <Field label="Simulated monthly contribution (KES)" value={monthly} onChangeText={setMonthly} numeric /> : <Metric label="Unchanged monthly contribution" value={`KES ${money(b.monthlyContribution)}`} />}
        {context.option !== "MONTHLY" ? <Field label="Simulated target date (YYYY-MM-DD)" value={date} onChangeText={setDate} /> : <Metric label="Unchanged target date" value={b.targetDate} />}
        {context.option === "BALANCED" ? <Text style={styles.muted}>Starting contribution is an illustrative midpoint between the current contribution and monthly-only requirement.</Text> : null}
        {notice ? <Text style={styles.warningText}>{notice}</Text> : null}
      </View>
      {projection?.valid ? <>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Goal impact</Text>
          <View style={styles.metrics}>
            <Metric label="Original projected value" value={`KES ${money(b.projectedValue)}`} />
            <Metric label="Simulated projected value" value={`KES ${money(projection.trajectory.projectedValue)}`} />
            <Metric label="Remaining goal shortfall" value={`KES ${money(projection.goalGap)}`} danger={projection.goalGap > 0} />
            <Metric label="Simulated additional monthly" value={`KES ${money(projection.trajectory.monthlyContribution - b.monthlyContribution)}`} />
            <Metric label="Simulated months remaining" value={String(projection.trajectory.monthsRemaining)} />
          </View>
          <Text style={projection.goalGap > 0 ? styles.warningText : styles.successText}>{projection.goalGap > 0 ? "This simulation still has a projected shortfall." : "This simulation reaches the goal under these assumptions. Returns are not guaranteed."}</Text>
        </View>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Illustrative contribution routing</Text>
          <RouteRow label="Illustrative MMF / fixed-income allocation" value={projection.contributionPlan.defensive} compact={width < 520} />
          <RouteRow label="Underweight equity sectors" value={projection.contributionPlan.equitySectors} compact={width < 520} />
          <RouteRow label="Total planned contributions" value={projection.contributionPlan.total} compact={width < 520} />
          {projection.sectorPlan.map(row => <View key={row.sector}><View style={styles.sectorRow}><Text style={styles.sectorName}>{row.sector}</Text><Text style={styles.muted}>{row.currentPercentage.toFixed(1)}% → {row.simulatedPercentage.toFixed(1)}%</Text></View><RecoverySecurityDrilldown sectorRow={row} sectorPlan={projection.sectorPlan} months={projection.trajectory.monthsRemaining} currentValue={evidence.currentValue}/></View>)}
        </View>
      </> : <View style={styles.warning}><Text style={styles.warningTitle}>Scenario unavailable</Text><Text style={styles.body}>{projection?.message || "Enter valid assumptions for this recovery option."}</Text></View>}
      <View style={styles.warning}><Text style={styles.warningTitle}>Simulation safeguards</Text><Text style={styles.body}>No trades, transfers, goal updates, contribution changes, or REAL portfolio changes have been made. Coach G remains available separately from the top-right control.</Text></View>
    </> : null}
    <Pressable style={styles.preset} onPress={backToChoices} testID="goal-recovery-option-back"><Text style={styles.presetText}>‹ Back to Recovery Choices</Text></Pressable>
  </ScrollView>;
}

function Field({ label, value, onChangeText, numeric }) { return <View style={[styles.field, styles.av3ahField]}><Text style={styles.inputLabel}>{label}</Text><TextInput style={styles.input} value={value} onChangeText={onChangeText} keyboardType={numeric ? "decimal-pad" : "default"} /></View>; }
function Metric({ label, value, danger }) { return <View style={[styles.metric, styles.av3ahMetric]}><Text style={styles.inputLabel}>{label}</Text><Text style={danger ? styles.dangerValue : styles.metricValue}>{value}</Text></View>; }
function RouteRow({ label, value, compact }) { return <View style={[styles.routeRow, compact && styles.av3ahRouteRowCompact]}><Text style={[styles.body, styles.av3ahRouteLabel]}>{label}</Text><Text style={[styles.metricValue, compact && styles.av3ahRouteValueCompact]}>KES {money(value)}</Text></View>; }
function Preset({ label, onPress }) { return <Pressable style={[styles.preset, styles.av3ahPreset]} onPress={onPress}><Text style={styles.presetText}>{label}</Text></Pressable>; }
function number(value) { return Number.isFinite(Number(value)) ? Number(value) : 0; }
function money(value) { return number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function addMonths(value, count) { const date = new Date(`${value}T00:00:00`); if (Number.isNaN(date.getTime())) return value; date.setMonth(date.getMonth() + count); return date.toISOString().slice(0, 10); }
function holdingValue(row) { return number(row?.marketValue ?? row?.value) || number(row?.quantity) * number(row?.marketPrice ?? row?.price); }
function groupSectors(holdings = []) { const map = new Map(); for (const row of Array.isArray(holdings) ? holdings : []) { if (isDefensive(row)) continue; const sector = String(row?.sector || "Other"); map.set(sector, (map.get(sector) || 0) + holdingValue(row)); } return [...map].map(([sector, value]) => ({ sector, value })).sort((a, b) => b.value - a.value); }
function isDefensive(row) { const text = `${row?.assetClass || ""} ${row?.sector || ""} ${row?.name || ""}`.toUpperCase(); return /MONEY.?MARKET|FIXED.?INCOME|BOND|MMF/.test(text); }
function defensiveValue(holdings = []) { return (Array.isArray(holdings) ? holdings : []).filter(isDefensive).reduce((sum, row) => sum + holdingValue(row), 0); }

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#020617" }, content: { padding: 20, paddingTop: 54, paddingBottom: 120, gap: 16 }, center: { flex: 1, backgroundColor: "#020617", alignItems: "center", justifyContent: "center", gap: 12 }, eyebrow: { color: "#67e8f9", fontWeight: "900", fontSize: 12 }, title: { color: "#fff", fontSize: 32, fontWeight: "900" }, subtitle: { color: "#94a3b8", lineHeight: 21 }, card: { backgroundColor: "#0f172a", borderWidth: 1, borderColor: "#1e293b", borderRadius: 20, padding: 16, gap: 12 }, cardTitle: { color: "#67e8f9", fontSize: 20, fontWeight: "900" }, body: { color: "#cbd5e1", lineHeight: 20 }, muted: { color: "#94a3b8", lineHeight: 18 }, inputGrid: { gap: 10 }, field: { gap: 5 }, inputLabel: { color: "#94a3b8", fontSize: 12 }, input: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: "#334155", backgroundColor: "#020617", color: "#fff", paddingHorizontal: 12, fontWeight: "800" }, presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, preset: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: "#1e293b" }, presetText: { color: "#67e8f9", fontWeight: "800" }, metrics: { flexDirection: "row", flexWrap: "wrap", gap: 10 }, metric: { width: "48%", backgroundColor: "#020617", borderRadius: 12, padding: 12, gap: 5 }, metricValue: { color: "#f8fafc", fontWeight: "900" }, dangerValue: { color: "#fca5a5", fontWeight: "900" }, warningText: { color: "#fca5a5", fontWeight: "800", lineHeight: 20 }, successText: { color: "#86efac", fontWeight: "800", lineHeight: 20 }, routeRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, borderBottomWidth: 1, borderBottomColor: "#1e293b", paddingVertical: 9 }, sectorRow: { flexDirection: "row", justifyContent: "space-between", gap: 12, borderBottomWidth: 1, borderBottomColor: "#1e293b", paddingVertical: 10 }, sectorCopy: { flex: 1, gap: 4 }, sectorName: { color: "#fff", fontWeight: "900", fontSize: 16 }, targetInput: { width: 76, minHeight: 42, borderRadius: 10, borderWidth: 1, borderColor: "#7e22ce", backgroundColor: "#020617", color: "#fff", textAlign: "center", fontWeight: "900" }, warning: { backgroundColor: "#1c1418", borderColor: "#854d0e", borderWidth: 1, borderRadius: 18, padding: 15, gap: 7 }, warningTitle: { color: "#fde68a", fontWeight: "900" },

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
  av3bInputGrid: {
    flexDirection: "row",
    flexWrap: "wrap"
  },
  av3bField: {
    flexGrow: 1,
    flexBasis: 260,
    minWidth: 0
  },
  av3bSectorRowNarrow: {
    flexDirection: "column",
    alignItems: "stretch"
  },

  /* PC-030M20AV3AH RESPONSIVE CALIBRATION */
  av3ahCardNarrow: {
    padding: 14,
    borderRadius: 16
  },
  av3ahField: {
    width: "100%",
    minWidth: 0
  },
  av3ahPresetRowNarrow: {
    flexDirection: "column",
    alignItems: "stretch"
  },
  av3ahPreset: {
    minHeight: 44,
    justifyContent: "center"
  },
  av3ahMetricsNarrow: {
    flexDirection: "column"
  },
  av3ahMetric: {
    minWidth: 0
  },
  av3ahRouteRowCompact: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: 5
  },
  av3ahRouteLabel: {
    flexShrink: 1
  },
  av3ahRouteValueCompact: {
    textAlign: "left"
  },
  av3ahSectorRowCompact: {
    alignItems: "flex-start"
  },
  av3ahSectorRowNarrow: {
    flexDirection: "column",
    alignItems: "stretch"
  },
  av3ahTargetWrap: {
    width: "100%",
    gap: 5
  },
  av3ahTargetInputCompact: {
    width: "100%",
    textAlign: "left",
    paddingHorizontal: 12
  }
});
