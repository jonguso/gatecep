import * as gatecepDemoAdapter from "./gatecepDemo.adapter.js";

const ADAPTERS = {
  "GATECEP-DEMO": gatecepDemoAdapter,
  SIM: gatecepDemoAdapter,
  DEMO: gatecepDemoAdapter
};

export function getBrokerAdapter(brokerId = "GATECEP-DEMO") {
  const key = String(brokerId ?? "")
    .trim()
    .toUpperCase();

  const adapter = ADAPTERS[key];

  if (!adapter) {
    const error = new Error(
      "Broker API execution is not available for this broker. " +
      "Use the investor document-upload workflow."
    );

    error.code = "BROKER_API_NOT_AVAILABLE";
    error.status = 409;

    throw error;
  }

  return adapter;
}