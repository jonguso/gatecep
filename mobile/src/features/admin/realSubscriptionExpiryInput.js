// Administrative presentation boundary only. The server still owns entitlement
// transitions, the maximum trial duration, and all authorization.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = n => String(n).padStart(2, "0");

function deny(message) {
  throw new Error(message);
}

// Match a wall-clock instant, including an unambiguous offset. Do not silently
// normalize an invalid calendar day, DST gap, or repeated autumn clock hour.
export function adminExpiryToUtc(dateText, timeText, now = Date.now()) {
  const date = typeof dateText === "string" &&
    /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText.trim());
  const time = typeof timeText === "string" ? timeText.trim() : "";
  const hhmm = /^(\d{2}):(\d{2})$/.exec(time);
  const ampm = /^(\d{1,2}):(\d{2})\s+(AM|PM)$/i.exec(time);

  if (!date) deny("Select a valid expiration date (YYYY-MM-DD).");
  if (!hhmm && !ampm) deny("Select a valid time (HH:mm or h:mm AM/PM).");

  const [year, month, day] = date.slice(1).map(Number);
  let hour = Number((hhmm || ampm)[1]);
  const minute = Number((hhmm || ampm)[2]);
  if (ampm) {
    if (hour < 1 || hour > 12) deny("Select a valid expiration time.");
    hour = (hour % 12) + (ampm[3].toUpperCase() === "PM" ? 12 : 0);
  }
  if (hour > 23 || minute > 59) deny("Select a valid expiration time.");
  if (year < 1000 || year > 9999 || month < 1 || month > 12 ||
      day < 1 || day > 31) deny("Select a valid expiration date.");

  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  const civil = new Date(wallClock);
  if (civil.getUTCFullYear() !== year || civil.getUTCMonth() !== month - 1 ||
      civil.getUTCDate() !== day) deny("Select a valid calendar date.");

  // Offsets on either side of the requested local time cover ordinary offset
  // changes, including half-hour transitions. Match the exact civil components.
  const offsets = new Set(
    [-36, -24, -12, 0, 12, 24, 36].map(
      delta => new Date(wallClock + delta * HOUR).getTimezoneOffset()
    )
  );
  const matches = [...offsets].map(offset => new Date(wallClock + offset * MINUTE))
    .filter(d => d.getFullYear() === year && d.getMonth() === month - 1 &&
      d.getDate() === day && d.getHours() === hour && d.getMinutes() === minute &&
      d.getSeconds() === 0 && d.getMilliseconds() === 0);

  if (matches.length === 0) {
    deny("That local time does not exist because of a clock change. Select another time.");
  }
  if (matches.length !== 1) {
    deny("That local time occurs twice because of a clock change. Select another time.");
  }
  if (!Number.isFinite(now) || matches[0].getTime() <= now) {
    deny("Expiration must be in the future.");
  }

  const iso = matches[0].toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(iso)) {
    deny("Select an expiration within the supported calendar.");
  }
  return iso;
}

export function adminLocalTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "local timezone";
  } catch {
    return "local timezone";
  }
}

export function formatAdminExpiry(value) {
  if (value == null || value === "") return "Not activated";
  if (typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return "Expiration unavailable";
  }
  const d = new Date(value);
  if (!Number.isFinite(d.getTime()) || d.toISOString() !== value) {
    return "Expiration unavailable";
  }
  const offset = -d.getTimezoneOffset();
  const absolute = Math.abs(offset);
  const zone = "UTC" + (offset < 0 ? "-" : "+") +
    pad(Math.floor(absolute / 60)) + ":" + pad(absolute % 60);
  const hour = d.getHours();
  // Include seconds when a stored entitlement has sub-minute precision.
  const seconds = d.getSeconds() || d.getMilliseconds()
    ? ":" + pad(d.getSeconds()) + (d.getMilliseconds()
        ? "." + String(d.getMilliseconds()).padStart(3, "0") : "")
    : "";
  return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear() +
    ", " + (hour % 12 || 12) + ":" + pad(d.getMinutes()) + seconds +
    (hour < 12 ? " AM" : " PM") + " (" + zone + ")";
}
