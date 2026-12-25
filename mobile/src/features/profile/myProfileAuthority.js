// Display-only product-scoped projection. The existing authenticated readers
// remain the authorities; this module never creates, updates or restores data.
const fail = code => { throw Object.assign(new Error(code), { code }); };
const require = (ok, code = "PROFILE_DATA_UNAVAILABLE") => { if (!ok) fail(code); };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const present = value => typeof value === "string" && value.trim().length > 0;
const finite = value => (typeof value === "number" ||
  (typeof value === "string" && value.trim() !== "")) && Number.isFinite(Number(value));
const scoped = (context, session, authority) => context?.authority === authority &&
  context.ownerId === session.ownerId && context.productScope === session.productMode;
const realBroker = value => present(value) && value === value.trim() &&
  value !== "ALL" && !/^(GDB|GATECEP.*|PRACTICE.*|DEMO.*|SIM|SIMULATION.*)$/i.test(value.split("|")[0].trim());

export function sameProfileSession(a, b) {
  return !!a && !!b && a.ownerId === b.ownerId && a.role === b.role &&
    a.token === b.token && a.productMode === b.productMode &&
    a.grant === b.grant && a.expiry === b.expiry;
}

export function profileSessionAuthorized(session, now = Date.now()) {
  return !!session && typeof session.ownerId === "string" && uuid.test(session.ownerId) && session.role === "USER" &&
    present(session.token) && (session.productMode === "PRACTICE" ||
      (session.productMode === "REAL" && typeof session.grant === "string" && /^[a-f0-9]{64}$/.test(session.grant) &&
        Number.isFinite(session.expiry) && session.expiry > now));
}

export function profileAuthorizationError(error) {
  return [401, 403].includes(error?.status) ||
    ["REAL_STEP_UP_REQUIRED", "AUTH_REQUIRED", "REAL_DNA_SESSION_CHANGED",
      "PRACTICE_OMS_SESSION_CHANGED", "MY_PROFILE_SESSION_CHANGED"].includes(error?.code);
}

const section = (status, value = null) => ({ status, value });
const unavailable = () => section("unavailable");

function dnaSummary(context, session) {
  const dna = context.investorDNA;
  if (session.productMode === "REAL" && context.realDNAStatus === "MISSING" && dna === null) {
    return section("missing");
  }
  require(dna?.productScope === session.productMode && dna.userId === session.ownerId &&
    ["goal", "riskProfile", "experience", "timeHorizon", "contribution", "marketDrop", "investorType"]
      .every(key => present(dna[key])) && finite(dna.amount));
  return section("ready", {
    goal: dna.goal, riskProfile: dna.riskProfile, experience: dna.experience,
    timeHorizon: dna.timeHorizon, contribution: dna.contribution,
    marketDrop: dna.marketDrop, investorType: dna.investorType, amount: Number(dna.amount),
    startingCapital: finite(dna.startingCapital) ? Number(dna.startingCapital) : null
  });
}

function brokerLinks(result, session) {
  require(result?.ok === true && result.source === "CLOUD" && Array.isArray(result.brokers));
  const seen = new Set();
  const links = result.brokers.map(link => {
    require(link?.userId === session.ownerId && present(link.id) && !seen.has(link.id) &&
      realBroker(link.broker));
    seen.add(link.id);
    return { id: link.id, broker: link.broker, status: link.status,
      clientNumber: link.clientNumber, cdsNumber: link.cdsNumber };
  });
  return section(links.length ? "ready" : "missing", links);
}

function assertRealRows(rows, session) {
  require(Array.isArray(rows) && rows.every(row => row && realBroker(row.broker) &&
    (!Object.hasOwn(row, "userId") || row.userId === session.ownerId) &&
    (!Object.hasOwn(row, "ownerId") || row.ownerId === session.ownerId) &&
    (!Object.hasOwn(row, "productScope") || row.productScope === "REAL") &&
    !row.isPractice && !/PRACTICE|SIMULATION/i.test(String(row.source || ""))));
}

