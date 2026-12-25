import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../../../", import.meta.url);
const source = relative => readFileSync(new URL(relative, root), "utf8");
const uri = code => "data:text/javascript;base64," + Buffer.from(code).toString("base64");
const helper = await import(uri(source("mobile/src/features/profile/myProfileAuthority.js")));
const { createMyProfileReader, sameProfileSession, profileSessionAuthorized } = helper;
const { calculatePortfolioSummary } = await import(uri(source("mobile/src/shared/portfolio/engine.js")));
const { applySecurityMaster } = await import(uri(source("mobile/src/utils/nseSecurityMaster.js")));
// Execute the unchanged canonical market valuation functions. Only their
// network/storage dependency imports are replaced with inert local fixtures.
const identity = uri(source("mobile/src/features/trading/securityIdentityService.js"));
const quoteSource = source("mobile/src/services/markets/canonicalNseQuoteService.js")
  .replace('import { API_URL } from "../../config/apiConfig";', 'const API_URL = "http://invalid.test";')
  .replace('import { userGetItem, userSetItem } from "../auth/userStorage";',
    'const userGetItem = async () => { throw Error("NOT_USED"); }; const userSetItem = userGetItem;')
  .replace('"../../features/trading/securityIdentityService"', JSON.stringify(identity));
const { overlayCanonicalNseQuotes } = await import(uri(quoteSource));

const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const practice = () => ({ ownerId: owner, role: "USER", token: "fixture-auth",
  productMode: "PRACTICE", grant: null, expiry: null });
const real = () => ({ ...practice(), productMode: "REAL", grant: "a".repeat(64), expiry: Date.now() + 120000 });
const dna = mode => ({ userId: owner, productScope: mode, goal: "WEALTH_GROWTH",
  riskProfile: mode === "REAL" ? "GROWTH" : "BALANCED", experience: "BEGINNER",
  timeHorizon: "5_PLUS_YEARS", contribution: "MONTHLY", amount: 1000,
  marketDrop: "WAIT", investorType: "Builder", ...(mode === "REAL" ? {startingCapital: 90000} : {}) });
const holdings = [{ userId: owner, broker: "AIB|fixture", symbol: "SCOM", quantity: "10",
  marketPrice: "20", averagePrice: "10", marketValue: 200 }];
const broker = { userId: owner, id: "link-a", broker: "AIB-AXYS", clientNumber: "fixture-client",
  cdsNumber: "fixture-cds", status: "ACTIVE" };
const rp = () => ({ ok: true, holdings: structuredClone(holdings),
  cashBalances: [{ userId: owner, broker: "AIB|fixture", cashBalance: "396.15" }], availableCash: "396.15" });
const pp = () => ({ authority: "SERVER_PRACTICE_OMS_CACHE", ownerId: owner, productScope: "PRACTICE",
  investorDNA: dna("PRACTICE"), practicePortfolio: { ownerId: owner, productScope: "PRACTICE",
    brokerId: "GDB", type: "GATECEP_PRACTICE_PORTFOLIO", status: "ACTIVE",
    initialInvestmentCapital: 10000, availableCash: 9800,
    holdings: [{ symbol: "SCOM", quantity: 10, marketPrice: "20", averagePrice: "20", isPractice: true }] } });
const rd = () => ({ authority: "SERVER_REAL_DNA", ownerId: owner, productScope: "REAL",
  realDNAStatus: "READY", investorDNA: dna("REAL") });
const quote = { status: "STALE", source: "LOCAL_VERIFIED_EOD", valuationEligible: true,
  marketDate: "2020-01-02", quotes: [{ symbol: "SCOM", price: 25 }] };
const denied = () => { throw Object.assign(Error("denied"), { status: 403 }); };
const unavailable = () => { throw Error("offline"); };
function fixture(session, override = {}) {
  let current = session;
  const calls = [];
  const record = (name, fn) => async (...args) => { calls.push(name); return fn(...args); };
  const deps = {
    readSession: async () => current,
    loadPractice: record("PRACTICE", pp),
    loadRealDNA: record("REAL_DNA", rd),
    loadRealBrokers: record("REAL_BROKERS", () => ({ ok: true, source: "CLOUD", brokers: [broker] })),
    loadRealPortfolio: record("REAL_PORTFOLIO", rp),
    loadQuotes: record("QUOTES", () => quote),
    overlayQuotes: overlayCanonicalNseQuotes,
    calculateSummary: calculatePortfolioSummary,
    normalizePracticeHolding: applySecurityMaster,
    ...override
  };
  return { load: createMyProfileReader(deps), calls, change: next => { current = next; } };
}

