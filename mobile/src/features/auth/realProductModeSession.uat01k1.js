// UAT-01K1 — Explicit session-scoped product selection.
// Selection never authorizes REAL data access.

let current = {
  mode: "PRACTICE",
  accessToken: null
};

// A focused consumer can react to an explicit Practice selection even
// when navigation stays on the same route. This grants no authorization.
const practiceSelectionListeners = new Set();
const productListeners = new Set();
let revision = 0;
export const getProductModeRevision = () => revision;
export function subscribeProductModeChange(listener) {
  productListeners.add(listener);
  return () => productListeners.delete(listener);
}
function changed() {
  revision++;
  for (const listener of [...productListeners]) { try { listener(); } catch {} }
}
export function peekProductMode(accessToken) {
  return current.mode === "REAL" && current.accessToken === accessToken ? "REAL" : "PRACTICE";
}

export function subscribePracticeSelection(listener) {
  if (typeof listener !== "function") {
    throw new TypeError("PRACTICE_SELECTION_LISTENER_REQUIRED");
  }
  practiceSelectionListeners.add(listener);
  return () => {
    practiceSelectionListeners.delete(listener);
  };
}

export function clearProductMode() {
  current = {
    mode: "PRACTICE",
    accessToken: null
  };
  changed();
}

export function selectProductMode(mode, accessToken = null) {
  if (mode !== "PRACTICE" && mode !== "REAL") {
    throw new Error("PRODUCT_MODE_INVALID");
  }

  if (mode === "REAL") {
    if (typeof accessToken !== "string" || !accessToken) {
      throw new Error("PRODUCT_MODE_SESSION_REQUIRED");
    }

    current = {
      mode: "REAL",
      accessToken
    };

    changed();
    return "REAL";
  }

  clearProductMode();
  // Only an explicit selection emits this event. A missing/expired
  // REAL grant or a token mismatch does not automatically choose Practice.
  for (const listener of [...practiceSelectionListeners]) {
    try {
      listener();
    } catch {
      console.warn("Practice selection observer failed.");
    }
  }
  return "PRACTICE";
}

export function readProductMode(accessToken = null) {
  if (current.mode !== "REAL") {
    return "PRACTICE";
  }

  if (
    typeof accessToken !== "string" ||
    current.accessToken !== accessToken
  ) {
    clearProductMode();
    return "PRACTICE";
  }

  return "REAL";
}
