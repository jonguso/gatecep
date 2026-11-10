export const PRACTICE_EVENT_KEY =
  "practicePortfolioEventLedger";

export function canonicalOwner(value) {
  if (typeof value !== "string") {
    throw new Error("PRACTICE_OWNER_REQUIRED");
  }

  const owner = value.trim().toLowerCase();

  if (
    !owner ||
    owner === "guest" ||
    owner === "demo" ||
    !/^[a-z0-9_-]+$/.test(owner)
  ) {
    throw new Error("PRACTICE_OWNER_REQUIRED");
  }

  return owner;
}

export function createPracticeEventAdapter({
  owner,
  storage,
  assertAdmitted
} = {}) {
  const boundOwner = canonicalOwner(owner);

  if (
    !storage ||
    typeof storage.getItem !== "function" ||
    typeof storage.setItem !== "function" ||
    typeof assertAdmitted !== "function"
  ) {
    throw new Error("PRACTICE_ADAPTER_REQUIRED");
  }

  const key =
    `gatecep:${boundOwner}:${PRACTICE_EVENT_KEY}`;

  function check() {
    const admittedOwner =
      canonicalOwner(assertAdmitted());

    if (admittedOwner !== boundOwner) {
      throw new Error("PRACTICE_OWNER_CHANGED");
    }
  }

  async function load() {
    check();

    const raw = await storage.getItem(key);

    check();

    if (!raw) return [];

    const events = JSON.parse(raw);

    if (!Array.isArray(events)) {
      throw new Error("PRACTICE_EVENTS_INVALID");
    }

    return events;
  }

  async function record(event) {
    check();

    if (
      !event ||
      typeof event !== "object" ||
      !event.eventType ||
      !event.reference
    ) {
      throw new Error("PRACTICE_EVENT_INVALID");
    }

    const events = await load();

    const duplicate = events.find(
      item =>
        item.eventType === event.eventType &&
        item.reference === event.reference &&
        item.symbol === event.symbol
    );

    if (duplicate) {
      return duplicate;
    }

    const record = {
      ...event,
      isPractice: true,
      mode: "PRACTICE",
      ownerId: boundOwner
    };

    check();

    await storage.setItem(
      key,
      JSON.stringify([record, ...events])
    );

    check();

    return record;
  }

  return Object.freeze({
    owner: boundOwner,
    key,
    load,
    record
  });
}
