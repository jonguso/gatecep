import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import {PRACTICE_STATE_KEYS,validatePracticeSnapshot,practiceSnapshotDigest,createPracticeAccountStateRepository}
  from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
const owner="11111111-1111-4111-8111-111111111111", other="22222222-2222-4222-8222-222222222222";
const portfolio={type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",availableCash:123.45,
  holdings:Array.from({length:7},(_,i)=>({symbol:"MOCK"+i,quantity:i+1,price:10.3})),
  practiceRevision:13,practiceOperations:{op:{fingerprint:"f"}},practiceSettlements:{s:{id:"s"}}};
const snapshot={practicePortfolio:JSON.stringify(portfolio,null,2),
  practiceSimulatedTrades:JSON.stringify([{id:"sim-1"}]),practiceFundingEvents:JSON.stringify([{id:"fund-1"}]),
  practiceExecutionHistory:JSON.stringify([{id:"exec-1"}]),practicePendingFundingIntent:null,practiceCorporateActionProjections:null};
function fixture({approved=true}={}) {
  const rows=new Map(),calls=[],approvals=[];
  const query=async(sql,params)=>{
    calls.push({sql,params});
    assert.match(sql,/'PRACTICE'/);
    assert.doesNotMatch(sql,/\bUPDATE\b|\bDELETE\b/i);
    const key=params[0];
    if (/INSERT INTO/.test(sql)) {
      if (rows.has(key)) return {rows:[]};
      const row={owner_id:key,product_scope:"PRACTICE",state_revision:"1",state_origin:"LOCAL_UAT_LEGACY_BASELINE",
        snapshot_version:1,snapshot_payload:JSON.parse(params[1]),snapshot_sha256:params[2]};
      rows.set(key,row);
      return {rows:[row]};
    }
    return {rows:rows.has(key)?[rows.get(key)]:[]};
  };
  const repository=createPracticeAccountStateRepository({query,authorizeLegacyCapture:async claim=>{approvals.push(claim);return approved;}});
  return {rows,calls,approvals,repository,query};
}
test("all six exact legacy records and embedded revision/markers survive capture and idempotent retry",async()=>{
  const f=fixture(), r=f.repository;
  assert.equal(await r.read(owner),null);
  const first=await r.captureLegacyBaseline(owner,snapshot);
  const retry=await r.captureLegacyBaseline(owner,snapshot);
  assert.equal(first.created,true); assert.equal(retry.created,false);
  assert.deepEqual(first.record,retry.record);
  assert.deepEqual(first.record.snapshot,snapshot);
  assert.equal(first.record.stateRevision,1);
  assert.equal(JSON.parse(first.record.snapshot.practicePortfolio).practiceRevision,13);
  assert.equal(f.rows.size,1);
  assert.equal(f.approvals[0].sha256,first.record.sha256);
  assert.equal(await r.read(other),null);
});
test("archive conflicts do not overwrite winner, even with unchanged legacy revision",async()=>{
  const {repository,rows}=fixture();
  const first=await repository.captureLegacyBaseline(owner,snapshot);
  await assert.rejects(repository.captureLegacyBaseline(owner,{...snapshot,
    practiceExecutionHistory:JSON.stringify([{id:"different"}])}),/PRACTICE_STATE_BASELINE_CONFLICT/);
  assert.equal(rows.get(owner).snapshot_sha256,first.record.sha256);
});
test("digest is deterministic and binds immutable owner and every raw storage record",()=>{
  const reordered=Object.fromEntries(Object.entries(snapshot).reverse());
  assert.equal(practiceSnapshotDigest(owner,reordered),practiceSnapshotDigest(owner,snapshot));
  assert.notEqual(practiceSnapshotDigest(owner,snapshot),practiceSnapshotDigest(other,snapshot));
  assert.notEqual(practiceSnapshotDigest(owner,snapshot),practiceSnapshotDigest(owner,{...snapshot,practiceExecutionHistory:"[]"}));
});
test("missing execution history key and extra shared/real/auth fields are rejected before the query",async()=>{
  const f=fixture(), missing={...snapshot};delete missing.practiceExecutionHistory;
  for (const invalid of [missing,{...snapshot,investorProfile:"{}"},{...snapshot,realPortfolio:"{}"},{...snapshot,accessToken:"x"}]) {
    await assert.rejects(f.repository.captureLegacyBaseline(owner,invalid),/PRACTICE_STATE_KEYS_INVALID/);
  }
  assert.equal(f.calls.length,0);assert.equal(f.approvals.length,0);
});
test("reject explicitly REAL, foreign owner, invalid balances, negative quantities and revision rollback inputs",async()=>{
  const f=fixture();
  for (const changes of [{type:"REAL"},{productScope:"REAL"},{product_scope:"REAL"},{ownerId:other},
    {availableCash:-1},{availableCash:"12"},{practiceRevision:-1},{holdings:[{symbol:"X",quantity:-1}]},
    {practiceOperations:[]}]) {
    await assert.rejects(f.repository.captureLegacyBaseline(owner,{...snapshot,practicePortfolio:JSON.stringify({...portfolio,...changes})}),/PRACTICE_STATE_/);
  }
  await assert.rejects(f.repository.captureLegacyBaseline(owner,{...snapshot,practiceExecutionHistory:JSON.stringify([{productScope:"REAL"}])}),/PRODUCT_MISMATCH/);
  await assert.rejects(f.repository.captureLegacyBaseline("guest",snapshot),/OWNER_REQUIRED/);
  assert.equal(f.calls.length,0);
});
test("pending funding must be recovered before historical capture; malformed or unsafe history is never silently discarded",async()=>{
  const f=fixture();
  for (const patch of [{practicePendingFundingIntent:'{"id":"pending"}'},{practiceFundingEvents:"not json"},
    {practiceExecutionHistory:"123"},{practiceSimulatedTrades:'{"__proto__":{}}'},
    {practiceExecutionHistory:'[{"price":1e400}]'}]) {
    await assert.rejects(f.repository.captureLegacyBaseline(owner,{...snapshot,...patch}),/PRACTICE_STATE_/);
  }
  assert.equal(f.calls.length,0);
  assert.equal(validatePracticeSnapshot(owner,{...snapshot,practiceExecutionHistory:null}).practiceExecutionHistory,null);
});
test("without explicit digest-bound operator approval no insertion or query is executed",async()=>{
  const f=fixture({approved:false});
  await assert.rejects(f.repository.captureLegacyBaseline(owner,snapshot),/CAPTURE_NOT_AUTHORIZED/);
  assert.equal(f.calls.length,0);
  assert.deepEqual(f.approvals,[{ownerId:owner,productScope:"PRACTICE",sha256:practiceSnapshotDigest(owner,snapshot)}]);
  assert.throws(()=>createPracticeAccountStateRepository({query:f.query}),/DEPENDENCIES_REQUIRED/);
});
test("repository rejects corrupted, foreign or REAL rows and propagates database failure, rather than reporting missing",async()=>{
  const f=fixture();
  await f.repository.captureLegacyBaseline(owner,snapshot);
  const row=f.rows.get(owner);
  for (const patch of [{owner_id:other},{product_scope:"REAL"},{state_revision:"0"},{snapshot_sha256:"bad"}]) {
    f.rows.set(owner,{...row,...patch});
    await assert.rejects(f.repository.read(owner),/PRACTICE_STATE_DATABASE_/);
  }
  const offline=createPracticeAccountStateRepository({query:async()=>{throw Error("DB_UNAVAILABLE");},authorizeLegacyCapture:async()=>true});
  await assert.rejects(offline.read(owner),/DB_UNAVAILABLE/);
});
test("prepared DDL has PRACTICE-only owner/DNA scope and all six records; no destructive command",()=>{
  const ddl=fs.readFileSync(new URL("../../src/modules/practice-state/practiceAccountState.schema.candidate.sql",import.meta.url),"utf8");
  assert.match(ddl,/owner_id UUID PRIMARY KEY/);
  assert.match(ddl,/CHECK \(product_scope = 'PRACTICE'\)/);
  assert.match(ddl,/REFERENCES public\.investor_dna_profiles\(owner_id, product_scope\)/);
  assert.match(ddl,/state_revision BETWEEN 1 AND 9007199254740991/);
  for (const key of PRACTICE_STATE_KEYS) assert.ok(ddl.includes("'"+key+"'"));
  assert.doesNotMatch(ddl,/\b(DROP|TRUNCATE|DELETE|ALTER)\b/i);
});
