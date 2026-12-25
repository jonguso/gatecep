import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const root = new URL("../../../mobile/src/features/admin/", import.meta.url);
const helper = new URL("realSubscriptionExpiryInput.js", root);
const editor = new URL("RealSubscriptionAdminEditor.p9h29f.js", root);
const api = new URL("api/realSubscriptionAdminApi.p9h29f.js", root);
const helperSource = readFileSync(helper, "utf8");
const helperUrl = "data:text/javascript;base64," + Buffer.from(helperSource).toString("base64");
const { adminExpiryToUtc, formatAdminExpiry } = await import(helperUrl);
const NOW = Date.UTC(2025, 0, 1);

function inZone(tz, body) {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import assert from "node:assert/strict";
    import {adminExpiryToUtc,formatAdminExpiry,adminLocalTimeZone} from ${JSON.stringify(helperUrl)};
    const NOW=Date.UTC(2025,0,1);
    ${body}`],
    { env: { ...process.env, TZ: tz }, encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test("normal browser date/time converts to canonical UTC in Nairobi", () => {
  inZone("Africa/Nairobi", `
    assert.equal(adminExpiryToUtc("2026-12-31","18:00",NOW),"2026-12-31T15:00:00.000Z");
    assert.equal(adminExpiryToUtc("2026-12-31","6:00 PM",NOW),"2026-12-31T15:00:00.000Z");
    assert.equal(adminLocalTimeZone(),"Africa/Nairobi");
  `);
});

test("US administrator local time is converted using date-specific DST offset", () => {
  inZone("America/Chicago", `
    assert.equal(adminExpiryToUtc("2026-12-31","18:00",NOW),"2027-01-01T00:00:00.000Z");
    assert.equal(adminExpiryToUtc("2026-07-01","18:00",NOW),"2026-07-01T23:00:00.000Z");
  `);
});

test("native 12-hour time handles midnight, noon, and minute boundaries", () => {
  inZone("UTC", `
    assert.equal(adminExpiryToUtc("2026-12-31","12:00 AM",NOW),"2026-12-31T00:00:00.000Z");
    assert.equal(adminExpiryToUtc("2026-12-31","12:00 PM",NOW),"2026-12-31T12:00:00.000Z");
    assert.equal(adminExpiryToUtc("2026-12-31","11:59 PM",NOW),"2026-12-31T23:59:00.000Z");
  `);
});

test("leap-day and valid month ends are preserved exactly", () => {
  inZone("UTC", `
    assert.equal(adminExpiryToUtc("2028-02-29","08:15",NOW),"2028-02-29T08:15:00.000Z");
    assert.equal(adminExpiryToUtc("2026-04-30","23:59",NOW),"2026-04-30T23:59:00.000Z");
  `);
});

test("invalid dates cannot silently roll into another month", () => {
  for (const d of ["2026-02-29","2026-04-31","2026-13-01","2026-00-01","2026-12-00","2026-12-32","2026-1-01","",null]) {
    assert.throws(() => adminExpiryToUtc(d, "12:00", NOW), /date/i);
  }
});

test("invalid or incomplete times and missing fields are denied", () => {
  for (const t of ["","24:00","12:60","0:00 AM","13:00 PM","6:5 PM","6:00","18:00:00",null]) {
    assert.throws(() => adminExpiryToUtc("2026-12-31", t, NOW), /time/i);
  }
});

test("past and exactly current expiration cannot proceed", () => {
  inZone("UTC", `
    assert.throws(()=>adminExpiryToUtc("2026-12-31","18:00",Date.UTC(2026,11,31,18)),/future/);
    assert.throws(()=>adminExpiryToUtc("2026-12-31","17:59",Date.UTC(2026,11,31,18)),/future/);
    assert.equal(adminExpiryToUtc("2026-12-31","18:01",Date.UTC(2026,11,31,18)),"2026-12-31T18:01:00.000Z");
  `);
});

test("nonexistent and repeated local times fail closed at DST transitions", () => {
  inZone("America/Chicago", `
    assert.throws(()=>adminExpiryToUtc("2026-03-08","02:30",NOW),/does not exist/);
    assert.throws(()=>adminExpiryToUtc("2026-11-01","01:30",NOW),/occurs twice/);
    assert.equal(adminExpiryToUtc("2026-11-01","02:30",NOW),"2026-11-01T08:30:00.000Z");
  `);
});

test("signed offset and human-readable display identify the same expiry instant", () => {
  inZone("America/Chicago", `
    assert.equal(formatAdminExpiry("2027-01-01T00:00:00.000Z"),"31 Dec 2026, 6:00 PM (UTC-06:00)");
    assert.equal(formatAdminExpiry("2026-07-01T23:00:00.000Z"),"1 Jul 2026, 6:00 PM (UTC-05:00)");
  `);
  inZone("Africa/Nairobi", `
    assert.equal(formatAdminExpiry("2026-12-31T15:00:01.123Z"),"31 Dec 2026, 6:00:01.123 PM (UTC+03:00)");
  `);
});

test("missing and malformed stored expiration display safely", () => {
  assert.equal(formatAdminExpiry(null), "Not activated");
  assert.equal(formatAdminExpiry("2026-12-31"), "Expiration unavailable");
  assert.equal(formatAdminExpiry("2026-02-30T12:00:00.000Z"), "Expiration unavailable");
});

test("shared editor uses web date/time controls and native normal inputs; same converted timestamp is confirmed and sent", () => {
  const source = readFileSync(editor, "utf8");
  assert.match(source, /Platform\.OS === "web"\s*\?\s*\(\s*<input\s+type="date"/);
  assert.match(source, /Platform\.OS === "web"\s*\?\s*\(\s*<input\s+type="time"/);
  assert.match(source, /onChangeText=\{setExpiryDate\}/);
  assert.match(source, /onChangeText=\{setExpiryTime\}/);
  assert.match(source, /expiresAt = adminExpiryToUtc\(expiryDate, expiryTime\)/);
  assert.match(source, /"Requested expiry: " \+ formatAdminExpiry\(expiresAt\)/);
  assert.match(source, /Expiration: \{formatAdminExpiry\(record\.expiresAt\)\}/);
  assert.match(source, /await confirmChange\(message\)[\s\S]*await mutateAdminRealSubscription\(\{[\s\S]*?\.\.\.\(needsExpiry && planCode === "TRIAL" \? \{ expiresAt \} : \{\}\)/);
  assert.match(source, /Trial expiration cannot exceed 30 days from the period start/);
  assert.doesNotMatch(source, /Expiration \(UTC ISO 8601\)|Use UTC format/);
});

test("unchanged API contract sends only target, reason and canonical expiry for activation/renewal", async () => {
  const source = readFileSync(api, "utf8");
  const anchor = 'import { API_URL } from "../../../config/apiConfig";';
  assert.equal(source.split(anchor).length, 2);
  const isolated = source.replace(anchor, 'const API_URL = "https://gatecep.invalid";');
  const { mutateAdminRealSubscription } = await import("data:text/javascript;base64," + Buffer.from(isolated).toString("base64"));
  const previous = globalThis.fetch;
  const targetUserId = "11111111-1111-4111-8111-111111111111";
  const reason = "UAT test only";
  const expiry = adminExpiryToUtc("2026-12-31", "18:00", NOW);
  const seen = [];
  try {
    globalThis.fetch = async (url, options) => {
      seen.push({ url, options });
      return { ok: true, json: async () => ({ ok: true }) };
    };
    for (const action of ["activate", "update-expiry", "suspend", "revoke"]) {
      await mutateAdminRealSubscription({ accessToken: "mock", targetUserId, action, reason, expiresAt: expiry });
    }
    await assert.rejects(() => mutateAdminRealSubscription({
      accessToken: "mock", targetUserId, action: "activate", reason, expiresAt: "2026-12-31"
    }), /ADMIN_SUBSCRIPTION_EXPIRY_INVALID/);
    assert.equal(seen.length, 4);
    for (const [i, action] of ["activate", "update-expiry", "suspend", "revoke"].entries()) {
      const call = seen[i];
      assert.equal(call.url, "https://gatecep.invalid/admin/real-subscriptions/" + action);
      assert.equal(call.options.method, "POST");
      assert.equal(call.options.headers.Authorization, "Bearer mock");
      assert.deepEqual(JSON.parse(call.options.body), i < 2
        ? { targetUserId, reason, expiresAt: expiry }
        : { targetUserId, reason });
    }
  } finally {
    globalThis.fetch = previous;
  }
});
