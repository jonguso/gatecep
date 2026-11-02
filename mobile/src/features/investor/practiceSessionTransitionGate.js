/*
 * GateCEP practice session transition gate.
 *
 * Standalone, in-process coordination only.
 * No application storage or AuthContext integration.
 */

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function canonicalOwner(value) {
  if (typeof value !== "string") {
    fail("PRACTICE_OWNER_REQUIRED");
  }

  const owner = value.trim().toLowerCase();

  if (
    !owner ||
    owner === "guest" ||
    owner === "demo" ||
    !/^[a-z0-9_-]+$/.test(owner)
  ) {
    fail("PRACTICE_OWNER_REQUIRED");
  }

  return owner;
}

export function createPracticeSessionTransitionGate(
  initialOwner = null
) {
  let activeOwner =
    initialOwner === null
      ? null
      : canonicalOwner(initialOwner);

  let state = "READY";
  const pending = new Set();

  async function admitMutation(ownerValue, work) {
    const owner = canonicalOwner(ownerValue);

    if (typeof work !== "function") {
      fail("PRACTICE_WORK_REQUIRED");
    }

    if (state !== "READY") {
      fail("SESSION_NOT_READY");
    }

    if (
      activeOwner === null ||
      owner !== activeOwner
    ) {
      fail("PRACTICE_OWNER_CHANGED");
    }

    const task = Promise.resolve().then(work);
    pending.add(task);

    try {
      return await task;
    } finally {
      pending.delete(task);
    }
  }

  async function transition(
    nextOwnerValue,
    applyAuthChange
  ) {
    if (state !== "READY") {
      fail("SESSION_NOT_READY");
    }

    if (typeof applyAuthChange !== "function") {
      fail("AUTH_TRANSITION_CALLBACK_REQUIRED");
    }

    const nextOwner =
      nextOwnerValue === null
        ? null
        : canonicalOwner(nextOwnerValue);

    state = "TRANSITIONING";

    try {
      await Promise.allSettled([...pending]);

      await applyAuthChange();

      activeOwner = nextOwner;
      state = "READY";

      return activeOwner;
    } catch (error) {
      activeOwner = null;
      state = "RECOVERY_REQUIRED";
      throw error;
    }
  }

  async function recover(verifySession) {
    if (state !== "RECOVERY_REQUIRED") {
      fail("RECOVERY_NOT_REQUIRED");
    }

    if (typeof verifySession !== "function") {
      fail("VERIFIER_REQUIRED");
    }

    state = "RECOVERING";

    try {
      const verifiedOwner =
        await verifySession();

      const nextOwner =
        verifiedOwner === null
          ? null
          : canonicalOwner(verifiedOwner);

      activeOwner = nextOwner;
      state = "READY";

      return activeOwner;
    } catch (error) {
      activeOwner = null;
      state = "RECOVERY_REQUIRED";
      throw error;
    }
  }


  async function transitionVerified(
    applyAuthChange,
    verifySession
  ) {
    if (state !== "READY") {
      fail("SESSION_NOT_READY");
    }

    if (
      typeof applyAuthChange !== "function" ||
      typeof verifySession !== "function"
    ) {
      fail("VERIFIED_TRANSITION_CALLBACK_REQUIRED");
    }

    state = "TRANSITIONING";

    try {
      await Promise.allSettled([...pending]);

      await applyAuthChange();

      const verifiedSession =
        await verifySession();

      let nextOwner = null;

      if (verifiedSession !== null) {
        if (
          !verifiedSession ||
          verifiedSession.verified !== true
        ) {
          fail("VERIFIED_AUTH_SESSION_REQUIRED");
        }

        nextOwner =
          canonicalOwner(verifiedSession.userId);
      }

      activeOwner = nextOwner;
      state = "READY";

      return activeOwner;
    } catch (error) {
      activeOwner = null;
      state = "RECOVERY_REQUIRED";
      throw error;
    }
  }

  return Object.freeze({
    admitMutation,
    transition,
    transitionVerified,
    recover,
    getActiveOwner: () => activeOwner,
    getState: () => state,
    isTransitioning: () => state === "TRANSITIONING",
    getPendingCount: () => pending.size
  });
}
