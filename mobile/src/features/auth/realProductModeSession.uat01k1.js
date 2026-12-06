// UAT-01K1 — Explicit session-scoped product selection.
// Selection never authorizes REAL data access.

let current = {
  mode: "PRACTICE",
  accessToken: null
};

export function clearProductMode() {
  current = {
    mode: "PRACTICE",
    accessToken: null
  };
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

    return "REAL";
  }

  clearProductMode();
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
