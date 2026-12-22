// Exact canonical Practice accounting/preflight and settlement logic from
// practiceExecutionAccountingService.js (P2 verified source), with storage,
// authenticated owner and clock injected. No network, browser or REAL adapter.
export function createPracticeOmsAccountingKernel({owner,withPracticePortfolioTransaction,clock=()=>new Date()}) {
const getPracticeAdmissionRuntimeStatus=()=>({activeOwner:owner});
const PRACTICE_EXECUTION_FEE_POLICY = Object.freeze({
  commissionRatePct: 1.2,
  otherChargesRatePct: 0.2,
  minimumCommission: 0,
  fixedCharges: 0
});

function number(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/*
 * PC-031B4M7C5D7C1
 *
 * Canonical Practice execution currency boundary.
 *
 * Practice Funds persists cash at two decimal places, so Practice
 * execution accounting must use the same monetary precision.
 * Keep share quantities and security prices at their original
 * precision; normalize monetary results only.
 */
function roundPracticeMoney(value) {
  const parsed = number(value);

  return (
    Math.round(
      (parsed + Number.EPSILON) * 100
    ) / 100
  );
}

function canonicalSymbol(value) {
  return String(value || "").trim().toUpperCase();
}

function buildPracticeExecutionEstimate({
  side,
  quantity,
  price,
  cash = 0
} = {}) {
  const canonicalSide = String(side || "BUY").toUpperCase();
  const qty = number(quantity);
  const tradePrice = number(price);

  if (qty <= 0 || tradePrice <= 0) {
    const error = new Error("INVALID_PRACTICE_FILL");
    error.code = "INVALID_PRACTICE_FILL";
    throw error;
  }

  /*
   * Currency values are normalized where money is created.
   *
   * This deliberately does not round quantity or tradePrice.
   * A security price may legitimately have more precision than
   * the Practice cash ledger, while settled monetary values use
   * the same two-decimal contract as Practice Funds.
   */
  const gross =
    roundPracticeMoney(
      qty * tradePrice
    );

  const brokerFee =
    roundPracticeMoney(
      gross *
        (
          PRACTICE_EXECUTION_FEE_POLICY
            .commissionRatePct / 100
        )
    );

  const regulatoryFee =
    roundPracticeMoney(
      gross *
        (
          PRACTICE_EXECUTION_FEE_POLICY
            .otherChargesRatePct / 100
        )
    );

  const fixedCharges =
    roundPracticeMoney(
      PRACTICE_EXECUTION_FEE_POLICY.fixedCharges
    );

  const totalFees =
    roundPracticeMoney(
      brokerFee +
      regulatoryFee +
      fixedCharges
    );

  const totalCost =
    roundPracticeMoney(
      canonicalSide === "BUY"
        ? gross + totalFees
        : Math.max(gross - totalFees, 0)
    );

  const cashBefore =
    roundPracticeMoney(cash);

  const remainingCash =
    roundPracticeMoney(
      canonicalSide === "BUY"
        ? cashBefore - totalCost
        : cashBefore + totalCost
    );

  return {
    qty,
    price: tradePrice,
    gross,
    brokerFee,
    regulatoryFee,
    fixedCharges,
    totalFees,
    totalCost,
    remainingCash
  };
}

function applyPracticeExecutionToHoldings({
  currentPortfolio = [],
  symbol,
  name,
  sector,
  side,
  estimate
} = {}) {
  const nextPortfolio = Array.isArray(currentPortfolio)
    ? currentPortfolio.map((holding) => ({ ...holding }))
    : [];

  const canonicalSide = String(side || "BUY").toUpperCase();
  const securitySymbol = canonicalSymbol(symbol);

  if (!securitySymbol) {
    const error = new Error("PRACTICE_FILL_SYMBOL_REQUIRED");
    error.code = "PRACTICE_FILL_SYMBOL_REQUIRED";
    throw error;
  }

  const qty = number(estimate?.qty);
  const price = number(estimate?.price);
  const gross = number(estimate?.gross);
  const totalCost = number(estimate?.totalCost);

  const existingIndex = nextPortfolio.findIndex(
    (item) => canonicalSymbol(item?.symbol) === securitySymbol
  );

  const now = clock().toISOString();

  if (canonicalSide === "BUY") {
    if (existingIndex >= 0) {
      const existing = nextPortfolio[existingIndex];

      const existingQty = number(existing.quantity);
      const existingAveragePrice = number(
        existing.averagePrice || existing.averageCost
      );
      const existingCostValue =
        existingQty * existingAveragePrice;

      const newQty = existingQty + qty;
      const newCostValue =
        existingCostValue + totalCost;
      const newAveragePrice =
        newQty > 0 ? newCostValue / newQty : price;
      const newMarketValue = newQty * price;

      nextPortfolio[existingIndex] = {
        ...existing,
        quantity: newQty,
        averagePrice: newAveragePrice,
        averageCost: newAveragePrice,
        costValue: newCostValue,
        investedValue: newCostValue,
        marketPrice: price,
        price,
        marketValue: newMarketValue,
        value: newMarketValue,
        profitLoss: newMarketValue - newCostValue,
        profitLossPct:
          newCostValue > 0
            ? ((newMarketValue - newCostValue) /
                newCostValue) *
              100
            : 0,
        source: "GATECEP_BROKER_PRACTICE",
        updatedAt: now
      };
    } else {
      const averagePrice =
        qty > 0 ? totalCost / qty : price;

      nextPortfolio.push({
        symbol: securitySymbol,
        name: name || securitySymbol,
        sector: sector || "Other",
        quantity: qty,
        averagePrice,
        averageCost: averagePrice,
        costValue: totalCost,
        investedValue: totalCost,
        marketPrice: price,
        price,
        marketValue: gross,
        value: gross,
        profitLoss: gross - totalCost,
        profitLossPct:
          totalCost > 0
            ? ((gross - totalCost) / totalCost) * 100
            : 0,
        source: "GATECEP_BROKER_PRACTICE",
        createdAt: now,
        updatedAt: now
      });
    }

    return nextPortfolio;
  }

  if (canonicalSide === "SELL") {
    if (existingIndex < 0) {
      const error = new Error(
        `You do not hold ${securitySymbol}.`
      );
      error.code = "PRACTICE_HOLDING_REQUIRED";
      throw error;
    }

    const existing = nextPortfolio[existingIndex];
    const existingQty = number(existing.quantity);

    if (qty > existingQty) {
      const error = new Error(
        `You only hold ${existingQty} shares of ${securitySymbol}.`
      );
      error.code = "PRACTICE_SELL_QUANTITY_EXCEEDED";
      throw error;
    }

    const remainingQty = existingQty - qty;

    if (remainingQty <= 0) {
      nextPortfolio.splice(existingIndex, 1);
    } else {
      nextPortfolio[existingIndex] = {
        ...existing,
        quantity: remainingQty,
        marketPrice: price,
        price,
        marketValue: remainingQty * price,
        value: remainingQty * price,
        source: "GATECEP_BROKER_PRACTICE",
        updatedAt: now
      };
    }

    return nextPortfolio;
  }

  const error = new Error("INVALID_PRACTICE_SIDE");
  error.code = "INVALID_PRACTICE_SIDE";
  throw error;
}

function normalizePracticeSettlements(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return {};
  }

  return { ...value };
}

function practiceSettlementFor(
  practice,
  orderId
) {
  const settlements =
    normalizePracticeSettlements(
      practice?.practiceSettlements
    );

  return (
    settlements[String(orderId)] ||
    null
  );
}

function buildPracticeSettlementMarker({
  order,
  accounting,
  simulatedTrade,
  settledAt
}) {
  return {
    executionOrderId:
      String(order.id),

    applied: true,

    practiceAccounting: {
      ...accounting,
      applied: true
    },

    simulatedTrade:
      simulatedTrade
        ? { ...simulatedTrade }
        : null,

    source:
      "GATECEP_BROKER_PRACTICE",

    settledAt
  };
}

function preflightPracticeExecutionOrders({
  orders = [],
  practicePortfolio = {}
} = {}) {
  const candidates =
    Array.isArray(orders)
      ? orders
      : [];

  let workingCash =
    number(
      practicePortfolio?.availableCash
    );

  let workingHoldings =
    Array.isArray(
      practicePortfolio?.holdings
    )
      ? practicePortfolio.holdings.map(
          (holding) => ({
            ...holding
          })
        )
      : [];

  const settlements =
    normalizePracticeSettlements(
      practicePortfolio
        ?.practiceSettlements
    );

  const estimates = [];

  for (const order of candidates) {
    if (!order?.id) {
      const error =
        new Error(
          "PRACTICE_EXECUTION_ORDER_REQUIRED"
        );

      error.code =
        "PRACTICE_EXECUTION_ORDER_REQUIRED";

      throw error;
    }

    if (
      settlements[
        String(order.id)
      ]?.applied === true
    ) {
      continue;
    }

    const side =
      String(
        order?.side || "BUY"
      ).toUpperCase();

    const estimate =
      buildPracticeExecutionEstimate({
        side,
        quantity:
          order?.quantity,
        price:
          order?.price,
        cash:
          workingCash
      });

    if (
      side === "BUY" &&
      estimate.remainingCash < 0
    ) {
      const error =
        new Error(
          "INSUFFICIENT_PRACTICE_CASH"
        );

      error.code =
        "INSUFFICIENT_PRACTICE_CASH";

      error.requiredCash =
        number(
          estimate.totalCost
        );

      error.availableCash =
        number(
          workingCash
        );

      error.orderId =
        String(order.id);

      error.symbol =
        canonicalSymbol(
          order?.symbol
        );

      throw error;
    }

    workingHoldings =
      applyPracticeExecutionToHoldings({
        currentPortfolio:
          workingHoldings,

        symbol:
          order?.symbol,

        name:
          order?.name,

        sector:
          order?.sector,

        side,
        estimate
      });

    workingCash =
      number(
        estimate.remainingCash
      );

    estimates.push({
      orderId:
        String(order.id),

      side,

      symbol:
        canonicalSymbol(
          order?.symbol
        ),

      estimate
    });
  }

  return {
    ok: true,

    orderCount:
      estimates.length,

    startingCash:
      number(
        practicePortfolio
          ?.availableCash
      ),

    endingCash:
      workingCash,

    holdings:
      workingHoldings,

    estimates
  };
}

function samePracticeSettlementEvidence(left, right) {
  if (left === right) return true;

  if (
    left === null ||
    right === null ||
    typeof left !== typeof right
  ) {
    return false;
  }

  if (typeof left !== "object") {
    return false;
  }

  if (Array.isArray(left) !== Array.isArray(right)) {
    return false;
  }

  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();

  if (
    leftKeys.length !== rightKeys.length ||
    leftKeys.some((key, index) =>
      key !== rightKeys[index]
    )
  ) {
    return false;
  }

  return leftKeys.every(key =>
    samePracticeSettlementEvidence(
      left[key],
      right[key]
    )
  );
}

async function settlePracticeExecutionOrder({
  order,
  trade = {}
} = {}) {
  if (!order?.id) {
    const error = new Error(
      "PRACTICE_EXECUTION_ORDER_REQUIRED"
    );
    error.code = "PRACTICE_EXECUTION_ORDER_REQUIRED";
    throw error;
  }


const owner =
  getPracticeAdmissionRuntimeStatus().activeOwner;

if (!owner) {
  const error = new Error("PRACTICE_AUTH_REQUIRED");
  error.code = "PRACTICE_AUTH_REQUIRED";
  throw error;
}

return withPracticePortfolioTransaction(
  owner,
  async transaction => {
    const practice = transaction.portfolio;
    const storage = transaction.storage;

  ;
  const holdings = Array.isArray(practice?.holdings)
    ? practice.holdings
    : [];
  const cashBefore = number(practice?.availableCash);

  const durableSettlement =
    practiceSettlementFor(
      practice,
      order.id
    );


if (durableSettlement?.applied === true) {
  const durableTrade =
    durableSettlement.simulatedTrade;

  if (
    durableSettlement.executionOrderId !==
      String(order.id) ||
    durableTrade?.executionOrderId !==
      String(order.id)
  ) {
    throw new Error(
      "PRACTICE_SETTLEMENT_EVIDENCE_CONFLICT"
    );
  }

  const rawHistory =
    await storage.getItem("practiceSimulatedTrades");

  const history = rawHistory
    ? JSON.parse(rawHistory)
    : [];

  if (!Array.isArray(history)) {
    throw new Error("PRACTICE_HISTORY_INVALID");
  }

  const matches = history.filter(
    item =>
      String(item?.executionOrderId || "") ===
      String(order.id)
  );

  if (matches.length > 1) {
    throw new Error("PRACTICE_HISTORY_DUPLICATE");
  }

  let historyRecovered = false;

  if (matches.length === 1) {
    if (
      !samePracticeSettlementEvidence(
        matches[0],
        durableTrade
      )
    ) {
      throw new Error(
        "PRACTICE_SETTLEMENT_EVIDENCE_CONFLICT"
      );
    }
  } else {
    await storage.setItem(
      "practiceSimulatedTrades",
      JSON.stringify([...history, durableTrade])
    );

    historyRecovered = true;
  }

  return {
    alreadyApplied: true,
    historyRecovered,
    accounting:
      durableSettlement.practiceAccounting ||
      durableSettlement,
    trade: durableTrade
  };
}


  /*
   * OMS-local accounting evidence is not the canonical
   * economic settlement authority.
   *
   * If OMS says accounting was applied but the canonical
   * Practice settlement marker is absent, fail closed.
   * Recalculating the fill could debit/credit the Practice
   * portfolio a second time.
   */
  if (order?.practiceAccounting?.applied === true) {
    const error = new Error(
      "PRACTICE_CANONICAL_SETTLEMENT_EVIDENCE_REQUIRED"
    );

    error.code =
      "PRACTICE_CANONICAL_SETTLEMENT_EVIDENCE_REQUIRED";

    error.executionOrderId =
      order.id;

    throw error;
  }

  const side = String(
    trade?.side || order?.side || "BUY"
  ).toUpperCase();

  const estimate = buildPracticeExecutionEstimate({
    side,
    quantity:
      trade?.quantity || order?.quantity,
    price:
      trade?.price || order?.price,
    cash: cashBefore
  });

  if (
    side === "BUY" &&
    estimate.remainingCash < 0
  ) {
    const error = new Error(
      "INSUFFICIENT_PRACTICE_CASH"
    );
    error.code = "INSUFFICIENT_PRACTICE_CASH";
    throw error;
  }

  const nextPortfolio =
    applyPracticeExecutionToHoldings({
      currentPortfolio: holdings,
      symbol:
        trade?.symbol || order?.symbol,
      name:
        trade?.name || order?.name,
      sector:
        trade?.sector || order?.sector,
      side,
      estimate
    });


const rawHistory =
  await storage.getItem("practiceSimulatedTrades");

const history = rawHistory
  ? JSON.parse(rawHistory)
  : [];

if (!Array.isArray(history)) {
  throw new Error("PRACTICE_HISTORY_INVALID");
}


  const existingTrade = history.find(
    (item) =>
      String(item?.executionOrderId || "") ===
      String(order.id)
  );


if (existingTrade) {
  throw new Error(
    "PRACTICE_SETTLEMENT_EVIDENCE_CONFLICT"
  );
}


  const appliedAt = clock().toISOString();
  const tradeId =
    trade?.id ||
    `TRD-${clock().getTime()}-${canonicalSymbol(
      trade?.symbol || order?.symbol
    )}`;

  const accounting = {
    applied: true,
    appliedAt,
    tradeId,
    executionOrderId: order.id,
    quantity: estimate.qty,
    price: estimate.price,
    gross: estimate.gross,
    brokerFee: estimate.brokerFee,
    regulatoryFee: estimate.regulatoryFee,
    totalFees: estimate.totalFees,
    totalCost: estimate.totalCost,
    cashBefore,
    cashAfter: estimate.remainingCash
  };

  const simulatedTrade = {
    ...trade,
    id: tradeId,
    executionOrderId: order.id,
    symbol: canonicalSymbol(
      trade?.symbol || order?.symbol
    ),
    name:
      trade?.name ||
      order?.name ||
      canonicalSymbol(order?.symbol),
    sector:
      trade?.sector ||
      order?.sector ||
      "Other",
    side,
    quantity: estimate.qty,
    price: estimate.price,
    gross: estimate.gross,
    brokerFee: estimate.brokerFee,
    regulatoryFee: estimate.regulatoryFee,
    totalFees: estimate.totalFees,
    totalCost: estimate.totalCost,
    cashBefore,
    cashAfter: estimate.remainingCash,
    tradedAt:
      trade?.filledAt ||
      trade?.tradedAt ||
      appliedAt,
    filledAt:
      trade?.filledAt ||
      appliedAt,
    status: "SIMULATED_EXECUTED",
    settlementStatus: "SETTLED",
    executionMode: "PRACTICE",
    brokerId:
      trade?.brokerId ||
      order?.brokerId ||
      "GATECEP_PRACTICE",
    brokerName:
      trade?.brokerName ||
      order?.brokerName ||
      "GateCEP Broker",
    brokerOrderId:
      trade?.brokerOrderId ||
      order?.brokerOrderId ||
      null,
    source: "GATECEP_BROKER_PRACTICE",
    isPractice: true,
    isReal: false,
    practiceAccounting: accounting
  };

  const settledAt =
    clock().toISOString();

  const settlementMarker =
    buildPracticeSettlementMarker({
      order,
      accounting,
      simulatedTrade,
      settledAt
    });

  const practiceSettlements = {
    ...normalizePracticeSettlements(
      practice?.practiceSettlements
    ),

    [String(order.id)]:
      settlementMarker
  };

  /*
   * Holdings, cash and the durable settlement
   * marker are persisted in the SAME canonical
   * Practice Portfolio write.
   *
   * A retry therefore cannot debit or credit
   * the Practice portfolio twice even if a
   * later history/OMS write was interrupted.
   */

const investedAmount = nextPortfolio.reduce(
  (sum, item) =>
    sum +
    number(item?.quantity ?? item?.qty) *
    number(
      item?.averagePrice ??
      item?.averageCost
    ),
  0
);

const holdingsValue = nextPortfolio.reduce(
  (sum, item) =>
    sum +
    number(item?.quantity ?? item?.qty) *
    number(item?.marketPrice ?? item?.price),
  0
);

await transaction.savePortfolio({
  ...practice,
  holdings: nextPortfolio,
  availableCash: estimate.remainingCash,
  investedAmount,
  holdingsValue,
  totalValue:
    holdingsValue + estimate.remainingCash,
  practiceRevision:
    number(practice?.practiceRevision) + 1,
  practiceSettlements,
  status: "ACTIVE",
  lastActivityType:
    "GATECEP_BROKER_PRACTICE_FILL",
  lastPracticeSettlementAt: settledAt
});



await storage.setItem(
  "practiceSimulatedTrades",
  JSON.stringify([...history, simulatedTrade])
);


  return {
    alreadyApplied: false,
    accounting,
    trade: simulatedTrade,
    holdings: nextPortfolio,
    availableCash: estimate.remainingCash
  };

  });
}

return Object.freeze({preflightPracticeExecutionOrders,settlePracticeExecutionOrder,buildPracticeExecutionEstimate,applyPracticeExecutionToHoldings});
}