function valuePortfolio(holdings, cash, prices, deps, mode, openingCapital = null) {
  require(Array.isArray(holdings) && finite(cash));
  const input = mode === "PRACTICE" ? holdings.map(deps.normalizePracticeHolding) : holdings;
  require(input.every(row => present(row?.symbol) && finite(row.quantity) && Number(row.quantity) >= 0));
  const valuation = deps.overlayQuotes(input, prices);
  require(Array.isArray(valuation?.holdings) && valuation.holdings.length === input.length);
  // Do not transform an unknown price into a credible-looking zero. The
  // canonical overlay retains broker/Practice valuation when no quote exists.
  require(valuation.holdings.every(row => Number(row.quantity) === 0 ||
    [row.marketPrice, row.price].some(price => finite(price) && Number(price) > 0)));
  const { summary } = deps.calculateSummary({ holdings: valuation.holdings, cash: Number(cash) });
  require(summary && ["totalValue", "totalCash", "netWorth", "holdingsCount"].every(
    key => Number.isFinite(summary[key])) && summary.holdingsCount === holdings.length);
  const coverage = valuation.updatedCount;
  require(Number.isInteger(coverage) && coverage >= 0 && coverage <= holdings.length);
  const stale = valuation.holdings.some(row => row.marketPriceStatus === "STALE");
  const source = coverage === 0
    ? (holdings.length ? (mode === "REAL" ? "Broker valuation" : "Saved Practice valuation") : "No holdings")
    : (stale ? "Last verified market prices" : "Verified market prices") +
      (coverage < holdings.length ? " + saved valuations" : "");
  return section("ready", { cash: summary.totalCash, holdingsValue: summary.totalValue,
    netWorth: summary.netWorth, holdingsCount: summary.holdingsCount,
    openingCapital, valuationSource: source,
    quoteCoverage: coverage, marketDate: coverage > 0 ? prices?.marketDate ?? null : null });
}

export function createMyProfileReader(deps) {
  return async function load(expected, isCurrent = () => true) {
    async function check() {
      const actual = await deps.readSession();
      require(isCurrent() && sameProfileSession(expected, actual), "MY_PROFILE_SESSION_CHANGED");
      require(profileSessionAuthorized(actual), actual?.productMode === "REAL" ?
        "REAL_STEP_UP_REQUIRED" : "MY_PROFILE_SESSION_CHANGED");
    }
    await check();
    // Operational errors affect only the relevant section. Authorization
    // failure in any REAL reader invalidates the entire scoped projection.
    const read = async fn => {
      try { return await fn(); }
      catch (error) {
        if (profileAuthorizationError(error)) throw error;
        return unavailable();
      }
    };
    const quotes = () => deps.loadQuotes().catch(() => ({ status: "UNAVAILABLE", quotes: [] }));
    let investor, broker, portfolio;
    if (expected.productMode === "PRACTICE") {
      const context = await read(async () => {
        const data = await deps.loadPractice();
        require(scoped(data, expected, "SERVER_PRACTICE_OMS_CACHE"));
        return section("ready", data);
      });
      await check();
      if (context.status !== "ready") {
        investor = broker = portfolio = unavailable();
      } else {
        const data = context.value;
        investor = await read(() => dnaSummary(data, expected));
        const p = data.practicePortfolio;
        const validPortfolio = p?.type === "GATECEP_PRACTICE_PORTFOLIO" &&
          p.status === "ACTIVE" && (!p.ownerId || p.ownerId === expected.ownerId) &&
          (!p.productScope || p.productScope === "PRACTICE") &&
          (!p.brokerId || p.brokerId === "GDB");
        broker = validPortfolio ? section("ready", [{ id: "GDB", broker: "GateCEP Demo Broker (GDB)", status: "Virtual" }]) : unavailable();
        portfolio = await read(async () => {
          require(validPortfolio);
          return valuePortfolio(p.holdings, p.availableCash, await quotes(), deps, "PRACTICE",
            finite(p.initialInvestmentCapital) ? Number(p.initialInvestmentCapital) : null);
        });
      }
    } else {
      [investor, broker, portfolio] = await Promise.all([
        read(async () => {
          const context = await deps.loadRealDNA(expected);
          require(scoped(context, expected, "SERVER_REAL_DNA"));
          return dnaSummary(context, expected);
        }),
        read(async () => brokerLinks(await deps.loadRealBrokers(), expected)),
        read(async () => {
          const data = await deps.loadRealPortfolio();
          require(data?.ok === true);
          assertRealRows(data.holdings, expected);
          assertRealRows(data.cashBalances, expected);
          const cash = data.availableCash ?? data.summary?.availableCash;
          require(finite(cash) && data.cashBalances.every(row => finite(row.cashBalance)) &&
            data.cashBalances.reduce((sum, row) => sum + Number(row.cashBalance), 0) === Number(cash));
          if (!data.holdings.length && !data.cashBalances.length) {
            require(Number(cash) === 0);
            return section("missing");
          }
          return valuePortfolio(data.holdings, cash, await quotes(), deps, "REAL");
        })
      ]);
    }
    await check();
    return { investor, broker, portfolio };
  };
}
