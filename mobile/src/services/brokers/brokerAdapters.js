import * as simulationBrokerAdapter from "./simulationBrokerAdapter";
import * as aibAdapter from "./aibAdapter";
import * as abcAdapter from "./abcAdapter";
import * as ncbaAdapter from "./ncbaAdapter";
import * as faidaAdapter from "./faidaAdapter";
import * as genghisAdapter from "./genghisAdapter";
import { findBrokerById } from "./brokerRegistry";

const ADAPTERS = {
  simulation: simulationBrokerAdapter,
  aib: aibAdapter,
  abc: abcAdapter,
  ncba: ncbaAdapter,
  faida: faidaAdapter,
  genghis: genghisAdapter
};

export function getBrokerAdapter(brokerId) {
  const requestedId = String(brokerId ?? "").trim();

  if (!requestedId) {
    throw new Error(
      "Broker ID is required. Practice must be explicitly selected."
    );
  }

  const normalizedId = requestedId.toUpperCase();

  const practiceAliases = new Set([
    "GDB",
    "GATECEP_PRACTICE",
    "GATECEP-DEMO",
    "GATECEP DEMO",
    "GATECEP PRACTICE",
    "GATECEP BROKER",
    "SIMULATION BROKER",
    "SIM"
  ]);

  const broker = findBrokerById(requestedId);

  if (!broker) {
    throw new Error("Unsupported broker ID: " + requestedId);
  }

  if (
    broker.adapter === "simulation" &&
    !practiceAliases.has(normalizedId)
  ) {
    throw new Error(
      "Unknown broker cannot be routed to GateCEP Practice: " +
      requestedId
    );
  }

  const adapter = ADAPTERS[broker.adapter];

  if (!adapter) {
    throw new Error(
      "No adapter registered for broker: " + requestedId
    );
  }

  return adapter;
}

export async function placeBrokerOrder(order = {}) {
  const adapter = getBrokerAdapter(order.brokerId);
  return await adapter.placeOrder(order);
}

export async function cancelBrokerOrder(order = {}) {
  const adapter = getBrokerAdapter(order.brokerId);
  return await adapter.cancelOrder(order);
}

export async function getBrokerOrderStatus(order = {}) {
  const adapter = getBrokerAdapter(order.brokerId);
  return await adapter.getOrderStatus(order);
}

export async function getBrokerPortfolio(brokerId) {
  const adapter = getBrokerAdapter(brokerId);
  return await adapter.getPortfolio();
}

export async function getBrokerCashBalance(brokerId) {
  const adapter = getBrokerAdapter(brokerId);
  return await adapter.getCashBalance();
}