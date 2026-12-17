/*
 * RELEASE-07I-FIFO-04A-R1
 *
 * Universal broker historical execution quantity policy.
 *
 * B: immutable Exchange Order No.
 * H: order quantity ceiling.
 * J: retained traded quantity evidence.
 * K: total traded quantity and execution eligibility.
 *
 * Effective quantity = MIN(H, K).
 * Preserve original broker evidence.
 */

function clean(value) {
  return String(value ?? "").trim();
}

function quantityNumber(value) {
  const text = clean(value);

  const pattern =
    /^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:[.][0-9]+)?$/;

  if (!pattern.test(text)) {
    return null;
  }

  const parsed = Number(text.replaceAll(",", ""));

  return Number.isSafeInteger(parsed) && parsed >= 0
    ? parsed
    : null;
}

export function deriveBrokerExecutionQuantity({
  exchangeOrderNo,
  orderQuantity,
  tradedQuantity,
  totalTradedQuantity
} = {}) {
  const reference = clean(exchangeOrderNo);
  const h = quantityNumber(orderQuantity);
  const j = quantityNumber(tradedQuantity);
  const k = quantityNumber(totalTradedQuantity);

  const evidence = {
    exchangeOrderNo: reference,
    orderQuantity: h,
    tradedQuantity: j,
    reportedTotalTradedQuantity: k
  };

  if (!reference || k === 0) {
    return {
      ...evidence,
      state: "IGNORED",
      quantity: null,
      reason: !reference
        ? "NO_EXCHANGE_ORDER"
        : "NO_EXECUTED_QUANTITY"
    };
  }

  if (k === null || h === null || h <= 0) {
    return {
      ...evidence,
      state: "NEEDS_REVIEW",
      quantity: null,
      reason: "INVALID_BROKER_QUANTITY_EVIDENCE"
    };
  }

  const quantity = Math.min(h, k);

  return {
    ...evidence,
    state: "READY",
    quantity,
    quantityAdjusted: quantity !== k,
    quantityPolicy: "BROKER_MIN_ORDER_TOTAL_TRADED_V1"
  };
}
