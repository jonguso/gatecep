import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createPracticeGoalRepository, validatePracticeGoalCommand } from
  "../../src/modules/investor-goals/practiceGoalDetails.repository.candidate.js";

const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const base = { id: "GOAL_WEALTH_GROWTH", name: "Growth",
  targetAmount: 1250000, targetDate: "2027-03-31", expectedRevision: 0 };
const key = (owner, scope, id) => JSON.stringify([owner, scope, id]);
const timestamp = "2026-12-21T12:00:00.000Z";

function fixture() {
  const db = new Map(), calls = [];
  function row(owner, scope, id, name, amount, date, revision) {
    return {user_id: owner, product_scope: scope, goal_key: id,
      goal_name: name, target_amount: Number(amount).toFixed(4), target_date: date,
      goal_revision: revision, updated_at: timestamp};
  }
  async function query(sql, values) {
    calls.push({sql, values});
    if (sql.startsWith("SELECT")) {
      assert.match(sql, /WHERE user_id = \$1 AND product_scope = 'PRACTICE'/);
      return {rows: [...db.values()].filter(r => r.user_id === values[0] && r.product_scope === "PRACTICE")};
    }
    if (sql.startsWith("INSERT")) {
      assert.match(sql, /ON CONFLICT \(user_id, product_scope, goal_key\) DO NOTHING/);
      assert.match(sql, /VALUES \(\$1, \$2, 'PRACTICE'/);
      const [, owner, id, name, amount, date] = values;
      const k = key(owner, "PRACTICE", id);
      if (db.has(k)) return {rows: []};
      const r = row(owner, "PRACTICE", id, name, amount, date, 1);
      db.set(k, r); return {rows: [r]};
    }
    assert.match(sql, /^UPDATE public.user_goals/);
    assert.match(sql, /WHERE user_id = \$1 AND product_scope = 'PRACTICE'\s+AND goal_key = \$2 AND goal_revision = \$6/);
    const [owner, id, name, amount, date, revision] = values;
    const k = key(owner, "PRACTICE", id);
    if (db.get(k)?.goal_revision !== revision) return {rows: []};
    const r = row(owner, "PRACTICE", id, name, amount, date, revision + 1);
    db.set(k, r); return {rows: [r]};
  }
  return {db, query, calls, row, repo: () => createPracticeGoalRepository({query})};
}

test("existing goal details persist across independent repository instances; no portfolio values are written", async () => {
  const f = fixture();
  assert.deepEqual(await f.repo().list(a), {ownerId:a, productScope:"PRACTICE", goals:[]});
  const saved = await f.repo().save(a, base);
  assert.equal(saved.goal.revision, 1);
  assert.equal(saved.goal.targetDate, base.targetDate);
  assert.equal(saved.goal.currency, "KES");
  assert.deepEqual((await f.repo().list(a)).goals, [saved.goal]);
  assert.ok(f.calls.every(c => !/current_amount|monthly_contribution|expected_return|practice_account|investor_dna_profiles/i.test(c.sql)));
});

test("same goal key is independent for different owners and REAL entries", async () => {
  const f = fixture();
  const real = f.row(a,"REAL",base.id,"Real goal",999,base.targetDate,7);
  f.db.set(key(a,"REAL",base.id),real);
  await f.repo().save(a, base);
  await f.repo().save(b, {...base, targetAmount: 2000});
  await f.repo().save(a, {...base, targetAmount: 1300000, expectedRevision: 1});
  assert.equal((await f.repo().list(a)).goals[0].targetAmount,1300000);
  assert.equal((await f.repo().list(b)).goals[0].targetAmount,2000);
  assert.deepEqual(f.db.get(key(a,"REAL",base.id)),real);
});

test("parallel create and stale edit cannot overwrite the winning revision or create a missing goal", async () => {
  const f = fixture();
  const race = await Promise.allSettled([
    f.repo().save(a,base), f.repo().save(a,{...base,targetAmount:900})
  ]);
  assert.equal(race.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(race.find(x=>x.status==="rejected").reason.code,"PRACTICE_GOAL_REVISION_CONFLICT");
  const winner = await f.repo().save(a,{...base,targetAmount:1800000,expectedRevision:1});
  await assert.rejects(f.repo().save(a,{...base,targetAmount:1,expectedRevision:1}), /REVISION_CONFLICT/);
  await assert.rejects(f.repo().save(a,{...base,id:"MISSING",expectedRevision:2}), /REVISION_CONFLICT/);
  assert.deepEqual((await f.repo().list(a)).goals,[winner.goal]);
});

test("incomplete, forged and invalid commands are rejected before database access", async () => {
  const f = fixture();
  for (const input of [
    {...base,ownerId:b}, {...base,productScope:"REAL"}, {...base,currentAmount:10000},
    {...base,targetAmount:0}, {...base,targetAmount:NaN}, {...base,targetAmount:"1e3"},
    {...base,targetAmount:"0.001"}, {...base,targetDate:"2027-02-30"},
    {...base,targetDate:"0000-01-01"}, {...base,name:" "},
    {...base,id:"../REAL"}, {...base,expectedRevision:-1}, {...base,expectedRevision:"0"}
  ]) await assert.rejects(f.repo().save(a,input));
  await assert.rejects(f.repo().save("not-a-uuid",base),/OWNER_REQUIRED/);
  assert.equal(f.calls.length,0);
  assert.equal(validatePracticeGoalCommand({...base,targetAmount:"1250.50"}).targetAmount,1250.5);
  assert.equal(validatePracticeGoalCommand({...base,targetDate:"2028-02-29"}).targetDate,"2028-02-29");
});

test("unavailable or foreign scope responses are errors, never empty or successful goals", async () => {
  const offline = createPracticeGoalRepository({query:async()=>{throw Error("private-db-detail");}});
  await assert.rejects(offline.list(a),{message:"PRACTICE_GOALS_UNAVAILABLE"});
  await assert.rejects(offline.save(a,base),{message:"PRACTICE_GOALS_UNAVAILABLE"});
  const f = fixture();
  for (const row of [
    f.row(b,"PRACTICE",base.id,base.name,base.targetAmount,base.targetDate,1),
    f.row(a,"REAL",base.id,base.name,base.targetAmount,base.targetDate,1),
    f.row(a,"PRACTICE",base.id,base.name,0,base.targetDate,1)
  ]) {
    const r=createPracticeGoalRepository({query:async()=>({rows:[row]})});
    await assert.rejects(r.list(a),/PRACTICE_GOAL_ROW_/);
  }
});

test("candidate DDL is additive, rejects unmapped rows, and keys by owner, scope and goal", () => {
  const sql=readFileSync(new URL("../../src/modules/investor-goals/userGoals.productScope.schema.candidate.sql",import.meta.url),"utf8");
  assert.match(sql,/LOCK TABLE public\.user_goals IN ACCESS EXCLUSIVE MODE/);
  assert.match(sql,/IF EXISTS \(SELECT 1 FROM public\.user_goals\)/);
  assert.match(sql,/ADD COLUMN product_scope text NOT NULL,/);
  assert.match(sql,/CHECK \(product_scope IN \('PRACTICE', 'REAL'\)\)/);
  assert.match(sql,/UNIQUE \(user_id, product_scope, goal_key\)/);
  assert.doesNotMatch(sql,/\b(?:DROP|TRUNCATE|DELETE|UPDATE)\s+(?:TABLE\s+|FROM\s+)?public\./i);
});

test("numeric(18,4) zero padding is removed from persisted amounts without relaxing client precision", async () => {
  const f=fixture();
  const saved=await f.repo().save(a,{...base,targetAmount:10000});
  assert.equal(saved.goal.targetAmount,10000);
  assert.equal(f.db.get(key(a,"PRACTICE",base.id)).target_amount,"10000.0000");
  const updated=await f.repo().save(a,{...base,targetAmount:"10000.12",expectedRevision:1});
  assert.equal(updated.goal.targetAmount,10000.12);
  assert.equal(f.db.get(key(a,"PRACTICE",base.id)).target_amount,"10000.1200");
  assert.equal((await f.repo().list(a)).goals[0].targetAmount,10000.12);
  for(const invalid of ["10000.0000","10000.1200","10000.001","1e4"])
    assert.throws(()=>validatePracticeGoalCommand({...base,targetAmount:invalid}),/AMOUNT_INVALID/);
});

test("nonzero sub-cent database values are rejected rather than rounded or silently changed",async()=>{
  const f=fixture();
  const row=f.row(a,"PRACTICE",base.id,base.name,10000,base.targetDate,1);
  for(const value of ["10000.0001","10000.1230","10000.1201","0.0000","-1.0000","NaN","1e4"]){
    const repo=createPracticeGoalRepository({query:async()=>({rows:[{...row,target_amount:value}]})});
    await assert.rejects(repo.list(a),/PRACTICE_GOAL_ROW_INVALID/);
  }
  for(const [value,expected] of [["10000.0000",10000],["10000.1000",10000.1],["999999999999.9900",999999999999.99]]){
    const repo=createPracticeGoalRepository({query:async()=>({rows:[{...row,target_amount:value}]})});
    assert.equal((await repo.list(a)).goals[0].targetAmount,expected);
  }
});
