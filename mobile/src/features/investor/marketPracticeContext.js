import { loadScopedPracticeContextIfEnabled } from "./practiceScopedContextRuntime";
import { userGetItem } from "../../services/auth/userStorage";
import { getStoredAccessToken } from "../auth/storage/authStorage";
import { readMarketContext } from "../auth/marketProductContext.js";
// Canonical deployed practice reader first; established native/legacy Practice-only
// key fallback when the existing scoped runtime explicitly returns null.
export async function loadMarketPracticeContext(isCurrent) {
  const token = await getStoredAccessToken();
  const allowed = () => isCurrent(token) && readMarketContext(token).scope === "PRACTICE";
  if (!token || !allowed()) throw Error("Practice session changed.");
  const scoped = await loadScopedPracticeContextIfEnabled();
  if (!allowed() || token !== await getStoredAccessToken()) throw Error("Practice session changed.");
  const raw = scoped === null ? await userGetItem("practicePortfolio") : null;
  const portfolio = scoped === null ? (raw ? JSON.parse(raw) : null) : scoped.practicePortfolio;
  if (!allowed() || token !== await getStoredAccessToken()) throw Error("Practice session changed.");
  if (!portfolio || !Array.isArray(portfolio.holdings)) throw Error("Practice portfolio unavailable.");
  return { holdings: portfolio.holdings, availableCash: portfolio.availableCash };
}
