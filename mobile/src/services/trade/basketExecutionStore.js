import { readServerPracticeOms, runServerPracticeOmsCommand } from "../../features/investor/practiceServerOmsRuntime";
import { createPersistentPracticeOmsStore, persistentPracticeOmsEnabled, holdLegacyPracticeOmsWriter } from "./practiceOmsFrontendAdapter";
import { buildRealOrderBrokerEligibility } from "./brokerExecutionEligibilityService";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getStoredAccessToken, getStoredUser } from "../../features/auth/storage/authStorage";
import { readProductMode } from "../../features/auth/realProductModeSession.uat01k1";
import { placeBrokerOrder } from "../brokers/brokerAdapters";
import { loadBrokerAccounts } from "../brokers/brokerAccountStore";
import { loadTradeBasket } from "./tradeBasketStore";
import { addExecutionAuditEvent } from "./executionAuditStore";
import {
  ORDER_STATUS,
  isActiveOrder,
  isClosedOrder
} from "./orderLifecycle";
import {
  settlePracticeExecutionOrder
} from "./practiceExecutionAccountingService";
import {
  archiveClosedPracticeExecution
} from "./practiceExecutionHistoryService";
import {
  isCurrentNseSecurity
} from "../../utils/nseSecurityMaster";

const ACTIVE_BASKET_EXECUTION_KEY = "practiceActiveBasketExecution.uat14b2c1";
const PREVIOUS_EXECUTION_KEY = "activeBasketExecution";

const serverPracticeOms = createPersistentPracticeOmsStore({
  identity: practiceIdentity,
  read: readServerPracticeOms,
  command: runServerPracticeOmsCommand,
  loadBasket: loadTradeBasket,
  normalize: normalizeExecution
});
export async function runPersistentPracticeExecution(expectedExecutionId) {
  return serverPracticeOms.run(expectedExecutionId);
}


function isPracticeRecord(record) {
  const valid = value => value && value.executionMode === "PRACTICE" &&
    value.brokerId === "GDB" && value.advisoryOnly !== true &&
    value.scenarioFundingOnly !== true && value.isPractice !== false &&
    value.practicePortfolioMutationAllowed !== false &&
    value.brokerExecutionConfirmed !== true;
  return valid(record) && Array.isArray(record.orders) && record.orders.every(valid);
}

async function practiceIdentity() {
  const token = await getStoredAccessToken();
  const user = await getStoredUser();
  const owner = String(user?.id || "").trim().toLowerCase();
  if (!token || !owner || ["guest", "demo"].includes(owner) ||
      user?.role !== "USER" || readProductMode(token) !== "PRACTICE") {
    throw Error("PRACTICE_SESSION_REQUIRED");
  }
  return { token, owner };
}
async function assertPracticeIdentity(identity) {
  const current = await practiceIdentity();
  if (current.token !== identity.token || current.owner !== identity.owner)
    throw Error("PRACTICE_SESSION_CHANGED");
}
async function writePracticeExecution(value, identity) {
  holdLegacyPracticeOmsWriter();
  await assertPracticeIdentity(identity);
  await AsyncStorage.setItem(`gatecep:${identity.owner}:${ACTIVE_BASKET_EXECUTION_KEY}`, value);
}


// PC-031A8:
// Prevent two callers in the same running app from submitting the
// same REAL order concurrently. Persisted SUBMITTING state below
// protects the order across reload/restart boundaries.
const REAL_SUBMISSION_LOCKS = new Set();

// PC-031A24:
// Execution audit is observational evidence only.
// An audit-storage failure must never create, reverse, retry,
// block, or otherwise redefine an OMS/broker transition.
async function safeAddExecutionAuditEvent(event = {}) {
  try {
    return await addExecutionAuditEvent(event);
  } catch (error) {
    console.warn(
      "EXECUTION_AUDIT_WRITE_FAILED",
      error?.message || error
    );

    return null;
  }
}

/*
 * PC-031B4M7C5D7F5J2A
 *
 * activeBasketExecution remains the operational OMS/recovery
 * authority until every order is canonically closed.
 *
 * A CLOSED Practice execution must be accepted by durable
 * Practice execution history before the active OMS slot may
 * be released or replaced.
 *
 * REAL execution never depends on Practice history.
 */
function assertExecutionClosedForRelease(execution) {
  if (!execution?.id) {
    const error = new Error(
      "EXECUTION_RELEASE_ID_REQUIRED"
    );
    error.code =
      "EXECUTION_RELEASE_ID_REQUIRED";
    throw error;
  }

  const orders =
    Array.isArray(execution?.orders)
      ? execution.orders
      : [];

  if (!orders.length) {
    const error = new Error(
      "EXECUTION_RELEASE_ORDERS_REQUIRED"
    );
    error.code =
      "EXECUTION_RELEASE_ORDERS_REQUIRED";
    error.executionId =
      execution?.id || null;
    throw error;
  }

  const activeOrders =
    orders.filter((order) =>
      isActiveOrder(order?.status)
    );

  if (activeOrders.length) {
    const error = new Error(
      "ACTIVE_EXECUTION_RELEASE_FORBIDDEN"
    );
    error.code =
      "ACTIVE_EXECUTION_RELEASE_FORBIDDEN";
    error.executionId =
      execution?.id || null;
    error.executionMode =
      execution?.executionMode || null;
    error.activeOrderIds =
      activeOrders.map(
        (order) => order?.id
      );
    throw error;
  }

  const nonClosedOrders =
    orders.filter(
      (order) =>
        !isClosedOrder(order?.status)
    );

  if (nonClosedOrders.length) {
    const error = new Error(
      "NON_CLOSED_EXECUTION_RELEASE_FORBIDDEN"
    );
    error.code =
      "NON_CLOSED_EXECUTION_RELEASE_FORBIDDEN";
    error.executionId =
      execution?.id || null;
    error.executionMode =
      execution?.executionMode || null;
    error.nonClosedOrderIds =
      nonClosedOrders.map(
        (order) => order?.id
      );
    throw error;
  }

  return execution;
}

async function prepareExecutionForRelease(
  execution
) {
  assertExecutionClosedForRelease(
    execution
  );

  const executionMode =
    canonicalExecutionMode(
      execution?.executionMode ||
        execution?.orders?.[0]
          ?.executionMode
    );

  if (executionMode === "PRACTICE") {
    /*
     * Archive is idempotent by execution ID.
     *
     * If this throws, callers MUST fail closed:
     * activeBasketExecution remains untouched.
     */
    await archiveClosedPracticeExecution(
      execution
    );
  }

  return execution;
}