test("Practice uses only verified scoped Practice DNA, GDB and virtual balances", async () => {
  const session = practice(), f = fixture(session);
  const v = await f.load(session);
  assert.deepEqual(f.calls, ["PRACTICE", "QUOTES"]);
  assert.equal(v.investor.value.riskProfile, "BALANCED");
  assert.equal(v.broker.value[0].id, "GDB");
  assert.equal(v.portfolio.value.openingCapital, 10000);
  assert.equal(v.portfolio.value.cash, 9800);
  assert.equal(v.portfolio.value.holdingsValue, 250);
  assert.equal(v.portfolio.value.netWorth, 10050);
});

test("REAL uses independent DNA, cloud broker identity and canonical current-price overlay", async () => {
  const session = real(), f = fixture(session);
  const v = await f.load(session);
  assert.equal(f.calls.includes("PRACTICE"), false);
  assert.equal(v.investor.value.riskProfile, "GROWTH");
  assert.equal(v.investor.value.startingCapital, 90000);
  assert.equal(v.broker.value[0].broker, "AIB-AXYS");
  assert.equal(v.portfolio.value.cash, 396.15);
  assert.equal(v.portfolio.value.holdingsValue, 250);
  assert.equal(v.portfolio.value.netWorth, 646.15);
  assert.equal(v.portfolio.value.holdingsCount, 1);
  assert.equal(v.portfolio.value.valuationSource, "Last verified market prices");
});

test("failed market read preserves broker valuation and does not mutate holdings", async () => {
  const session = real(), record = rp(), before = JSON.stringify(record);
  const v = await fixture(session, { loadRealPortfolio: async () => record, loadQuotes: async () => unavailable() }).load(session);
  assert.equal(v.portfolio.value.holdingsValue, 200);
  assert.equal(v.portfolio.value.valuationSource, "Broker valuation");
  assert.equal(JSON.stringify(record), before);
});

test("multiple registered broker links are retained without collapsing aliases or selecting the first", async () => {
  const session = real();
  const v = await fixture(session, { loadRealBrokers: async () => ({ ok: true, source: "CLOUD",
    brokers: [broker, { ...broker, id: "link-b", broker: "ABC" }] }) }).load(session);
  assert.deepEqual(v.broker.value.map(x => x.broker), ["AIB-AXYS", "ABC"]);
});

test("empty successful REAL portfolio and absent DNA are distinct from failed requests", async () => {
  const session = real();
  const v = await fixture(session, {
    loadRealDNA: async () => ({ ...rd(), realDNAStatus: "MISSING", investorDNA: null }),
    loadRealPortfolio: async () => ({ ok: true, holdings: [], cashBalances: [], availableCash: 0 }),
    loadRealBrokers: async () => ({ ok: true, source: "CLOUD", brokers: [] })
  }).load(session);
  assert.deepEqual([v.investor.status, v.broker.status, v.portfolio.status], ["missing", "missing", "missing"]);
});

test("a genuine zero cash balance is displayed only from valid evidence", async () => {
  const session = real();
  const v = await fixture(session, { loadRealPortfolio: async () => ({ ...rp(), availableCash: 0, cashBalances: [{ ...rp().cashBalances[0], cashBalance: 0 }] }) }).load(session);
  assert.equal(v.portfolio.status, "ready");
  assert.equal(v.portfolio.value.cash, 0);
});

test("portfolio failure is unavailable, while independent confirmed DNA and broker remain visible", async () => {
  const session = real();
  const v = await fixture(session, { loadRealPortfolio: async () => unavailable() }).load(session);
  assert.equal(v.portfolio.status, "unavailable");
  assert.equal(v.portfolio.value, null);
  assert.equal(v.investor.status, "ready");
  assert.equal(v.broker.status, "ready");
  const w = await fixture(session, { loadRealPortfolio: async () => ({ ...rp(), availableCash: 0 }) }).load(session);
  assert.equal(w.portfolio.status, "unavailable");
});

test("unverified Practice context and substituted REAL identity cannot become profile data", async () => {
  const session = practice();
  const v = await fixture(session, { loadPractice: async () => ({ ...pp(), ownerId: other }) }).load(session);
  assert.deepEqual([v.investor.status, v.broker.status, v.portfolio.status], ["unavailable", "unavailable", "unavailable"]);
  const r = real();
  const w = await fixture(r, { loadRealDNA: async () => ({ ...rd(), investorDNA: dna("PRACTICE") }),
    loadRealBrokers: async () => ({ ok: true, source: "LOCAL_PROFILE", brokers: [broker] }) }).load(r);
  assert.equal(w.investor.status, "unavailable");
  assert.equal(w.broker.status, "unavailable");
});

