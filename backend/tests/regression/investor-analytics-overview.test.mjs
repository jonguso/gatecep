import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  summarizeConcentrationEvidence, summarizeHealthEvidence,
  summarizeCurrentContributors, summarizeWorstModeledStress
} from "../../../mobile/src/features/analytics/investorAnalyticsOverviewService.js";

const alerts = [
  { id: "warning", status: "WARNING", label: "Banking", message: "Approaching the configured sector limit.", severity: "MEDIUM" },
  { id: "breach", status: "BREACHED", label: "ETF", message: "Exceeds the configured holding limit.", severity: "HIGH" }
];
const concentration = {
  status: "LIMIT_BREACH",
  summary: { breached: 1, warnings: 1, withinLimit: 8, totalChecks: 10 },
  alerts
};

test("current concentration findings rank breaches first without mutating source", () => {
  const result = summarizeConcentrationEvidence(concentration);
  assert.equal(result.available, true);
  assert.equal(result.breached, 1);
  assert.equal(result.warnings, 1);
  assert.deepEqual(result.alerts.map(a => a.id), ["breach", "warning"]);
  assert.equal(alerts[0].id, "warning");
});
test("true assessed zero is different from unavailable concentration evidence", () => {
  const available = summarizeConcentrationEvidence({ status: "WITHIN_LIMITS", summary: { breached: 0, warnings: 0, withinLimit: 8, totalChecks: 8 }, alerts: [] });
  assert.equal(available.available, true);
  assert.equal(available.breached, 0);
  for (const candidate of [null, { status:"PARTIAL", alerts: [], summary: null }, { ...concentration, alerts: [] }, { ...concentration, status: "WITHIN_LIMITS" }, { ...concentration, summary: { ...concentration.summary, totalChecks: 0 } }]) {
    const result = summarizeConcentrationEvidence(candidate);
    assert.equal(result.available, false);
    assert.equal(result.breached, null);
    assert.equal(result.warnings, null);
  }
});
test("duplicate, malformed and inconsistent findings fail closed", () => {
  for (const candidate of [[alerts[0], alerts[0]], [null, alerts[1]], [alerts[0], { ...alerts[1], message: "" }]]) {
    assert.equal(summarizeConcentrationEvidence({ ...concentration, alerts: candidate }).available, false);
  }
});
const health = {
  evidence: "AUTHORIZED_REAL_PORTFOLIO", scope:"AVAILABLE_COMPONENTS_ONLY", status:"PARTIAL",
  score: null, partialScore: 41, weighting: { evidenceCoveragePercentage: 40, availableWeightPercentage: 70 },
  components: [
    { code:"RISK", label:"Risk Management", score:49, available:true },
    { code:"PERFORMANCE", label:"Performance", score:35, available:true },
    { code:"REBALANCING", label:"Allocation Alignment", score:null, available:false, message:"Not connected" },
    { code:"LIQUIDITY", label:"Liquidity", score:35, available:true },
    { code:"OPERATIONS", label:"Operational Integrity", score:null, available:false }
  ]
};
test("partial health preserves score, evidence coverage and missing component reasons", () => {
  const result = summarizeHealthEvidence(health);
  assert.equal(result.partialScore, 41);
  assert.equal(result.coverage, 40);
  assert.equal(result.components[2].score, null);
  assert.equal(result.components[2].message, "Not connected");
  assert.equal(result.components[4].score, null);
  assert.equal(result.components.filter(c => c.score !== null).length, 3);
});
test("wrong product or unsupported full assessment cannot produce a health score", () => {
  for (const candidate of [null, { ...health, evidence:"PRACTICE" }, { ...health, scope:"COMPLETE" }, { ...health, status:"READY", score:90 }, { ...health, components:[null] }]) {
    assert.equal(summarizeHealthEvidence(candidate).partialScore, null);
  }
});
test("genuine zero component is distinguished from missing even when an unavailable placeholder is zero", () => {
  const result = summarizeHealthEvidence({ ...health, components: [
    { code:"RISK", label:"Risk", score:0, available:true },
    { code:"OPERATIONS", label:"Operations", score:0, available:false }
  ] });
  assert.equal(result.components[0].score, 0);
  assert.equal(result.components[1].score, null);
});
const performance = {
  status:"PARTIAL", evidence:"AUTHORIZED_REAL_CURRENT_HOLDINGS", scope:"CURRENT_UNREALIZED_ONLY",
  holdings: [
    { symbol:"A", gainLoss:-147.51, marketValue:2452.49, investedValue:2600 },
    { symbol:"B", gainLoss:20, marketValue:120, investedValue:100 },
    { symbol:"C", gainLoss:0, marketValue:50, investedValue:50 }
  ]
};
test("current unrealized attribution identifies gains, losses and unchanged securities", () => {
  const result = summarizeCurrentContributors(performance);
  assert.deepEqual([result.positive,result.negative,result.flat],[1,1,1]);
  assert.equal(result.best.symbol,"B");
  assert.equal(result.worst.symbol,"A");
  assert.equal(performance.holdings[0].symbol,"A");
});
test("incomplete cost evidence or non-REAL attribution is not a zero return", () => {
  for (const candidate of [null, { ...performance, evidence:"PRACTICE" }, { ...performance, scope:"HISTORICAL" }, { ...performance, holdings:[] }, { ...performance, holdings:[{ ...performance.holdings[0], investedValue:null }] }]) {
    assert.equal(summarizeCurrentContributors(candidate),null);
  }
  const flat = summarizeCurrentContributors({ ...performance, holdings:[performance.holdings[2]] });
  assert.equal(flat.flat,1);
  assert.equal(flat.best,null);
  assert.equal(flat.worst,null);
});
test("hypothetical stress identifies the largest modeled loss, not a realized loss", () => {
  assert.deepEqual(summarizeWorstModeledStress({ status:"HIGH_EXPOSURE", scenarios:[
    { label:"Market shock", lossAmount:4490, lossPercentage:18 },
    { label:"Sector shock", lossAmount:1750, lossPercentage:7 }
  ] }), { label:"Market shock", lossAmount:4490, lossPercentage:18 });
  for (const candidate of [null, {scenarios:[]}, {status:"NOT_READY",scenarios:[{label:"A",lossAmount:0,lossPercentage:0}]}, {scenarios:[{label:"A",lossAmount:null,lossPercentage:null}]}])
    assert.equal(summarizeWorstModeledStress(candidate),null);
});
const source = name => readFileSync(new URL("../../../mobile/app/"+name+".js",import.meta.url),"utf8");
test("all three main screens preserve protected loader and expiry paths, without sequential detail controls", () => {
  for (const name of ["unified-portfolio-analytics","performance","portfolio-risk"]) {
    const s = source(name);
    assert.match(s,/await loadAuthorizedRealAnalytics\(\)/);
    assert.match(s,/getRealGrantExpiry/);
    assert.match(s,/readProductMode/);
    assert.match(s,/useFocusEffect/);
    assert.match(s,/InvestorJourneyNavigation/);
    assert.doesNotMatch(s,/onPress=\{(?:nextSection|previousSection|goNextSection|goPreviousSection)\}/);
    assert.doesNotMatch(s,/height:\s*detailPanelHeight/);
    assert.doesNotMatch(s,/style=\{styles\.detailPanelScroll\}/);
  }
});
test("main answers and unavailable history are direct, with only optional evidence expansion", () => {
  const a = source("unified-portfolio-analytics"), p = source("performance"), r = source("portfolio-risk");
  assert.match(a,/title="What needs attention"/);
  assert.match(a,/title="Portfolio health"/);
  assert.match(a,/summarizeConcentrationEvidence\(analytics\?\.concentration\)/);
  assert.match(p,/!historyAvailable \?/);
  assert.match(p,/Verified REAL valuation history is not connected/);
  assert.match(p,/setSnapshots\(\[\]\)/);
  assert.match(p,/router\.push\("\/wealth-journey"\)/);
  assert.match(r,/title="Risk findings"/);
  assert.match(r,/title="Risk profile and limits"/);
  assert.match(r,/onPress=\{\(\) => handleApplyProfile\(profile\)\}/);
  assert.match(r,/visible=\{Boolean\(selectedSector\)\}/);
  assert.match(r,/await saveRealRiskProfile/);
});