export async function createBasketExecution({ forceNew = false } = {}) {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.create({ forceNew });
  const identity = await practiceIdentity();
  const existing = await loadBasketExecution();
  const hasActiveExecution =
    existing?.orders?.some((order) => isActiveOrder(order.status)) === true;

  // PC-031B4M7C5D7F5G:
  // activeBasketExecution is the persisted OMS recovery authority.
  // Never allow forceNew to silently replace active order state.
  //
  // forceNew means "create a fresh execution instead of reusing a CLOSED
  // execution"; it does not authorize destruction of REVIEW / PENDING /
  // QUEUED / ROUTED / BROKER_SELECTED / BROKER_RECEIVED / PARTIAL_FILL state.
  if (hasActiveExecution) {
    if (forceNew) {
      const error = new Error(
        "ACTIVE_EXECUTION_REPLACEMENT_FORBIDDEN"
      );
      error.code = "ACTIVE_EXECUTION_REPLACEMENT_FORBIDDEN";
      error.executionId = existing?.id || null;
      error.executionMode = existing?.executionMode || null;
      throw error;
    }

    return existing;
  }

  /*
   * PC-031B4M7C5D7F5J2A:
   *
   * forceNew may replace a CLOSED execution only after the
   * central release boundary has validated it.
   *
   * CLOSED Practice:
   *   durable archive first, replacement second.
   *
   * CLOSED REAL:
   *   lifecycle validation only; no Practice-history
   *   dependency is introduced.
   */
  if (existing && forceNew) {
    await prepareExecutionForRelease(
      existing
    );
  }

  const basket = await loadTradeBasket();

  if (!basket?.items?.length) {
    return null;
  }

  await assertPracticeIdentity(identity);
  if (basket.executionMode !== "PRACTICE" || basket.advisoryOnly === true ||
      basket.items.some(item => item.advisoryOnly === true || item.scenarioFundingOnly === true ||
        (item.executionMode != null && item.executionMode !== "PRACTICE")))
    throw Error("PRACTICE_BASKET_REQUIRED");
  const newExecutionMode = "PRACTICE";

  if (newExecutionMode === "PRACTICE") {
    const basketBrokerId =
      String(basket.brokerId || "").trim().toUpperCase();

    const hasNonCanonicalItem =
      basket.items.some(
        (item) =>
          item.brokerId != null &&
          String(item.brokerId).trim().toUpperCase() !== "GDB"
      );

    if (
      basketBrokerId !== "GDB" ||
      hasNonCanonicalItem
    ) {
      const error = new Error("GDB_CANONICAL_ID_REQUIRED");
      error.code = "GDB_CANONICAL_ID_REQUIRED";
      throw error;
    }
  }

  const now = new Date().toISOString();

  const orders = basket.items.map((item, index) =>
    normalizeOrder({
      id: `EO-${Date.now()}-${index}`,
      basketItemId: item.id || `BI-${index}`,
      symbol: item.symbol,
      name: item.name || item.symbol,
      sector: item.sector || "NSE",
      side: item.side || "BUY",
      amount: Number(item.amount || 0),
      quantity: Number(item.quantity || 0),
      price: Number(item.price || item.limitPrice || 0),
      reason: item.reason || "Coach G recommendation",
      decisionSupport:
        item.decisionSupport && typeof item.decisionSupport === "object"
          ? item.decisionSupport
          : null,
      executionMode: basket.executionMode || "PRACTICE",
      brokerId:
        newExecutionMode === "PRACTICE"
          ? "GDB"
          : item.brokerId || basket.brokerId || null,
      brokerName:
        newExecutionMode === "PRACTICE"
          ? "GateCEP Demo Broker"
          : item.brokerName || null,
        brokerAccountId: item.brokerAccountId || basket.brokerAccountId || null,
      status: ORDER_STATUS.REVIEW,
      message: "Pending review before queue",
      createdAt: now,
      updatedAt: now
    })
  );

  const execution = normalizeExecution({
    id: `EXEC-${Date.now()}`,
    basketId: basket.id,
    source: basket.source || "COACH_G",
    executionMode: basket.executionMode || "PRACTICE",
    brokerId:
      newExecutionMode === "PRACTICE"
        ? "GDB"
        : basket.brokerId || null,
    brokerName:
      newExecutionMode === "PRACTICE"
        ? "GateCEP Demo Broker"
        : basket.brokerName || null,
      brokerAccountId: basket.brokerAccountId || null,
    status: ORDER_STATUS.REVIEW,
    createdAt: now,
    updatedAt: now,
    orders
  });

  if (!isPracticeRecord(execution)) throw Error("PRACTICE_EXECUTION_REQUIRED");
  await writePracticeExecution(JSON.stringify(execution), identity);

  return execution;
}

export async function loadBasketExecution() {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.load();
  const identity = await practiceIdentity();
  const prefix = `gatecep:${identity.owner}:`;
  let raw = await AsyncStorage.getItem(prefix + ACTIVE_BASKET_EXECUTION_KEY);
  if (raw === null) raw = await AsyncStorage.getItem(prefix + PREVIOUS_EXECUTION_KEY);
  await assertPracticeIdentity(identity);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return isPracticeRecord(parsed) && parsed.orders.length ? normalizeExecution(parsed) : null;
  } catch { return null; }
}

export async function saveBasketExecution(execution) {
  holdLegacyPracticeOmsWriter();
  if (!execution) return null;
  const identity = await practiceIdentity();
  if (!isPracticeRecord(execution)) throw Error("PRACTICE_EXECUTION_REQUIRED");
  const next = normalizeExecution({...execution, updatedAt: new Date().toISOString()});
  await writePracticeExecution(JSON.stringify(next), identity);
  return next;
}

export async function clearBasketExecution() {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.release();
  const identity = await practiceIdentity();
  const execution =
    await loadBasketExecution();

  if (!execution) {
    return null;
  }

  /*
   * PC-031B4M7C5D7F5J2A:
   *
   * Never release active/nonclosed OMS state.
   *
   * CLOSED Practice must be durably archived before the
   * active slot is emptied. Archive failure therefore leaves
   * activeBasketExecution untouched.
   *
   * CLOSED REAL is lifecycle-validated but never routed
   * through Practice history.
   */
  await prepareExecutionForRelease(
    execution
  );

  await writePracticeExecution("", identity);

  return execution;
}

export async function updateExecutionOrder(orderId, patch = {}) {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.edit(orderId, patch);
  const execution = await loadBasketExecution();

  if (!execution) return null;

  if (patch.executionMode != null && patch.executionMode !== "PRACTICE") throw Error("PRACTICE_EXECUTION_REQUIRED");
  const orders = execution.orders.map((order) =>
    order.id === orderId
      ? normalizeOrder({
          ...order,
          ...patch,
          updatedAt: new Date().toISOString()
        })
      : normalizeOrder(order)
  );

  return await saveBasketExecution({
    ...execution,
    orders
  });
}

