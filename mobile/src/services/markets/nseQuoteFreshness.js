// Price qualification only; a timestamp of retrieval/collection is not a quote date.
// Use the existing automatic EOD source UTC date convention; the Nairobi scheduler is unchanged.
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export function validMarketDate(value) {
  return typeof value === "string" && datePattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
export function quoteInstant(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== "string" || !validMarketDate(value.slice(0,10))) return NaN;
  if (!datePattern.test(value) && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
  return Date.parse(value);
}
export function quoteMarketDate(value) {
  const t = quoteInstant(value);
  if (!Number.isFinite(t)) return null;
  if (validMarketDate(value)) return value;
  return new Date(t).toISOString().slice(0,10);
}
export function isSessionQuote(row, snapshot, now=Date.now()) {
  const t=quoteInstant(row?.quotedAt), g=quoteInstant(snapshot?.generatedAt);
  return validMarketDate(snapshot?.marketDate) && Number.isFinite(now) && Number.isFinite(t) &&
    quoteMarketDate(row.quotedAt)===snapshot.marketDate &&
    (row.marketDate==null || row.marketDate===snapshot.marketDate) &&
    t<=now+300000 && (snapshot.generatedAt==null || (Number.isFinite(g) && t<=g+300000 && g<=now+300000));
}
