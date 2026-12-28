// Presentation-only: never promote board screening to an issuer publication.
const denied = result => result?.status === "rejected" && [401, 403].includes(result.reason?.status);
export function resolveSecurityResearch(symbol, publication, board) {
  if (denied(publication) || denied(board)) return {publicationStatus:"UNAVAILABLE", publication:null, screening:null};
  const pub = publication?.status === "fulfilled" ? publication.value : undefined;
  const valid = pub && pub.symbol === symbol;
  const raw = board?.status === "fulfilled" ? board.value : null;
  const screening = raw?.symbol === symbol && raw.scope === "SCREENING_ONLY" && raw.ratingEligible === false ? raw : null;
  return {publicationStatus:valid ? "PUBLISHED" : pub === null ? "NOT_PUBLISHED" : "UNAVAILABLE",
    publication:valid ? pub : null, screening};
}
export function screeningMetric(value, suffix = "") {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(2) + suffix : "N/A";
}
export function screeningRows(screening) {
  const m = screening?.metrics ?? {};
  return [
    ["Reported EPS (KES)", screeningMetric(m.earningsPerShare)],
    ["Reported book value per share (KES)", screeningMetric(m.bookValuePerShare)],
    ["Screening P/E", screeningMetric(m.reportedPE, "×")],
    ["Screening P/B", screeningMetric(m.reportedPB, "×")],
    ["Reported DPS (KES)", screeningMetric(m.dividendPerShare)],
    ["Reported dividend yield", screeningMetric(m.reportedDividendYield, "%")]
  ];
}