export async function cancelExecutionOrder(orderId) {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.cancel(orderId);
  return await updateExecutionOrder(orderId, {
    status: ORDER_STATUS.CANCELLED,
    message: "Cancelled before routing"
  });
}

/*
 * PC-031B4M7C5D7I5C
 *
 * Investor-directed security replacement is permitted only
 * for editable PRACTICE review orders.
 *
 * This is deliberately separate from updateExecutionOrder():
 * that generic OMS mutation authority is also used by REAL
 * broker/reconciliation lifecycle transitions.
 *
 * Once an order is queued or later in its lifecycle, its
 * security identity is immutable through this operation.
 */
export async function replacePracticeReviewOrderSecurity(
  orderId,
  security = {}
) {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.replace(orderId, security);
  const execution = await loadBasketExecution();

  if (!execution) {
    const error = new Error(
      "PRACTICE_SECURITY_REPLACEMENT_EXECUTION_REQUIRED"
    );
    error.code =
      "PRACTICE_SECURITY_REPLACEMENT_EXECUTION_REQUIRED";
    throw error;
  }

  const order =
    execution.orders?.find(
      (item) => item.id === orderId
    ) || null;

  if (!order) {
    const error = new Error(
      "EXECUTION_ORDER_NOT_FOUND"
    );
    error.code = "EXECUTION_ORDER_NOT_FOUND";
    throw error;
  }

  const executionMode =
    canonicalExecutionMode(
      order?.executionMode ||
        execution?.executionMode
    );

  if (executionMode !== "PRACTICE") {
    const error = new Error(
      "REAL_SECURITY_REPLACEMENT_FORBIDDEN"
    );
    error.code =
      "REAL_SECURITY_REPLACEMENT_FORBIDDEN";
    throw error;
  }

  const editableStatuses = [
    ORDER_STATUS.DRAFT,
    ORDER_STATUS.REVIEW,
    ORDER_STATUS.PENDING
  ];

  if (
    !editableStatuses.includes(
      String(order?.status || "").toUpperCase()
    )
  ) {
    const error = new Error(
      "PRACTICE_SECURITY_REPLACEMENT_STATUS_FORBIDDEN"
    );
    error.code =
      "PRACTICE_SECURITY_REPLACEMENT_STATUS_FORBIDDEN";
    error.orderId = orderId;
    error.status = order?.status || null;
    throw error;
  }

  const symbol =
    String(security?.symbol || "")
      .trim()
      .toUpperCase();

  /*
   * Current-universe eligibility is enforced here, not only
   * in the UI. A stale/retired/unknown symbol must not become
   * a new editable Practice order merely because a caller
   * supplied a positive price.
   *
   * Historical holdings are unaffected by this guard.
   */
  if (!isCurrentNseSecurity(symbol)) {
    const error = new Error(
      "PRACTICE_SECURITY_NOT_CURRENTLY_AVAILABLE"
    );

    error.code =
      "PRACTICE_SECURITY_NOT_CURRENTLY_AVAILABLE";

    error.symbol = symbol;

    throw error;
  }

  const name =
    String(
      security?.name ||
        security?.companyName ||
        symbol
    ).trim();

  const sector =
    String(
      security?.sector ||
        security?.industry ||
        "NSE"
    ).trim();

  const price = Number(
    security?.price ??
      security?.lastPrice ??
      security?.currentPrice
  );

  if (
    !symbol ||
    !Number.isFinite(price) ||
    price <= 0
  ) {
    const error = new Error(
      "PRACTICE_SECURITY_REPLACEMENT_INVALID_MARKET_SECURITY"
    );
    error.code =
      "PRACTICE_SECURITY_REPLACEMENT_INVALID_MARKET_SECURITY";
    throw error;
  }

  const quantity =
    Number(order?.quantity || 0);

  const gross =
    quantity * price;

  return await updateExecutionOrder(
    orderId,
    {
      symbol,
      name: name || symbol,
      sector: sector || "NSE",
      price,
      gross,
      amount: gross,
      message:
        `Practice security changed to ${symbol} during investor review`,
      updatedAt: new Date().toISOString()
    }
  );
}



async function assertRealOrderBrokerAssignment(order = {}, execution = {}) {
  const executionMode = canonicalExecutionMode(
    order?.executionMode || execution?.executionMode
  );

  if (executionMode !== "REAL") {
    return true;
  }

  const brokerAccountId = String(order?.brokerAccountId || "").trim();
  const brokerId = String(order?.brokerId || "").trim();

  if (
    !brokerAccountId ||
    !brokerId ||
    isPracticeBrokerIdentity(brokerId)
  ) {
    const error = new Error("REAL_ORDER_BROKER_ASSIGNMENT_REQUIRED");
    error.code = "REAL_ORDER_BROKER_ASSIGNMENT_REQUIRED";
    error.orderId = order?.id || null;
    throw error;
  }

  const eligibility = await buildRealOrderBrokerEligibility({
    order,
    executionOrders: execution?.orders || []
  });

  const selected = (eligibility?.candidates || []).find(
    (candidate) =>
      String(candidate?.brokerAccountId || "").trim() === brokerAccountId &&
      String(candidate?.brokerId || "").trim().toUpperCase() ===
        brokerId.toUpperCase()
  );

  if (!selected || selected.eligible !== true) {
    const error = new Error("REAL_ORDER_BROKER_ELIGIBILITY_REQUIRED");
    error.code = "REAL_ORDER_BROKER_ELIGIBILITY_REQUIRED";
    error.orderId = order?.id || null;
    error.brokerAccountId = brokerAccountId;
    error.brokerId = brokerId;
    error.eligibilityReason =
      selected?.reason ||
      eligibility?.reason ||
      "BROKER_NOT_ELIGIBLE";
    throw error;
  }

  return selected;
}

