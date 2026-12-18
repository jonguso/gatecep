const SIMULATED_BROKER_IDS = new Set([
  "GDB",
  "GBD",
  "GATECEPDEMO",
  "GATECEPDEMOBROKER",
  "GATECEPPRACTICE",
  "GATECEPPRACTICEBROKER",
  "GATECEPBROKER",
  "PRACTICE",
  "PRACTICEBROKER",
  "DEMO",
  "DEMOBROKER",
  "SIM",
  "SIMULATION",
  "SIMULATIONBROKER"
]);

export function isRealBrokerEligible(value) {
  const normalized = String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");

  return Boolean(normalized) &&
    !normalized.includes("|") &&
    !SIMULATED_BROKER_IDS.has(normalized);
}

export function assertRealBrokerEligible(value) {
  if (!isRealBrokerEligible(value)) {
    const error = new Error(
      "Simulated broker accounts cannot participate in REAL broker operations."
    );

    error.code = "PRACTICE_BROKER_NOT_ALLOWED";
    error.status = 400;

    throw error;
  }

  return value;
}