test("cross-owner broker, virtual holdings or cash in a REAL response fail closed", async () => {
  const session = real();
  const v = await fixture(session, { loadRealBrokers: async () => ({ ok: true, source: "CLOUD", brokers: [{ ...broker, userId: other }] }),
    loadRealPortfolio: async () => ({ ...rp(), holdings: [{ ...holdings[0], broker: "GDB" }] }) }).load(session);
  assert.equal(v.broker.status, "unavailable");
  assert.equal(v.portfolio.status, "unavailable");
  const w = await fixture(session, { loadRealPortfolio: async () => ({ ...rp(),
    cashBalances: [{ broker: "GATECEP_PRACTICE", cashBalance: 0 }] }) }).load(session);
  assert.equal(w.portfolio.status, "unavailable");
});

test("missing, expired or denied REAL grant prevents any REAL/Practice fallback", async () => {
  const session = { ...real(), expiry: Date.now() - 1 }, f = fixture(session);
  await assert.rejects(f.load(session), { code: "REAL_STEP_UP_REQUIRED" });
  assert.deepEqual(f.calls, []);
  const good = real();
  await assert.rejects(fixture(good, { loadRealBrokers: async () => denied() }).load(good), { status: 403 });
  assert.equal(profileSessionAuthorized({ ...good, grant: null }), false);
});

test("delayed REAL result is rejected after mode, owner, token or grant changes", async () => {
  for (const patch of [{ productMode: "PRACTICE", grant: null, expiry: null },
      { ownerId: other }, { token: "new-session" }, { grant: "b".repeat(64) }]) {
    const session = real();
    let resolve, started;
    const gate = new Promise(r => { resolve = r; });
    const begun = new Promise(r => { started = r; });
    const f = fixture(session, { loadRealPortfolio: async () => { started(); await gate; return rp(); } });
    const pending = f.load(session);
    await begun;
    f.change({ ...session, ...patch });
    resolve();
    await assert.rejects(pending, { code: "MY_PROFILE_SESSION_CHANGED" });
    assert.equal(sameProfileSession(session, { ...session, ...patch }), false);
  }
});

test("focus cancellation rejects delayed protected data and invalid prices are not displayed as zero", async () => {
  const session = real();
  let active = true;
  const f = fixture(session, { loadRealPortfolio: async () => { active = false; return rp(); } });
  await assert.rejects(f.load(session, () => active), { code: "MY_PROFILE_SESSION_CHANGED" });
  const v = await fixture(session, { loadRealPortfolio: async () => ({ ...rp(),
    holdings: [{ ...holdings[0], marketPrice: null }] }), loadQuotes: async () => ({ status: "UNAVAILABLE", quotes: [] }) }).load(session);
  assert.equal(v.portfolio.status, "unavailable");
});

test("active route wires read-only scoped authorities and retains Account Edit password verification and contact route", () => {
  const ui = source("mobile/app/my-profile.js");
  const edit = source("mobile/app/account-edit.js");
  for (const expected of [
    'loadPractice: loadScopedPracticeContextIfEnabled', 'loadRealDNA: loadServerRealInvestorContext',
    'getUserBrokers({ requireCloud: true })', 'getRealPortfolio({ broker: "ALL" })',
    'overlayQuotes: overlayCanonicalNseQuotes', 'calculateSummary: calculatePortfolioSummary',
    'router.push("/account-edit")', 'router.push("/verify-registration")',
    'getCurrentUser(accessToken)', 'getMyRealSubscription(accessToken)',
    'subscribePracticeSelection(refresh)', 'profileSessionAuthorized(selection)',
    'realUsable ? <Pressable', 'router.push("/real-password-reauth")'
  ]) assert.ok(ui.includes(expected), expected);
  for (const old of ['getInvestorProfile(', 'loadUnifiedPortfolio(', 'getUserCash(', 'userGetItem(',
    'router.push("/investor-profile-edit")', '<ActiveUserBanner', 'createInvestorDNA(', 'confirmServerRealDNA(']) {
    assert.equal(ui.includes(old), false, old);
  }
  assert.match(edit, /clearRealGrant\(\);\s*clearProductMode\(\);/);
  assert.match(edit, /password: currentPassword/);
  assert.match(edit, /verify your changed contacts/);
});