export async function queueExecutionOrders(approvedExecution) {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.confirmPrepared(approvedExecution);
  const execution = await loadBasketExecution();

  if (!execution) return null;

  for (const order of execution.orders || []) {
    if (!isActiveOrder(order.status)) continue;
    await assertRealOrderBrokerAssignment(order, execution);
  }

  const orders = execution.orders.map((order) => {
    if (!isActiveOrder(order.status)) return normalizeOrder(order);

    return normalizeOrder({
      ...order,
      status: ORDER_STATUS.QUEUED,
      message: "Queued for broker routing",
      queuedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
  });

  const saved = await saveBasketExecution({
    ...execution,
    orders
  });

  if (saved) {
    const previousById = new Map(
      (execution.orders || []).map((order) => [
        order.id,
        order
      ])
    );

    for (const order of saved.orders || []) {
      const previous = previousById.get(order.id);

      if (
        canonicalExecutionMode(
          order?.executionMode || saved?.executionMode
        ) === "REAL" &&
        order?.status === ORDER_STATUS.QUEUED &&
        previous?.status !== ORDER_STATUS.QUEUED
      ) {
        await safeAddExecutionAuditEvent({
          executionId: saved.id || null,
          orderId: order.id || null,
          executionMode: "REAL",
          symbol: order.symbol || "",
          eventType: "REAL_ORDER_QUEUED",
          status: ORDER_STATUS.QUEUED,
          message: order.message || "Queued for broker routing",
          brokerId: order.brokerId || null,
          brokerAccountId: order.brokerAccountId || null,
          brokerName: order.brokerName || null,
          brokerOrderId: order.brokerOrderId || null
        });
      }
    }
  }

  return saved;
}

export async function routeExecutionOrder(orderId, broker = {}) {
  holdLegacyPracticeOmsWriter();
  return await updateExecutionOrder(orderId, {
    brokerId: broker.id || broker.brokerId || "GATECEP_PRACTICE",
    brokerName: broker.name || broker.brokerName || "GateCEP Broker",
    status: ORDER_STATUS.ROUTED,
    message: "Routed to broker",
    routedAt: new Date().toISOString()
  });
}

function canonicalExecutionMode(value) {
  return String(value || "UNKNOWN").trim().toUpperCase();
}

function isPracticeBrokerIdentity(value = "") {
  const raw = String(value || "").trim().toUpperCase();

  return [
    "GDB",
    "GATECEP_PRACTICE",
    "GATECEP PRACTICE",
    "GATECEP BROKER",
    "SIM",
    "SIMULATION BROKER",
    "GATECEP-DEMO",
    "GATECEP DEMO"
  ].includes(raw);
}

function isConnectedRealBrokerAccount(account = {}) {
  const brokerId = String(account?.brokerId || account?.id || "").trim();
  const mode = String(account?.connectionMode || "").toUpperCase();
  const status = String(account?.status || "ACTIVE").toUpperCase();

  return (
    !!brokerId &&
    !isPracticeBrokerIdentity(brokerId) &&
    !/PRACTICE|DEMO|SIMULATION/.test(mode) &&
    status !== "INACTIVE" &&
    status !== "DISCONNECTED" &&
    (account?.connected === true || account?.linked === true)
  );
}

async function resolveRealBrokerAccount(order = {}) {
  const accounts = (await loadBrokerAccounts()).filter(
    isConnectedRealBrokerAccount
  );

  const requestedAccountId = String(order?.brokerAccountId || "").trim();
  const requestedBrokerId = String(order?.brokerId || "")
    .trim()
    .toUpperCase();

  if (
    !requestedAccountId ||
    !requestedBrokerId ||
    isPracticeBrokerIdentity(requestedBrokerId)
  ) {
    return null;
  }

  return (
    accounts.find(
      (account) =>
        String(account?.id || "").trim() === requestedAccountId &&
        String(account?.brokerId || account?.id || "")
          .trim()
          .toUpperCase() === requestedBrokerId
    ) || null
  );
}

export async function routeExecutionOrderByMode(orderId) {
  holdLegacyPracticeOmsWriter();
  const execution = await loadBasketExecution();

  if (!execution) {
    throw new Error("ACTIVE_EXECUTION_REQUIRED");
  }

  const order = (execution.orders || []).find((item) => item.id === orderId);

  if (!order) {
    throw new Error("EXECUTION_ORDER_NOT_FOUND");
  }

  const executionMode = canonicalExecutionMode(
    order.executionMode || execution.executionMode
  );

  if (executionMode === "PRACTICE") {
    const routingStatus =
      String(order?.status || "").toUpperCase();

    if (routingStatus !== ORDER_STATUS.QUEUED) {
      const error = new Error(
        "PRACTICE_ORDER_NOT_READY_FOR_ROUTING"
      );
      error.code = "PRACTICE_ORDER_NOT_READY_FOR_ROUTING";
      error.orderId = order.id;
      error.status = routingStatus;
      throw error;
    }

    const brokerId =
      String(order?.brokerId || "").trim().toUpperCase();

    if (brokerId !== "GDB") {
      const error = new Error(
        "GDB_CANONICAL_ID_REQUIRED"
      );
      error.code = "GDB_CANONICAL_ID_REQUIRED";
      error.orderId = order.id;
      throw error;
    }

    if (
      order.brokerOrderId ||
      order.brokerReceivedAt ||
      order.submittedAt ||
      order.adapterResponse
    ) {
      const error = new Error(
        "PRACTICE_ROUTING_EVIDENCE_ALREADY_EXISTS"
      );
      error.code = "PRACTICE_ROUTING_EVIDENCE_ALREADY_EXISTS";
      error.orderId = order.id;
      throw error;
    }

    const now = new Date().toISOString();
    const brokerName = "GateCEP Demo Broker";

    return await updateExecutionOrder(orderId, {
      executionMode: "PRACTICE",
      brokerId: "GDB",
      brokerName,
      brokerOrderId: `PRACTICE-${Date.now()}-${order.symbol}`,
      brokerStatus: "PRACTICE_RECEIVED",
      status: ORDER_STATUS.BROKER_RECEIVED,
      message: "GateCEP Demo Broker received the Practice order.",
      submittedAt: now,
      brokerReceivedAt: now,
      adapterResponse: {
        ok: true,
        isPractice: true,
        brokerId: "GDB",
        brokerName,
        status: "PRACTICE_RECEIVED",
        submittedAt: now,
        receivedAt: now
      },
      isPractice: true,
      updatedAt: now
    });
  }

  throw Error("REAL_EXECUTION_DISABLED");
  const realRoutingStatus = String(order?.status || "").toUpperCase();
  const realBrokerStatus = String(order?.brokerStatus || "").toUpperCase();

  if (
    ![
      ORDER_STATUS.QUEUED,
      ORDER_STATUS.BROKER_SELECTED
    ].includes(realRoutingStatus)
  ) {
    const error = new Error("REAL_ORDER_NOT_READY_FOR_ROUTING");
    error.code = "REAL_ORDER_NOT_READY_FOR_ROUTING";
    error.orderId = order?.id || null;
    error.status = realRoutingStatus || null;
    throw error;
  }

  // A REAL order that already has a broker reference must never be
  // blindly submitted again. Its broker state must be reconciled.
  if (String(order?.brokerOrderId || "").trim()) {
    const error = new Error("REAL_ORDER_ALREADY_HAS_BROKER_REFERENCE");
    error.code = "REAL_ORDER_ALREADY_HAS_BROKER_REFERENCE";
    error.orderId = order?.id || null;
    error.brokerOrderId = order?.brokerOrderId || null;
    throw error;
  }

  if (realRoutingStatus === ORDER_STATUS.BROKER_SELECTED) {
    if (realBrokerStatus === "SUBMITTING") {
      const error = new Error("REAL_ORDER_SUBMISSION_IN_PROGRESS");
      error.code = "REAL_ORDER_SUBMISSION_IN_PROGRESS";
      error.orderId = order?.id || null;
      error.submissionAttemptId = order?.submissionAttemptId || null;
      throw error;
    }

    if (
      realBrokerStatus === "SUBMISSION_UNCERTAIN" ||
      realBrokerStatus === "MANUAL_CONFIRMATION_REQUIRED"
    ) {
      const error = new Error("REAL_ORDER_RECONCILIATION_REQUIRED");
      error.code = "REAL_ORDER_RECONCILIATION_REQUIRED";
      error.orderId = order?.id || null;
      error.brokerStatus = realBrokerStatus;
      throw error;
    }

    if (realBrokerStatus !== "ADAPTER_ERROR") {
      const error = new Error("REAL_ORDER_RETRY_NOT_ALLOWED");
      error.code = "REAL_ORDER_RETRY_NOT_ALLOWED";
      error.orderId = order?.id || null;
      error.brokerStatus = realBrokerStatus || null;
      throw error;
    }

    // Retry must remain pinned to the original assigned broker/account.
    const retryBrokerAccountId = String(
      order?.submissionBrokerAccountId || ""
    ).trim();

    const retryBrokerId = String(
      order?.submissionBrokerId || ""
    )
      .trim()
      .toUpperCase();

    const assignedBrokerAccountId = String(
      order?.brokerAccountId || ""
    ).trim();

    const assignedBrokerId = String(order?.brokerId || "")
      .trim()
      .toUpperCase();

    if (
      (retryBrokerAccountId &&
        retryBrokerAccountId !== assignedBrokerAccountId) ||
      (retryBrokerId && retryBrokerId !== assignedBrokerId)
    ) {
      const error = new Error("REAL_ORDER_RETRY_BROKER_MISMATCH");
      error.code = "REAL_ORDER_RETRY_BROKER_MISMATCH";
      error.orderId = order?.id || null;
      error.expectedBrokerAccountId =
        order?.submissionBrokerAccountId || null;
      error.expectedBrokerId = order?.submissionBrokerId || null;
      error.actualBrokerAccountId = order?.brokerAccountId || null;
      error.actualBrokerId = order?.brokerId || null;
      throw error;
    }
  }

  // Process-level duplicate-submit guard.
  if (REAL_SUBMISSION_LOCKS.has(orderId)) {
    const error = new Error("REAL_ORDER_SUBMISSION_IN_PROGRESS");
    error.code = "REAL_ORDER_SUBMISSION_IN_PROGRESS";
    error.orderId = orderId;
    throw error;
  }

  REAL_SUBMISSION_LOCKS.add(orderId);

  try {
    // PC-031A7 + A8:
    // Revalidate immediately before every REAL broker handoff/retry.
    const selectedEligibility = await assertRealOrderBrokerAssignment(
      order,
      execution
    );

    const account = await resolveRealBrokerAccount(order);

    if (!account) {
      const error = new Error("REAL_ASSIGNED_BROKER_UNAVAILABLE");
      error.code = "REAL_ASSIGNED_BROKER_UNAVAILABLE";
      error.orderId = order?.id || null;
      error.brokerAccountId = order?.brokerAccountId || null;
      error.brokerId = order?.brokerId || null;
      throw error;
    }

    const brokerId = String(account.brokerId || account.id || "").trim();
    const brokerAccountId = account.id || order.brokerAccountId || null;
    const brokerName =
      account.brokerName ||
      account.name ||
      account.broker ||
      brokerId;

    const existingSubmissionBrokerAccountId =
      order?.submissionBrokerAccountId || null;
    const existingSubmissionBrokerId =
      order?.submissionBrokerId || null;

    if (
      existingSubmissionBrokerAccountId &&
      String(existingSubmissionBrokerAccountId).trim() !==
        String(brokerAccountId || "").trim()
    ) {
      const error = new Error("REAL_ORDER_RETRY_BROKER_MISMATCH");
      error.code = "REAL_ORDER_RETRY_BROKER_MISMATCH";
      error.orderId = order?.id || null;
      throw error;
    }

    if (
      existingSubmissionBrokerId &&
      String(existingSubmissionBrokerId).trim().toUpperCase() !==
        String(brokerId || "").trim().toUpperCase()
    ) {
      const error = new Error("REAL_ORDER_RETRY_BROKER_MISMATCH");
      error.code = "REAL_ORDER_RETRY_BROKER_MISMATCH";
      error.orderId = order?.id || null;
      throw error;
    }

    const now = new Date().toISOString();
    const submissionAttemptCount =
      Number(order?.submissionAttemptCount || 0) + 1;

    const submissionAttemptId =
      `REAL-SUB-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}`;

    const executionEligibility = {
      ...(order?.executionEligibility || {}),
      side: selectedEligibility?.side || order?.side || null,
      reason: selectedEligibility?.reason || "ELIGIBLE",
      estimatedCharges:
        selectedEligibility?.estimatedCharges ??
        order?.estimatedCharges ??
        null,
      requiredCash:
        selectedEligibility?.requiredCash ??
        order?.executionEligibility?.requiredCash ??
        null,
      projectedAvailableCash:
        selectedEligibility?.projectedAvailableCash ?? null,
      requiredQuantity:
        selectedEligibility?.requiredQuantity ??
        order?.executionEligibility?.requiredQuantity ??
        null,
      projectedAvailableQuantity:
        selectedEligibility?.projectedAvailableQuantity ?? null,
      validatedAt: now,
      validationStage: "PRE_BROKER_HANDOFF"
    };

    // Persist the lock BEFORE calling the REAL broker adapter.
    // If the app restarts after this point, SUBMITTING blocks a blind retry.
    const submittingExecution =
      await updateExecutionOrder(orderId, {
        executionMode: "REAL",
        brokerId,
        brokerAccountId,
        brokerName,
        status: ORDER_STATUS.BROKER_SELECTED,
        brokerStatus: "SUBMITTING",
        brokerOrderId: null,
        adapterError: false,
        executionEligibility,
        submissionAttemptId,
        submissionAttemptCount,
        lastSubmissionAttemptAt: now,
        submissionBrokerAccountId:
          existingSubmissionBrokerAccountId || brokerAccountId,
        submissionBrokerId:
          existingSubmissionBrokerId || brokerId,
        message:
          "Submitting to assigned REAL broker. Do not retry until the broker outcome is known.",
        isPractice: false,
        updatedAt: now
      });

    if (submittingExecution) {
      await safeAddExecutionAuditEvent({
        executionId: submittingExecution.id || execution.id || null,
        orderId: order.id || orderId,
        executionMode: "REAL",
        symbol: order.symbol || "",
        eventType: "REAL_SUBMISSION_STARTED",
        status: ORDER_STATUS.BROKER_SELECTED,
        brokerStatus: "SUBMITTING",
        message:
          "REAL order submission started with the assigned broker.",
        brokerId,
        brokerAccountId,
        brokerName,
        brokerOrderId: null,
        submissionAttemptId,
        submissionAttemptCount,
        payload: {
          validationStage: "PRE_BROKER_HANDOFF",
          submissionBrokerAccountId:
            existingSubmissionBrokerAccountId || brokerAccountId,
          submissionBrokerId:
            existingSubmissionBrokerId || brokerId
        }
      });
    }

    const submittedOrder = {
      ...order,
      executionMode: "REAL",
      brokerId,
      brokerAccountId,
      brokerName,
      executionEligibility,
      submissionAttemptId,
      submissionAttemptCount,
      submissionBrokerAccountId:
        existingSubmissionBrokerAccountId || brokerAccountId,
      submissionBrokerId:
        existingSubmissionBrokerId || brokerId
    };

    let brokerResponse;

    try {
      brokerResponse = await placeBrokerOrder(submittedOrder);
    } catch (error) {
      // Only an adapter that explicitly certifies a pre-submission failure
      // may return the order to automatic retry.
      const safeToRetry =
        error?.safeToRetry === true ||
        error?.beforeSubmission === true;

      const failureStatus = safeToRetry
        ? "ADAPTER_ERROR"
        : "SUBMISSION_UNCERTAIN";

      const failedExecution =
        await updateExecutionOrder(orderId, {
          executionMode: "REAL",
          brokerId,
          brokerAccountId,
          brokerName,
          status: ORDER_STATUS.BROKER_SELECTED,
          brokerStatus: failureStatus,
          brokerOrderId: null,
          message: safeToRetry
            ? error?.message ||
              "Broker adapter failed before submission. Retry is permitted with the same broker."
            : error?.message ||
              "Broker submission outcome is uncertain. Reconcile with the assigned broker before retrying.",
          adapterError: true,
          adapterErrorCode: error?.code || null,
          submissionAttemptId,
          submissionAttemptCount,
          lastSubmissionAttemptAt: now,
          submissionBrokerAccountId:
            existingSubmissionBrokerAccountId || brokerAccountId,
          submissionBrokerId:
            existingSubmissionBrokerId || brokerId,
          isPractice: false,
          updatedAt: new Date().toISOString()
        });

      if (failedExecution) {
        await safeAddExecutionAuditEvent({
          executionId: failedExecution.id || execution.id || null,
          orderId: order.id || orderId,
          executionMode: "REAL",
          symbol: order.symbol || "",
          eventType: safeToRetry
            ? "REAL_SUBMISSION_SAFE_FAILURE"
            : "REAL_SUBMISSION_UNCERTAIN",
          status: ORDER_STATUS.BROKER_SELECTED,
          brokerStatus: failureStatus,
          message:
            error?.message ||
            (
              safeToRetry
                ? "Broker adapter failed before submission."
                : "Broker submission outcome is uncertain."
            ),
          brokerId,
          brokerAccountId,
          brokerName,
          brokerOrderId: null,
          submissionAttemptId,
          submissionAttemptCount,
          payload: {
            adapterErrorCode: error?.code || null,
            safeToRetry
          }
        });
      }

      return failedExecution;
    }

    const responseBrokerOrderId = String(
      brokerResponse?.brokerOrderId || ""
    ).trim();

    const adapterConfirmedSubmission =
      brokerResponse?.ok === true &&
      !!responseBrokerOrderId;

    if (!adapterConfirmedSubmission) {
      // A returned response without both explicit success and a broker
      // order reference is not proof of successful submission.
      //
      // Example today:
      // MANUAL_CONFIRMATION_REQUIRED from pendingBrokerAdapter.
      const uncertainExecution =
        await updateExecutionOrder(orderId, {
        executionMode: "REAL",
        // PC-031A23:
        // The REAL broker identity was authorized and pinned before handoff.
        // Adapter metadata may be recorded for audit, but it must not redefine
        // the canonical broker assignment attached to this OMS order.
        brokerId,
        brokerAccountId,
        brokerName: brokerResponse?.brokerName || brokerName,
        adapterReportedBrokerId:
          brokerResponse?.brokerId || null,
        brokerOrderId: responseBrokerOrderId || null,
        brokerStatus: "SUBMISSION_UNCERTAIN",
        adapterReportedStatus:
          brokerResponse?.status || null,
        status: ORDER_STATUS.BROKER_SELECTED,
        message:
          brokerResponse?.message ||
          "Broker submission could not be verified. Reconcile broker state before retrying.",
        submittedAt:
          brokerResponse?.submittedAt || now,
        brokerReceivedAt: null,
        adapterResponse: brokerResponse || null,
        adapterError: brokerResponse?.ok === false,
        submissionAttemptId,
        submissionAttemptCount,
        lastSubmissionAttemptAt: now,
        submissionBrokerAccountId:
          existingSubmissionBrokerAccountId || brokerAccountId,
        submissionBrokerId:
          existingSubmissionBrokerId || brokerId,
        isPractice: false,
        updatedAt: new Date().toISOString()
      });

      if (uncertainExecution) {
        await safeAddExecutionAuditEvent({
          executionId:
            uncertainExecution.id ||
            execution.id ||
            null,
          orderId: order.id || orderId,
          executionMode: "REAL",
          symbol: order.symbol || "",
          eventType: "REAL_SUBMISSION_UNCERTAIN",
          status: ORDER_STATUS.BROKER_SELECTED,
          brokerStatus: "SUBMISSION_UNCERTAIN",
          message:
            brokerResponse?.message ||
            "Broker submission could not be verified.",
          brokerId,
          brokerAccountId,
          brokerName:
            brokerResponse?.brokerName || brokerName,
          brokerOrderId:
            responseBrokerOrderId || null,
          adapterReportedBrokerId:
            brokerResponse?.brokerId || null,
          submissionAttemptId,
          submissionAttemptCount,
          payload: {
            adapterReportedStatus:
              brokerResponse?.status || null,
            adapterOk:
              brokerResponse?.ok === true
          }
        });
      }

      return uncertainExecution;
    }

    const routedExecution =
      await updateExecutionOrder(orderId, {
      executionMode: "REAL",
      // PC-031A23:
      // Successful broker submission cannot change the broker/account
      // identity that GateCEP authorized immediately before handoff.
      brokerId,
      brokerAccountId,
      brokerName: brokerResponse?.brokerName || brokerName,
      adapterReportedBrokerId:
        brokerResponse?.brokerId || null,
      brokerOrderId: responseBrokerOrderId,
      brokerStatus:
        brokerResponse?.status || "SUBMITTED",
      status: ORDER_STATUS.ROUTED,
      message:
        brokerResponse?.message ||
        "Routed to broker adapter. Awaiting verified broker confirmation.",
      submittedAt:
        brokerResponse?.submittedAt || now,
      brokerReceivedAt: null,
      adapterResponse: brokerResponse || null,
      adapterError: false,
      submissionAttemptId,
      submissionAttemptCount,
      lastSubmissionAttemptAt: now,
      submissionBrokerAccountId:
        existingSubmissionBrokerAccountId || brokerAccountId,
      submissionBrokerId:
        existingSubmissionBrokerId || brokerId,
      isPractice: false,
      updatedAt: new Date().toISOString()
    });

    if (routedExecution) {
      await safeAddExecutionAuditEvent({
        executionId:
          routedExecution.id ||
          execution.id ||
          null,
        orderId: order.id || orderId,
        executionMode: "REAL",
        symbol: order.symbol || "",
        eventType: "REAL_ORDER_ROUTED",
        status: ORDER_STATUS.ROUTED,
        brokerStatus:
          brokerResponse?.status || "SUBMITTED",
        message:
          brokerResponse?.message ||
          "Routed to broker adapter. Awaiting verified broker confirmation.",
        brokerId,
        brokerAccountId,
        brokerName:
          brokerResponse?.brokerName || brokerName,
        brokerOrderId: responseBrokerOrderId,
        adapterReportedBrokerId:
          brokerResponse?.brokerId || null,
        submissionAttemptId,
        submissionAttemptCount
      });
    }

    return routedExecution;
  } finally {
    REAL_SUBMISSION_LOCKS.delete(orderId);
  }

}

export async function markBrokerReceived(orderId, brokerPayload = {}) {
  holdLegacyPracticeOmsWriter();
  const execution = await loadBasketExecution();
  const order = execution?.orders?.find((item) => item.id === orderId);
  const executionMode = canonicalExecutionMode(
    order?.executionMode || execution?.executionMode
  );

  if (executionMode === "REAL") {
    const error = new Error(
      "REAL_BROKER_RECEIPT_REQUIRES_VERIFIED_EVIDENCE_INGESTION"
    );
    error.code = "REAL_BROKER_RECEIPT_REQUIRES_VERIFIED_EVIDENCE_INGESTION";
    throw error;
  }

  return await updateExecutionOrder(orderId, {
    executionMode: "PRACTICE",
    brokerId: order?.brokerId || "GATECEP_PRACTICE",
    brokerName: order?.brokerName || "GateCEP Broker",
    brokerOrderId: brokerPayload.brokerOrderId || brokerPayload.id || null,
    brokerStatus: brokerPayload.status || ORDER_STATUS.BROKER_RECEIVED,
    status: ORDER_STATUS.BROKER_RECEIVED,
    message: brokerPayload.message || "GateCEP Broker received Practice order",
    brokerReceivedAt: brokerPayload.receivedAt || new Date().toISOString(),
    isPractice: true
  });
}

export async function markExecutionOrderPartial(orderId, trade = {}) {
  holdLegacyPracticeOmsWriter();
  const execution = await loadBasketExecution();
  const order = execution?.orders?.find((item) => item.id === orderId);
  const executionMode = canonicalExecutionMode(
    order?.executionMode || execution?.executionMode
  );

  if (executionMode === "REAL") {
    const error = new Error(
      "REAL_ORDER_REQUIRES_VERIFIED_BROKER_EXECUTION"
    );
    error.code =
      "REAL_ORDER_REQUIRES_VERIFIED_BROKER_EXECUTION";
    throw error;
  }

  const filledQuantity = Number(
    trade?.filledQuantity || 0
  );

  const totalQuantity = Number(
    order?.quantity || trade?.quantity || 0
  );

  const remainingQuantity = Math.max(
    Number(
      trade?.remainingQuantity ??
        (totalQuantity - filledQuantity)
    ),
    0
  );

  return await updateExecutionOrder(orderId, {
    executionMode: "PRACTICE",
    status: ORDER_STATUS.PARTIAL_FILL,
    filledQuantity,
    remainingQuantity,
    message:
      trade?.message ||
      `Partial fill: ${filledQuantity}/${totalQuantity}`,
    trade: {
      ...trade,
      executionMode: "PRACTICE",
      isPractice: true
    },
    isPractice: true,
    updatedAt: new Date().toISOString()
  });
}

export async function markExecutionOrderFilled(orderId, trade = {}) {
  holdLegacyPracticeOmsWriter();
  const execution = await loadBasketExecution();
  const order = execution?.orders?.find((item) => item.id === orderId);
  const executionMode = canonicalExecutionMode(
    order?.executionMode || execution?.executionMode
  );

  if (executionMode === "REAL") {
    const error = new Error("REAL_ORDER_REQUIRES_VERIFIED_BROKER_EXECUTION");
    error.code = "REAL_ORDER_REQUIRES_VERIFIED_BROKER_EXECUTION";
    throw error;
  }

  const practiceFillStatus =
    String(order?.status || "").toUpperCase();

  const practiceFillEligible = [
    ORDER_STATUS.ROUTED,
    ORDER_STATUS.BROKER_RECEIVED,
    ORDER_STATUS.PARTIAL_FILL
  ].includes(practiceFillStatus);

  if (!practiceFillEligible) {
    const error = new Error(
      "PRACTICE_ORDER_NOT_READY_FOR_FILL"
    );

    error.code =
      "PRACTICE_ORDER_NOT_READY_FOR_FILL";

    error.orderId =
      order?.id || orderId;

    error.status =
      practiceFillStatus || null;

    throw error;
  }

  /*
   * PC-031B4M7C2
   *
   * Canonical Practice accounting owns the economic
   * settlement boundary.
   *
   * The Practice Portfolio must be settled successfully
   * before OMS is allowed to transition this order to
   * FILLED.
   *
   * settlePracticeExecutionOrder() is durably idempotent:
   * if portfolio settlement already succeeded during an
   * interrupted attempt, retry returns alreadyApplied
   * without debiting/crediting holdings or cash twice.
   */
  const settlement =
    await settlePracticeExecutionOrder({
      order,
      trade
    });

  const practiceAccounting =
    settlement?.accounting || null;

  const filledAt =
    trade?.filledAt ||
    new Date().toISOString();

  return await updateExecutionOrder(orderId, {
    executionMode: "PRACTICE",
    status: ORDER_STATUS.FILLED,
    message:
      settlement?.alreadyApplied
        ? "Practice settlement recovered and OMS fill completed"
        : "Filled by GateCEP Broker in Practice",
    trade: {
      ...trade,
      executionMode: "PRACTICE",
      isPractice: true,
      source:
        trade?.source ||
        "GATECEP_BROKER_PRACTICE"
    },
    practiceAccounting: {
      ...(practiceAccounting || {}),
      applied: true
    },
    filledAt,
    isPractice: true
  });
}

export function getActiveExecutionOrders(execution = {}) {
  return (execution.orders || []).filter((order) => isActiveOrder(order.status));
}

export function normalizeExecution(execution = {}) {
  const orders = Array.isArray(execution.orders)
    ? execution.orders.map(normalizeOrder)
    : [];

  const activeOrders = orders.filter((order) => isActiveOrder(order.status));
  const completedOrders = orders.filter((order) => order.status === ORDER_STATUS.FILLED).length;
  const cancelledOrders = orders.filter((order) => order.status === ORDER_STATUS.CANCELLED).length;
  const rejectedOrders = orders.filter((order) => order.status === ORDER_STATUS.REJECTED).length;
  const failedOrders = rejectedOrders;
  const queuedOrders = orders.filter((order) => order.status === ORDER_STATUS.QUEUED).length;
  const routedOrders = orders.filter((order) =>
    [ORDER_STATUS.ROUTED, ORDER_STATUS.BROKER_RECEIVED, ORDER_STATUS.PARTIAL_FILL].includes(order.status)
  ).length;
  const reviewOrders = orders.filter((order) =>
    [ORDER_STATUS.REVIEW, ORDER_STATUS.PENDING, ORDER_STATUS.DRAFT].includes(order.status)
  ).length;

  let status = execution.status || ORDER_STATUS.REVIEW;

  if (orders.length > 0 && activeOrders.length === 0) {
    status = ORDER_STATUS.FILLED;
  } else if (routedOrders > 0) {
    status = ORDER_STATUS.ROUTED;
  } else if (queuedOrders > 0) {
    status = ORDER_STATUS.QUEUED;
  } else if (reviewOrders > 0) {
    status = ORDER_STATUS.REVIEW;
  }

  const executionMode = canonicalExecutionMode(
    execution.executionMode || orders[0]?.executionMode
  );

  return {
    ...execution,
    executionMode,
    brokerId:
      execution.brokerId ||
      (executionMode === "PRACTICE" ? "GATECEP_PRACTICE" : null),
    status,
    totalOrders: orders.length,
    activeOrders: activeOrders.length,
    completedOrders,
    cancelledOrders,
    failedOrders,
    queuedOrders,
    routedOrders,
    reviewOrders,
    totalAmount: activeOrders.reduce(
      (sum, order) => sum + Number(order.amount || order.gross || 0),
      0
    ),
    orders,
    updatedAt: execution.updatedAt || new Date().toISOString()
  };
}

export function normalizeOrder(order = {}) {
  const price = Number(order.price || order.limitPrice || 0);
  const amount = Number(order.amount || 0);

  const quantity =
    Number(order.quantity || 0) > 0
      ? Number(order.quantity)
      : price > 0 && amount > 0
      ? Math.floor(amount / price)
      : 0;

  const gross = quantity * price;

  const executionMode = canonicalExecutionMode(order.executionMode);

  return {
    ...order,
    executionMode,
    brokerId:
      order.brokerId ||
      (executionMode === "PRACTICE" ? "GATECEP_PRACTICE" : null),
    symbol: String(order.symbol || "").toUpperCase(),
    side: order.side || "BUY",
    price,
    quantity,
    gross,
    amount: amount || gross,
    status: String(order.status || ORDER_STATUS.REVIEW).toUpperCase(),
    message: order.message || "Pending review"
  };
}

export async function deleteExecutionOrder(orderId) {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.delete(orderId);
  const execution = await loadBasketExecution();

  if (!execution) return null;

  const order = (execution.orders || []).find(
    (item) => item.id === orderId
  );

  if (!order) {
    const error = new Error("EXECUTION_ORDER_NOT_FOUND");
    error.code = "EXECUTION_ORDER_NOT_FOUND";
    throw error;
  }

  /*
   * R92D5I-R36F2:
   * Only review-stage orders may be deleted.
   * QUEUED and later orders require canonical lifecycle handling.
   * This check is not an OMS concurrency lock.
   */
  const deletableStatuses = [
    ORDER_STATUS.DRAFT,
    ORDER_STATUS.REVIEW,
    ORDER_STATUS.PENDING
  ];

  if (!deletableStatuses.includes(order.status)) {
    const error = new Error(
      "EXECUTION_ORDER_DELETE_STATUS_FORBIDDEN"
    );
    error.code =
      "EXECUTION_ORDER_DELETE_STATUS_FORBIDDEN";
    error.orderId = order.id;
    error.status = order.status;
    throw error;
  }

  const orders = execution.orders.filter(
    (item) => item.id !== orderId
  );

  return await saveBasketExecution({
    ...execution,
    orders
  });
}

export async function queueSingleOrder(orderId, approvedExecution) {
  if (persistentPracticeOmsEnabled()) return serverPracticeOms.prepare(orderId, approvedExecution);
  holdLegacyPracticeOmsWriter();
  const execution = await loadBasketExecution();

  if (!execution) return null;

  const order = (execution.orders || []).find(
    (item) => item.id === orderId
  );

  if (!order) {
    const error = new Error("EXECUTION_ORDER_NOT_FOUND");
    error.code = "EXECUTION_ORDER_NOT_FOUND";
    throw error;
  }

  await assertRealOrderBrokerAssignment(order, execution);

  const queuedExecution =
    await updateExecutionOrder(orderId, {
      status: ORDER_STATUS.QUEUED,
      message: "Queued for broker routing",
      queuedAt: new Date().toISOString()
    });

  if (
    queuedExecution &&
    canonicalExecutionMode(
      order?.executionMode ||
      execution?.executionMode
    ) === "REAL" &&
    order?.status !== ORDER_STATUS.QUEUED
  ) {
    await safeAddExecutionAuditEvent({
      executionId:
        queuedExecution.id ||
        execution.id ||
        null,
      orderId: order.id || orderId,
      executionMode: "REAL",
      symbol: order.symbol || "",
      eventType: "REAL_ORDER_QUEUED",
      status: ORDER_STATUS.QUEUED,
      message: "Queued for broker routing",
      brokerId: order.brokerId || null,
      brokerAccountId:
        order.brokerAccountId || null,
      brokerName: order.brokerName || null,
      brokerOrderId:
        order.brokerOrderId || null
    });
  }

  return queuedExecution;
}