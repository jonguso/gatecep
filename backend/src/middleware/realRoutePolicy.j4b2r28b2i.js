/*
 * GateCEP J4-B2R28B-2I
 *
 * Isolated REAL route classification and HOLD boundary.
 *
 * NOT mounted.
 * NOT an activation mechanism.
 * NOT a replacement for trusted REAL grant verification.
 *
 * Unresolved classifications are provisional.
 */

const REAL_PREFIXES = Object.freeze([
  "/real-investor-dna",
  "/real-goals",
  "/user-portfolio",
  "/user-cash",
  "/user-brokers",
  "/transactions",
  "/portfolio-performance",
  "/portfolio-health",
  "/dividends",
  "/timeline",
  "/live-portfolio"
]);

const REAL_EXACT = new Set([
  "/coach/dashboard",
  "/coach/ask",
  "/events/portfolio"
]);

const UNRESOLVED_PREFIXES = Object.freeze([
  "/investor-profile",
  "/intelligence",
  "/notifications",
  "/events",
  "/market-intelligence",
  "/coach-g/broker-link",
  "/broker-reports"
]);

export function normalizeRealRequestPath(value) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.includes("?") ||
    value.includes("#") ||
    value.includes("%") ||
    value.includes("//")
  ) {
    throw new Error("REAL_REQUEST_PATH_INVALID");
  }

  const segments = value.split("/");

  if (
    segments.some(segment =>
      segment === "." || segment === ".."
    )
  ) {
    throw new Error("REAL_REQUEST_PATH_INVALID");
  }

  return (
    value.replace(/\/$/, "").toLowerCase() || "/"
  );
}

function matchesPrefix(path, prefix) {
  return (
    path === prefix ||
    path.startsWith(prefix + "/")
  );
}

export function classifyRealRequestPath(value) {
  const path = normalizeRealRequestPath(value);

  if (REAL_EXACT.has(path)) {
    return "REAL";
  }

  if (
    REAL_PREFIXES.some(prefix =>
      matchesPrefix(path, prefix)
    )
  ) {
    return "REAL";
  }

  if (
    UNRESOLVED_PREFIXES.some(prefix =>
      matchesPrefix(path, prefix)
    )
  ) {
    return "UNRESOLVED";
  }

  return "OTHER";
}

/*
 * HOLD-only middleware.
 *
 * This module deliberately provides no enabled mode.
 * Future activation requires separate trusted composition
 * and an explicit release decision.
 */
export function createRealHoldBoundary() {
  return function realHoldBoundary(req, res, next) {
    let classification;

    try {
      classification = classifyRealRequestPath(req.path);
    } catch {
      return res.status(400).json({
        ok: false,
        code: "INVALID_REQUEST_PATH"
      });
    }

    if (classification === "OTHER") {
      return next();
    }

    return res.status(503).json({
      ok: false,
      code: "REAL_ACCESS_NOT_YET_ENABLED"
    });
  };
}
