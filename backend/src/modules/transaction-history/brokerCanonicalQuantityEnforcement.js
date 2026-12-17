import {
  deriveBrokerExecutionQuantity
} from "./brokerExecutionQuantityPolicy.js";

/*
 * Apply to all server-resolved REAL broker accounts.
 * Preserve original raw evidence and reviewed prices.
 */
export function enforceBrokerCanonicalQuantity(
  input,
  brokerLink
) {
  const accountKey = String(
    brokerLink?.brokerAccountKey ?? ""
  ).trim().toUpperCase();

  if (!accountKey) {
    throw new Error(
      "BROKER_CANONICAL_ACCOUNT_REQUIRED"
    );
  }

  const raw = input.rawEvidence;

  const candidates = [
    raw?.rawRow,
    raw?.rawEvidence?.rawRow,
    raw?.rawEvidence,
    raw
  ];

  const evidence = candidates.find(row =>
    row &&
    typeof row === "object" &&
    Object.hasOwn(row, "Exchange Order No") &&
    Object.hasOwn(row, "Order Quantity") &&
    Object.hasOwn(row, "Total Traded Quantity")
  );

  if (!evidence) {
    throw new Error(
      "BROKER_CANONICAL_QUANTITY_EVIDENCE_REQUIRED"
    );
  }

  const policy = deriveBrokerExecutionQuantity({
    exchangeOrderNo:
      evidence["Exchange Order No"],
    orderQuantity:
      evidence["Order Quantity"],
    tradedQuantity:
      evidence["Traded Quantity"],
    totalTradedQuantity:
      evidence["Total Traded Quantity"]
  });

  if (policy.state !== "READY") {
    throw new Error(
      "BROKER_CANONICAL_QUANTITY_EVIDENCE_INVALID"
    );
  }

  const reference = value =>
    String(value ?? "").trim().toUpperCase();

  if (
    reference(policy.exchangeOrderNo) !==
    reference(input.exchangeOrderNo)
  ) {
    throw new Error(
      "BROKER_CANONICAL_EXECUTION_IDENTITY_MISMATCH"
    );
  }

  const suppliedQuantity = Number(
    String(input.totalTradedQuantity ?? "")
      .replaceAll(",", "")
  );

  if (suppliedQuantity !== policy.quantity) {
    throw new Error(
      "BROKER_CANONICAL_EXECUTION_QUANTITY_MISMATCH"
    );
  }

  return policy.quantity;
}
