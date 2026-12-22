import assert from "node:assert/strict";
import { test } from "node:test";
import { createPersistentPracticeInvestorDNA } from "../../src/modules/investor-dna/investorDNA.persistentPractice.candidate.js";
import { buildInvestorDNARecord, createInvestorDNA } from "../../src/modules/investor-dna/investorDNA.service.js";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const fixture = {goal:"WEALTH_GROWTH",timeHorizon:"3_5_YEARS",marketDrop:"WAIT",contribution:"MONTHLY",experience:"BEGINNER",amount:10000};
const copy = value => JSON.parse(JSON.stringify(value));

function fakeDatabase() {
  const stored = new Map();
  const calls = [];
  async function query(sql, params) {
    calls.push({sql, params});
    assert.match(sql, /public\.investor_dna_profiles/);
    assert.match(sql, /'PRACTICE'/);
    const key = params[0] + ":PRACTICE";
    if (/INSERT INTO/.test(sql)) {
      assert.match(sql, /ON CONFLICT \(owner_id, product_scope\) DO NOTHING/);
      assert.equal(params.length, 2);
      if (stored.has(key)) return {rows:[]};
      const row = {
        owner_id:params[0],product_scope:"PRACTICE",dna_payload:JSON.parse(params[1]),
        created_at:"2026-12-20T03:00:00.000Z",updated_at:"2026-12-20T03:00:00.000Z"
      };
      stored.set(key,row);
      return {rows:[copy(row)]};
    }
    assert.match(sql, /WHERE owner_id = \$1::uuid AND product_scope = 'PRACTICE'/);
    assert.equal(params.length, 1);
    return {rows:stored.has(key)?[copy(stored.get(key))]:[]};
  }
  return {stored,calls,query};
}

test("existing DNA calculation and welcome response remain unchanged", async () => {
  const calculated = buildInvestorDNARecord(fixture);
  assert.deepEqual(calculated, {...fixture, version:"1.0.0", riskScore:56,
    riskProfile:"BALANCED", confidenceScore:100, investorType:"Balanced Builder",
    recommendedStrategy:"BALANCED Balanced Builder"});
  const legacy = await createInvestorDNA(owner,fixture);
  for (const [key,value] of Object.entries(calculated)) assert.deepEqual(legacy.dna[key],value);
  const db = fakeDatabase();
  const result = await createPersistentPracticeInvestorDNA({query:db.query}).createIfAbsent(owner,fixture);
  assert.equal(result.created,true);
  assert.deepEqual(result.wealthBlueprint,legacy.wealthBlueprint);
  assert.deepEqual(result.coachG,legacy.coachG);
});

test("fresh service instance restores same Practice DNA and does not overwrite existing record", async () => {
  const db = fakeDatabase();
  const first = await createPersistentPracticeInvestorDNA({query:db.query}).createIfAbsent(owner,fixture);
  const fresh = createPersistentPracticeInvestorDNA({query:db.query});
  const restored = await fresh.read(owner);
  assert.deepEqual(restored.dna, first.dna);
  const duplicate = await fresh.createIfAbsent(owner,{...fixture,goal:"RETIREMENT"});
  assert.equal(duplicate.created,false);
  assert.deepEqual(duplicate.dna,first.dna);
  assert.equal(db.stored.size,1);
  assert.equal("onboardingCompleted" in restored,false);
});

test("same owner REAL data and different owner Practice DNA stay isolated", async () => {
  const db = fakeDatabase();
  db.stored.set(owner+":REAL",{sentinel:"REAL_UNCHANGED"});
  const service = createPersistentPracticeInvestorDNA({query:db.query});
  assert.equal(await service.read(owner),null);
  await service.createIfAbsent(owner,fixture);
  assert.equal(await service.read(other),null);
  await service.createIfAbsent(other,{...fixture,goal:"RETIREMENT"});
  assert.equal((await service.read(owner)).dna.goal,"WEALTH_GROWTH");
  assert.equal((await service.read(other)).dna.goal,"RETIREMENT");
  assert.deepEqual(db.stored.get(owner+":REAL"),{sentinel:"REAL_UNCHANGED"});
});

test("reject forged ownership, product scope, derived fields and malformed input before querying", async () => {
  const db = fakeDatabase();
  const service = createPersistentPracticeInvestorDNA({query:db.query});
  for (const changes of [{userId:other},{owner_id:other},{product_scope:"REAL"},{productScope:"REAL"},
    {riskScore:100},{onboardingCompleted:true},{amount:0},{amount:Infinity},{amount:"10000"},{goal:""},
    {timeHorizon:null}]) {
    await assert.rejects(service.createIfAbsent(owner,{...fixture,...changes}),/DNA_/);
  }
  await assert.rejects(service.read("guest"),/DNA_AUTHENTICATED_OWNER_REQUIRED/);
  assert.equal(db.calls.length,0);
});

test("database unavailable is distinct from missing DNA; never fall back to local or in-memory data", async () => {
  const service = createPersistentPracticeInvestorDNA({query:async()=>{throw new Error("DB_UNAVAILABLE");}});
  await assert.rejects(service.read(owner),/DB_UNAVAILABLE/);
  await assert.rejects(service.createIfAbsent(owner,fixture),/DB_UNAVAILABLE/);
  const conflict = createPersistentPracticeInvestorDNA({query:async()=>({rows:[]})});
  await assert.rejects(conflict.createIfAbsent(owner,fixture),/DNA_CONFLICT_READ_UNAVAILABLE/);
});

test("reject incorrect owner/scope returned by query adapter", async () => {
  const row = {owner_id:other,product_scope:"PRACTICE"};
  const service = createPersistentPracticeInvestorDNA({query:async()=>({rows:[row]})});
  await assert.rejects(service.read(owner),/DNA_STORED_OWNER_OR_SCOPE_MISMATCH/);
  row.owner_id = owner;
  row.product_scope = "REAL";
  await assert.rejects(service.read(owner),/DNA_STORED_OWNER_OR_SCOPE_MISMATCH/);
});
