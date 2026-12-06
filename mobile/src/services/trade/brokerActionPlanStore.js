import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  getStoredAccessToken,
  getStoredUser
} from "../../features/auth/storage/authStorage";
import {
  readRealGrant
} from "../../features/auth/realGrantSession.uat01j3";
import {
  readProductMode
} from "../../features/auth/realProductModeSession.uat01k1";
import { normalizeOrder } from "./basketExecutionStore";

const BROKER_ACTION_PLAN_KEY = "brokerActionPlanExecution";

function denyRealAdvisoryAccess() {
  const error = new Error("REAL_STEP_UP_REQUIRED");
  error.code = "REAL_STEP_UP_REQUIRED";
  throw error;
}

export async function requireRealAdvisoryContext(expected = null) {
  const token = await getStoredAccessToken();

  if (!token || readProductMode(token) !== "REAL") {
    denyRealAdvisoryAccess();
  }

  const grant = readRealGrant(token);

  if (!grant) {
    denyRealAdvisoryAccess();
  }

  const user = await getStoredUser();
  const ownerId = String(user?.id || "").trim().toLowerCase();

  if (
    !ownerId ||
    ["guest", "demo"].includes(ownerId) ||
    !/^[a-z0-9_-]+$/.test(ownerId) ||
    String(user?.role || "").toUpperCase() !== "USER"
  ) {
    denyRealAdvisoryAccess();
  }

  const currentToken = await getStoredAccessToken();

  if (
    currentToken !== token ||
    readProductMode(token) !== "REAL" ||
    readRealGrant(token) !== grant
  ) {
    denyRealAdvisoryAccess();
  }

  if (
    expected &&
    (
      expected.token !== token ||
      expected.grant !== grant ||
      expected.ownerId !== ownerId
    )
  ) {
    denyRealAdvisoryAccess();
  }

  return {
    token,
    grant,
    ownerId,
    key: "gatecep:" + ownerId + ":" + BROKER_ACTION_PLAN_KEY
  };
}

async function readAdvisoryRecord(context) {
  await requireRealAdvisoryContext(context);

  const raw = await AsyncStorage.getItem(context.key);

  await requireRealAdvisoryContext(context);

  return raw;
}

async function writeAdvisoryRecord(context, value) {
  await requireRealAdvisoryContext(context);

  await AsyncStorage.setItem(context.key, value);

  await requireRealAdvisoryContext(context);
}

export async function loadBrokerActionPlan(expected = null) {
  const context = await requireRealAdvisoryContext(expected);
  const raw = await readAdvisoryRecord(context);
  if (!raw) return null;
  try {
    const plan = JSON.parse(raw);
    return Array.isArray(plan?.orders) ? plan : null;
  } catch {
    return null;
  }
}

export async function saveBrokerActionPlan(
  plan = {},
  expected = null
) {
  const context = await requireRealAdvisoryContext(expected);
  const now = new Date().toISOString();
  const orders = Array.isArray(plan?.orders)
    ? plan.orders.map((order, index) => normalizeOrder({
        ...order,
        id: order.id || `BAP-${Date.now()}-${index}`,
        status: "REVIEW",
        message: order.message || "Prepared for manual broker review; not executed",
        advisoryOnly: true,
        brokerExecutionConfirmed: false,
        realPortfolioMutationAllowed: false,
        practicePortfolioMutationAllowed: false,
        createdAt: order.createdAt || now,
        updatedAt: now
      }))
    : [];

  const saved = {
    ...plan,
    id: plan.id || `BROKER-PLAN-${Date.now()}`,
    executionMode: "BROKER_HANDOFF_ONLY",
    source: "COACH_G_ADVISORY",
    status: "REVIEW",
    advisoryOnly: true,
    brokerExecutionConfirmed: false,
    realPortfolioMutationAllowed: false,
    practicePortfolioMutationAllowed: false,
    createdAt: plan.createdAt || now,
    updatedAt: now,
    orders
  };

  await writeAdvisoryRecord(context, JSON.stringify(saved));
  return saved;
}

