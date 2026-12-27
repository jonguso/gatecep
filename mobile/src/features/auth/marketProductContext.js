// A selected product is not an authorization. A lapsed REAL grant stays locked.
import { peekProductMode, getProductModeRevision, subscribeProductModeChange } from "./realProductModeSession.uat01k1.js";
import { peekRealGrant, getRealGrantRevision, subscribeRealGrantChange } from "./realGrantSession.uat01j3.js";
export const marketContextRevision = () => getProductModeRevision() + ":" + getRealGrantRevision();
export function subscribeMarketContext(listener) {
  const a = subscribeProductModeChange(listener), b = subscribeRealGrantChange(listener);
  return () => { a(); b(); };
}
export function readMarketContext(accessToken) {
  const revision = marketContextRevision();
  const scope = !accessToken ? "SIGNED_OUT" : peekProductMode(accessToken) === "REAL"
    ? (peekRealGrant(accessToken) ? "REAL" : "REAL_LOCKED") : "PRACTICE";
  return { scope, revision, sessionToken: accessToken };
}
export function marketContextMatches(expected, accessToken) {
  const now = readMarketContext(accessToken);
  return now.scope === expected.scope && now.revision === expected.revision && now.sessionToken === expected.sessionToken;
}
export function marketTradeParams(scope, symbol, side) {
  if (!["PRACTICE", "REAL"].includes(scope) || !["BUY","SELL"].includes(side)) return null;
  return { symbol, side, productScope: scope, ...(scope === "REAL" ? { mode: "AVERAGE_COST" } : {}) };
}
