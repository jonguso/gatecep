import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {planRealValuationObservation as plan} from "../../src/modules/portfolio-history/realValuationObservation.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
const source="AUTHORITATIVE_BROKER_SNAPSHOT";
const observedAt="2026-12-26T18:00:00.000Z";
const generatedAt="2026-12-26T14:00:00.000Z";
const collectedAt="2026-12-26T14:01:00.000Z";
const updatedAt="2026-12-25T15:00:00.000Z";
const fixture=()=>({
 product:"REAL",ownerId,expectedAccounts:["ABC|A1","AIB|A2"],
 holdings:[
  {ownerId,source,accountKey:"ABC|A1",symbol:"EXAMPLE1",quantity:"10.000000",updatedAt},
  {ownerId,source,accountKey:"AIB|A2",symbol:"EXAMPLE1",quantity:"2",updatedAt},
  {ownerId,source,accountKey:"AIB|A2",symbol:"EXAMPLE2",quantity:"5",updatedAt}
 ],
 cash:[
  {ownerId,source,accountKey:"ABC|A1",currency:"KES",cashBalance:"40.10",updatedAt},
  {ownerId,source,accountKey:"AIB|A2",currency:"KES",cashBalance:"0",updatedAt}
 ],
 snapshot:{id:"7",provider:"LOCAL_VERIFIED_EOD",coverage:"FULL_MARKET",marketDate:"2026-12-26",generatedAt,collectedAt,payloadHash:"a".repeat(64),quoteCount:2},
 quotes:[
  {snapshotId:"7",symbol:"EXAMPLE1",price:"2.50",quotedAt:generatedAt},
  {snapshotId:"7",symbol:"EXAMPLE2",price:"3.33",quotedAt:generatedAt}
 ]
});
const rejection=(modify, reason, time=observedAt)=>{
 const f=fixture();modify(f);assert.deepEqual(plan(f,time),{status:"UNAVAILABLE",reason});
};
test("forward valuation counts all exact accounts, cash once and same-day verified securities",()=>{
 const f=fixture(); const before=JSON.stringify(f);
 const r=plan(f,observedAt);
 assert.equal(r.status,"READY");
 assert.equal(r.observation.holdingsValue,"46.65");
 assert.equal(r.observation.availableCash,"40.10");
 assert.equal(r.observation.netWorth,"86.75");
 assert.equal(r.observation.observedAt,observedAt);
 assert.equal(r.observation.marketDate,"2026-12-26");
 assert.equal(r.observation.accountCount,2);
 assert.equal(r.observation.holdingCount,3);
 assert.match(r.observation.evidenceHash,/^[a-f0-9]{64}$/);
 assert.equal(r.observation.valuationComponents[0].quantityMicrounits,"12000000");
 assert.equal(JSON.stringify(f),before);
 assert.equal("return" in r.observation,false);
 assert.equal("drawdown" in r.observation,false);
 assert.equal(JSON.stringify(r.observation).includes("ABC|A1"),false);
});
test("stable evidence hash across row order, changed quantity or hash changes provenance",()=>{
 const f=fixture();const original=plan(f,observedAt).observation;
 f.expectedAccounts.reverse();f.holdings.reverse();f.cash.reverse();f.quotes.reverse();
 assert.deepEqual(plan(f,observedAt).observation,original);
 f.holdings[0].quantity="6";
 assert.notEqual(plan(f,observedAt).observation.evidenceHash,original.evidenceHash);
 f.snapshot.payloadHash="b".repeat(64);
 assert.notEqual(plan(f,observedAt).observation.evidenceHash,original.evidenceHash);
});
test("real and practice, source and owner boundaries fail closed",()=>{
 rejection(f=>{f.product="PRACTICE"},"INVALID_REAL_SCOPE");
 rejection(f=>{f.expectedAccounts[0]="GDB|x"},"NON_REAL_ACCOUNT");
 rejection(f=>{f.holdings[0].ownerId=other},"HOLDING_SCOPE_OR_SOURCE_MISMATCH");
 rejection(f=>{f.cash[0].ownerId=other},"CASH_SCOPE_OR_SOURCE_MISMATCH");
 rejection(f=>{f.holdings[0].source="PRACTICE"},"HOLDING_SCOPE_OR_SOURCE_MISMATCH");
 rejection(f=>{f.cash[0].currency="USD"},"CASH_SCOPE_OR_SOURCE_MISMATCH");
});
test("exact account inventory catches missing, unexpected, duplicated, and cash-only rows",()=>{
 rejection(f=>{f.cash.pop()},"INCOMPLETE_ACCOUNT_EVIDENCE");
 rejection(f=>{f.holdings=f.holdings.slice(1)},"INCOMPLETE_ACCOUNT_EVIDENCE");
 rejection(f=>{f.expectedAccounts.push("ABC|A3")},"INCOMPLETE_ACCOUNT_EVIDENCE");
 rejection(f=>{f.holdings[0].accountKey="ABC|A3"},"UNEXPECTED_HOLDING_ACCOUNT");
 rejection(f=>{f.expectedAccounts.push("abc|a1")},"DUPLICATE_ACCOUNT");
 rejection(f=>{f.holdings.push(f.holdings[0])},"DUPLICATE_HOLDING");
 rejection(f=>{f.cash.push(f.cash[0])},"DUPLICATE_CASH");
});
test("missing held quote is never replaced with broker price",()=>{
 rejection(f=>{f.quotes.pop();f.snapshot.quoteCount=1;f.holdings[2].brokerPrice="50"},"HELD_SYMBOL_EOD_UNAVAILABLE");
 rejection(f=>{f.quotes.pop()},"EOD_QUOTE_COUNT_MISMATCH");
 rejection(f=>{f.quotes[0].snapshotId="8"},"MIXED_EOD_SNAPSHOT");
 rejection(f=>{f.quotes[1].symbol=f.quotes[0].symbol},"DUPLICATE_EOD_SYMBOL");
 rejection(f=>{f.snapshot.coverage="PARTIAL"},"INVALID_VERIFIED_EOD");
 rejection(f=>{f.snapshot.provider="UNVERIFIED"},"INVALID_VERIFIED_EOD");
});
test("Nairobi market-day boundary, future receipts, invalid and stale quote times",()=>{
 rejection(f=>{},"EOD_NOT_CURRENT_NAIROBI_DAY","2026-12-26T21:00:00.000Z");
 assert.equal(plan(fixture(),"2026-12-26T20:59:59.999Z").status,"READY");
 rejection(f=>{f.snapshot.marketDate="2026-12-25"},"EOD_NOT_CURRENT_NAIROBI_DAY");
 rejection(f=>{f.snapshot.generatedAt="2026-12-27T00:00:00.000Z"},"INVALID_EOD_TIMES");
 rejection(f=>{f.quotes[0].quotedAt=updatedAt},"INVALID_QUOTE_TIME");
 rejection(f=>{f.cash[0].updatedAt="2026-12-27T00:00:00.000Z"},"INVALID_SOURCE_RECEIPT");
 rejection(f=>{},"INVALID_OBSERVATION_CLOCK","2026-02-30T00:00:00.000Z");
});
test("exact decimals and aggregate cent rounding, genuine zero cash",()=>{
 const f=fixture();
 f.holdings.forEach(h=>{h.quantity="0.005"});
 f.quotes.forEach(q=>{q.price="1"});
 f.cash.forEach(c=>{c.cashBalance="0"});
 const r=plan(f,observedAt).observation;
 assert.equal(r.holdingsValue,"0.02");assert.equal(r.availableCash,"0.00");assert.equal(r.netWorth,"0.02");
 rejection(f=>{f.cash[0].cashBalance=null},"INVALID_DECIMAL");
 rejection(f=>{f.holdings[0].quantity="0"},"NONPOSITIVE_EVIDENCE");
 rejection(f=>{f.quotes[0].price="-1"},"INVALID_DECIMAL");
 rejection(f=>{f.cash[0].cashBalance="NaN"},"INVALID_DECIMAL");
});
test("draft DDL only adds prospective aggregate evidence, one owner-date key, no fabricated history",()=>{
 const ddl=readFileSync(new URL("../../src/modules/portfolio-history/realValuationObservation.draft.sql",import.meta.url),"utf8").replace(/^--.*$/gm,"");
 assert.match(ddl,/PRIMARY KEY \(owner_id, market_date\)/);
 assert.match(ddl,/market_date = \(observed_at AT TIME ZONE 'Africa\/Nairobi'\)::date/);
 assert.match(ddl,/GENERATED ALWAYS AS \(holdings_value \+ available_cash\) STORED/);
 assert.match(ddl,/REVOKE ALL .* FROM PUBLIC/);
 assert.doesNotMatch(ddl,/\b(INSERT|UPDATE|DELETE FROM|DROP TABLE|ALTER TABLE|TRUNCATE|GRANT)\b/i);
});