export async function addBrokerActionPlanOrder(
  input = {},
  expected = null
) {
  const context = await requireRealAdvisoryContext(expected);
  const existing = await loadBrokerActionPlan(context);

  if (existing && (
    existing.executionMode !== "BROKER_HANDOFF_ONLY" ||
    existing.advisoryOnly !== true ||
    existing.brokerExecutionConfirmed === true ||
    existing.realPortfolioMutationAllowed === true ||
    existing.practicePortfolioMutationAllowed === true
  )) {
    const error = new Error("ADVISORY_PLAN_REVIEW_REQUIRED");
    error.code = "ADVISORY_PLAN_REVIEW_REQUIRED";
    throw error;
  }

  if (
    existing &&
    (
      existing.advisoryOrigin !== "TRADE" ||
      existing.goalContext ||
      existing.scenarioFunding
    )
  ) {
    const error = new Error(
      "An existing advisory plan must be reviewed before starting an independent Trade recommendation."
    );

    error.code = "EXISTING_ADVISORY_PLAN";

    throw error;
  }

  const now = new Date().toISOString();
  const order = normalizeOrder({
    ...input,
    id: input.id || `BAP-${Date.now()}`,
    status: "REVIEW",
    message: "Prepared for manual broker review; not executed",
    advisoryOnly: true,
    brokerExecutionConfirmed: false,
    realPortfolioMutationAllowed: false,
    practicePortfolioMutationAllowed: false,
    createdAt: input.createdAt || now,
    updatedAt: now
  });
  const prior = existing?.orders || [];
  const orders = [...prior.filter((item) => !(item.symbol === order.symbol && item.side === order.side)), order];
  const plan = {
    id: existing?.id || `BROKER-PLAN-${Date.now()}`,
    advisoryOrigin: "TRADE",
    executionMode: "BROKER_HANDOFF_ONLY",
    source: "COACH_G_ADVISORY",
    status: "REVIEW",
    advisoryOnly: true,
    brokerExecutionConfirmed: false,
    realPortfolioMutationAllowed: false,
    practicePortfolioMutationAllowed: false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    orders
  };
  await writeAdvisoryRecord(context, JSON.stringify(plan));
  return plan;
}

export async function clearBrokerActionPlan(expected = null) {
  const context = await requireRealAdvisoryContext(expected);
  await writeAdvisoryRecord(context, "");
}

export function buildBrokerActionPlanText(plan = {}) {
  const rows = [
    "COACH G — BROKER ACTION PLAN",
    `Reference: ${plan.id || "Draft"}`,
    `Prepared: ${plan.updatedAt || new Date().toISOString()}`,
    "",
    "ADVISORY HANDOFF ONLY — NOT AN EXECUTION CONFIRMATION"
  ];
  (plan.orders || []).forEach((order, index) => {
    rows.push("");
    rows.push(`${index + 1}. ${order.side} ${order.symbol} — Qty ${order.quantity} @ limit KES ${Number(order.price || 0).toFixed(2)}`);
    rows.push(
      order.feeEvidenceAvailable === true &&
      order.estimatedCharges !== null &&
      order.estimatedCharges !== undefined
        ? `Verified estimated charges: KES ${Number(order.estimatedCharges).toFixed(2)}`
        : "Verified estimated charges: Unavailable"
    );
    if (order.guardPrice) rows.push(`${order.side === "SELL" ? "Minimum net break-even limit" : "Maximum no-average-increase limit"}: KES ${Number(order.guardPrice).toFixed(2)}`);
    if (order.side === "SELL" && order.costBasisMethod) rows.push(`Cost-basis method: ${order.costBasisMethod}`);
    if (order.side === "SELL" && order.soldCostPerShare) rows.push(`Expected cost of shares removed: KES ${Number(order.soldCostPerShare).toFixed(2)} per share`);
    if (order.side === "SELL" && order.projectedRemainingAverage !== null && order.projectedRemainingAverage !== undefined) rows.push(`Projected remaining WAP: KES ${Number(order.projectedRemainingAverage).toFixed(2)}`);
    (order.removedLots || []).forEach((lot) => rows.push(`FIFO lot: ${lot.date || "Date unavailable"}, ${lot.quantity} shares, purchase price KES ${Number(lot.originalUnitPrice || 0).toFixed(2)}`));
    if (order.reason) rows.push(`Coach G context: ${order.reason}`);
  });
  rows.push("");
  rows.push("This plan does not place, route, fill or record a trade. The REAL portfolio changes only after broker execution is confirmed and imported.");
  return rows.join("\n");
}
