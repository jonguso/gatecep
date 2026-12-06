import {
  normalizeRealRequestPath
} from "./realRoutePolicy.j4b2r28b2i.js";

const REAL_READ_PREFIXES = Object.freeze([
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

export function createAdditionalRealReadHold() {
  return function additionalRealReadHold(req, res, next) {
    const method = String(req.method || "").toUpperCase();

    if (method !== "GET" && method !== "HEAD") {
      return next();
    }

    let path;

    try {
      path = normalizeRealRequestPath(req.path);
    } catch {
      return res.status(400).json({
        ok: false,
        code: "INVALID_REQUEST_PATH"
      });
    }

    const protectedRead = REAL_READ_PREFIXES.some(
      prefix =>
        path === prefix ||
        path.startsWith(prefix + "/")
    );

    if (!protectedRead) {
      return next();
    }

    return res.status(503).json({
      ok: false,
      code: "REAL_ACCESS_NOT_YET_ENABLED"
    });
  };
}
