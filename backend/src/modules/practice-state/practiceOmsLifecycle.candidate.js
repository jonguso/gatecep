// Exact existing lifecycle/normalization semantics; no storage dependencies.
export const ORDER_STATUS = {
  DRAFT: "DRAFT",
  REVIEW: "REVIEW",
  PENDING: "PENDING",
  QUEUED: "QUEUED",
  ROUTED: "ROUTED",
  BROKER_SELECTED: "BROKER_SELECTED",
  BROKER_RECEIVED: "BROKER_RECEIVED",
  PARTIAL_FILL: "PARTIAL_FILL",
  FILLED: "FILLED",
  CANCELLED: "CANCELLED",
  REJECTED: "REJECTED",
  EXPIRED: "EXPIRED"
};

export const ACTIVE_ORDER_STATUSES = [
  ORDER_STATUS.DRAFT,
  ORDER_STATUS.REVIEW,
  ORDER_STATUS.PENDING,
  ORDER_STATUS.QUEUED,
  ORDER_STATUS.ROUTED,
  ORDER_STATUS.BROKER_SELECTED,
  ORDER_STATUS.BROKER_RECEIVED,
  ORDER_STATUS.PARTIAL_FILL
];

export const CLOSED_ORDER_STATUSES = [
  ORDER_STATUS.FILLED,
  ORDER_STATUS.CANCELLED,
  ORDER_STATUS.REJECTED,
  ORDER_STATUS.EXPIRED
];

export function isActiveOrder(status) {
  return ACTIVE_ORDER_STATUSES.includes(String(status || "").toUpperCase());
}

export function isClosedOrder(status) {
  return CLOSED_ORDER_STATUSES.includes(String(status || "").toUpperCase());
}
function canonicalExecutionMode(value) { return String(value || "UNKNOWN").trim().toUpperCase(); }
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

