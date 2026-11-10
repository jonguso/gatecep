import {
  serializePracticeMutation
} from "../src/features/investor/practiceSharedMutationQueue.js";

export const PRACTICE_EVENT_KEY =
  "practicePortfolioEventLedger";

export function canonicalPracticeEventOwner(value) {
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

export function createCoordinatedPracticeEventAdapter({
  owner,
  storage,
  admission
} = {}) {
  const fixedOwner = canonicalPracticeEventOwner(owner);

  if (
    !storage ||
    typeof storage.getItem !== "function" ||
    typeof storage.setItem !== "function" ||
    !admission ||
    typeof admission.admit !== "function"
  ) {
    throw new Error("PRACTICE_ADAPTER_DEPENDENCIES_REQUIRED");
  }

  const key =
    `gatecep:${fixedOwner}:${PRACTICE_EVENT_KEY}`;

  function admitted(work) {
    return admission.admit(fixedOwner, () =>
      serializePracticeMutation(fixedOwner, work)
    );
  }

  async function readEvents() {
    const raw = await storage.getItem(key);

    if (!raw) return [];

    const events = JSON.parse(raw);

    if (!Array.isArray(events)) {
      throw new Error("PRACTICE_EVENTS_INVALID");
    }

    return events;
  }

  function load() {
    return admitted(readEvents);
  }

  function record(event) {
    if (
      !event ||
      typeof event !== "object" ||
      typeof event.eventType !== "string" ||
      !event.eventType.trim() ||
      typeof event.reference !== "string" ||
      !event.reference.trim()
    ) {
      return Promise.reject(
        new Error("PRACTICE_EVENT_INVALID")
      );
    }

    return admitted(async () => {
      const events = await readEvents();

      const existing = events.find(
        item =>
          item.eventType === event.eventType &&
          item.reference === event.reference &&
          item.symbol === event.symbol
      );

      if (existing) return existing;

      const nextEvent = {
        ...event,
        isPractice: true,
        mode: "PRACTICE",
        ownerId: fixedOwner
      };

      await storage.setItem(
        key,
        JSON.stringify([nextEvent, ...events])
      );

      return nextEvent;
    });
  }

  return Object.freeze({
    owner: fixedOwner,
    key,
    load,
    record
  });
}
