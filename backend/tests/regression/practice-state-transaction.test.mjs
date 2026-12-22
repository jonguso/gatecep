import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import {createLocalPracticeStateTransaction} from "../../src/modules/practice-state/localPracticeStateTransaction.candidate.js";
import {practiceSnapshotDigest} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";

const owner="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
const env={NODE_ENV:"development",UAT_RELEASE:"HOLD",REAL_DEPLOYED_UAT_ENABLED:"false",PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"true"};
const snapshot={
  practicePortfolio:JSON.stringify({id:"PRACTICE-PORTFOLIO",ownerId:owner,productScope:"PRACTICE",
    type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",availableCash:200,
    holdings:[{symbol:"MOCK",quantity:2}],practiceRevision:13,
    practiceOperations:{old:{operationId:"old",amount:50}},practiceSettlements:{settled:{quantity:2}}}),
  practiceSimulatedTrades:'[{"id":"trade"}]',
  practiceFundingEvents:'[{"id":"fund"}]',
  practiceExecutionHistory:'{"order":{"status":"COMPLETED"}}',
  practicePendingFundingIntent:null,practiceCorporateActionProjections:null
};
const row={
  owner_id:owner,product_scope:"PRACTICE",state_revision:"1",state_origin:"LOCAL_UAT_LEGACY_BASELINE",
  snapshot_version:1,snapshot_payload:snapshot,snapshot_sha256:practiceSnapshotDigest(owner,snapshot)
};
const request={ownerId:owner,expectedRevision:1,expectedSha256:row.snapshot_sha256};
const deposit=({snapshot})=>({...snapshot,
  practicePortfolio:JSON.stringify({...JSON.parse(snapshot.practicePortfolio),availableCash:225,practiceRevision:14}),
  practiceFundingEvents:'[{"id":"new-fund"},{"id":"fund"}]'
});
function fixture(){
  const f={row:structuredClone(row),sql:[],connects:0,release:[],updates:0,commits:0,rollbacks:0,
    identity:{database_name:"gatecep_trader",server_address:"::1",server_port:5432,read_only:"off"},
    auth:[{owner_id:owner,role:"USER",status:"ACTIVE"}],
    dna:[{owner_id:owner,product_scope:"PRACTICE",payload_type:"object"}]};
  let lock=Promise.resolve();
  f.pool={options:{host:"::1",port:5432,database:"gatecep_trader"},connect:async()=>{
    f.connects++;
    let pending,unlock;
    const releaseLock=()=>{if(unlock){unlock();unlock=undefined;}};
    return {query:async(sql,params)=>{
      f.sql.push({sql,params});
      if(sql==="BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE" || sql.startsWith("SET LOCAL "))return {rows:[]};
      if(sql.includes("current_database()"))return {rows:[f.identity]};
      if(sql.includes("FROM public.auth_users"))return {rows:f.auth};
      if(sql.includes("FROM public.investor_dna_profiles"))return {rows:f.dna};
      if(sql.startsWith("SELECT") && sql.endsWith(" FOR UPDATE")){
        const prev=lock; lock=new Promise(resolve=>{unlock=resolve;});await prev;
        assert.deepEqual(params,[owner]);
        return {rows:f.row?[structuredClone(f.row)]:[]};
      }
      if(sql.startsWith("UPDATE public.practice_account_states")){
        f.updates++;
        assert.ok(sql.includes("product_scope='PRACTICE'"));
        assert.ok(sql.includes("state_revision=$2::bigint AND snapshot_sha256=$3"));
        assert.deepEqual(params.slice(0,3),[owner,Number(f.row.state_revision),f.row.snapshot_sha256]);
        if(f.updateFailure)throw Error("mock write failure");
        if(f.noUpdate)return {rows:[]};
        pending={...f.row,state_revision:String(Number(f.row.state_revision)+1),
          snapshot_payload:JSON.parse(params[3]),snapshot_sha256:params[4]};
        return {rows:[f.corruptResult?{...pending,owner_id:other}:structuredClone(pending)]};
      }
      if(sql==="COMMIT"){
        f.commits++;if(pending)f.row=pending;pending=undefined;releaseLock();
        if(f.lostCommit)throw Error("mock lost commit response");
        return {rows:[]};
      }
      if(sql==="ROLLBACK"){
        f.rollbacks++;pending=undefined;releaseLock();
        if(f.badRollback)throw Error("mock rollback failure");
        return {rows:[]};
      }
      throw Error("unexpected query "+sql);
    },release:destroy=>{f.release.push(destroy);releaseLock();}};
  }};
  return f;
}
const create=(f,overrides={})=>createLocalPracticeStateTransaction({
  pool:f.pool,env:{...env},lookup:async()=>[{address:"::1"}],...overrides
});

test("trusted calculation atomically advances exact PRACTICE snapshot and server revision",async()=>{
  const f=fixture(),run=create(f);
  const result=await run(request,current=>{
    assert.equal(current.ownerId,owner);
    assert.equal(current.productScope,"PRACTICE");
    assert.ok(Object.isFrozen(current.snapshot));
    return deposit(current);
  });
  assert.equal(result.changed,true);
  assert.equal(result.state.stateRevision,2);
  assert.equal(result.state.sha256,practiceSnapshotDigest(owner,result.state.snapshot));
  assert.equal(JSON.parse(result.state.snapshot.practicePortfolio).practiceRevision,14);
  assert.deepEqual(result.state.snapshot,f.row.snapshot_payload);
  assert.equal(f.sql[0].sql,"BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE");
  assert.ok(f.sql.some(q=>q.sql.includes("FROM public.auth_users")&&q.sql.endsWith("FOR SHARE")));
  assert.ok(f.sql.some(q=>q.sql.includes("FROM public.investor_dna_profiles")&&q.sql.endsWith("FOR SHARE")));
  assert.ok(f.sql.some(q=>q.sql.includes("FROM public.practice_account_states")&&q.sql.endsWith("FOR UPDATE")));
  assert.equal(f.sql.at(-1).sql,"COMMIT");
  assert.equal(f.updates,1);assert.equal(f.commits,1);assert.equal(f.rollbacks,0);
  assert.deepEqual(f.release,[undefined]);
});

test("same expected revision concurrent operations serialize and only one commits",async()=>{
  const f=fixture(),run=create(f);
  let called=0;
  const calculate=current=>{called++;return deposit(current);};
  const answers=await Promise.allSettled([run(request,calculate),run(request,calculate)]);
  assert.equal(answers.filter(a=>a.status==="fulfilled").length,1);
  const rejection=answers.find(a=>a.status==="rejected");
  assert.equal(rejection.reason.code,"PRACTICE_STATE_STALE_REVISION");
  assert.equal(called,1);assert.equal(f.updates,1);assert.equal(f.commits,1);assert.equal(f.rollbacks,1);
  assert.equal(f.row.state_revision,"2");
});

test("digest mismatch and stale revision stop before trusted calculation or writes",async()=>{
  const f=fixture(),run=create(f);
  for(const override of [{expectedRevision:2},{expectedSha256:"0".repeat(64)}]){
    await assert.rejects(run({...request,...override},()=>assert.fail("called")),/PRACTICE_STATE_STALE_REVISION/);
  }
  assert.equal(f.updates,0);assert.equal(f.rollbacks,2);
});

test("no-op rolls back without advancing revision and missing account never creates state",async()=>{
  const f=fixture(),run=create(f);
  const result=await run(request,current=>current.snapshot);
  assert.equal(result.changed,false);assert.equal(result.state.stateRevision,1);
  assert.equal(f.updates,0);assert.equal(f.commits,0);assert.equal(f.rollbacks,1);
  f.row=null;
  await assert.rejects(run(request,()=>assert.fail("called")),/PRACTICE_STATE_NOT_FOUND/);
  assert.equal(f.updates,0);assert.equal(f.rollbacks,2);
});

test("history-only persistence advances server revision without changing portfolio revision",async()=>{
  const f=fixture(),run=create(f);
  const result=await run(request,current=>({...current.snapshot,
    practiceExecutionHistory:'{"order":{"status":"COMPLETED"},"second":{"status":"COMPLETED"}}'}));
  assert.equal(result.state.stateRevision,2);
  assert.equal(result.state.snapshot.practicePortfolio,snapshot.practicePortfolio);
});

test("invalid owner, revision, digest or absent trusted calculator fails before connection",async()=>{
  const f=fixture(),run=create(f);
  for(const override of [{ownerId:"guest"},{expectedRevision:0},{expectedSha256:"bad"}]){
    await assert.rejects(run({...request,...override},deposit),/PRACTICE_STATE_/);
  }
  await assert.rejects(run(request,null),/PRACTICE_STATE_MUTATION_CONTRACT_REQUIRED/);
  assert.equal(f.connects,0);
});

test("local opt-in, deployed environments and nonlocal connection targets deny before connecting",async()=>{
  const f=fixture();
  for(const changed of [{PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"false"},{NODE_ENV:"production"},{UAT_RELEASE:"AUTHORIZED"},
    {REAL_DEPLOYED_UAT_ENABLED:"true"},{RAILWAY_PROJECT_ID:"x"},{RAILWAY_ENVIRONMENT:"x"},
    {VERCEL:"1"},{CI:"true"},{PGHOSTADDR:"remote"}]){
    await assert.rejects(create(f,{env:{...env,...changed}})(request,deposit),/PRACTICE_STATE_MUTATION_LOCAL_ONLY/);
  }
  for(const changed of [{host:"example.invalid"},{database:"other"},{port:6432},{connectionString:"remote"}]){
    await assert.rejects(create(f,{pool:{...f.pool,options:{...f.pool.options,...changed}}})(request,deposit),
      /PRACTICE_STATE_MUTATION_LOCAL_ONLY/);
  }
  await assert.rejects(create(f,{lookup:async()=>[{address:"::1"},{address:"192.0.2.1"}]})(request,deposit),
    /PRACTICE_STATE_MUTATION_LOCAL_ONLY/);
  assert.equal(f.connects,0);
});

test("connected database identity, inactive owner, foreign scope, and corrupt stored digest deny before update",async()=>{
  for(const mutate of [
    f=>{f.identity.server_address="192.0.2.1";},
    f=>{f.identity.read_only="on";},
    f=>{f.auth[0].status="DISABLED";},
    f=>{f.auth[0].owner_id=other;},
    f=>{f.dna[0].product_scope="REAL";},
    f=>{f.row.snapshot_sha256="0".repeat(64);}
  ]){
    const f=fixture();mutate(f);
    await assert.rejects(create(f)(request,()=>assert.fail("called")),/PRACTICE_STATE_/);
    assert.equal(f.updates,0);assert.equal(f.rollbacks,1);
  }
});

test("wrong scope, owner, marker removal, revision rollback and evidence deletion never reach UPDATE",async()=>{
  const p=JSON.parse(snapshot.practicePortfolio);
  for(const changed of [
    {practicePortfolio:JSON.stringify({...p,productScope:"REAL",practiceRevision:14})},
    {practicePortfolio:JSON.stringify({...p,ownerId:other,practiceRevision:14})},
    {practicePortfolio:JSON.stringify({...p,availableCash:3})},
    {practicePortfolio:JSON.stringify({...p,practiceRevision:12})},
    {practicePortfolio:JSON.stringify({...p,practiceRevision:14,practiceOperations:{}})},
    {practicePortfolio:JSON.stringify({...p,practiceRevision:14,practiceSettlements:{settled:{quantity:8}}})},
    {practiceFundingEvents:"[]"},
    {practiceSimulatedTrades:null},
    {practiceExecutionHistory:"{}"},
    {practicePendingFundingIntent:'{"pending":true}'}
  ]){
    const f=fixture();await assert.rejects(create(f)(request,({snapshot})=>({...snapshot,...changed})),/PRACTICE_STATE_/);
    assert.equal(f.updates,0);assert.equal(f.rollbacks,1);assert.deepEqual(f.row,row);
  }
});

test("calculation, CAS, corrupted result and SQL failures roll back without committing",async()=>{
  for(const [flag,expected] of [["updateFailure",/mock write failure/],["noUpdate",/STALE_REVISION/],["corruptResult",/RESULT_INVALID/]]){
    const f=fixture();f[flag]=true;
    await assert.rejects(create(f)(request,deposit),expected);
    assert.equal(f.commits,0);assert.equal(f.rollbacks,1);assert.deepEqual(f.row,row);
  }
  const f=fixture();
  await assert.rejects(create(f)(request,()=>{throw Error("mock domain calculation failure");}),/mock domain calculation failure/);
  assert.equal(f.updates,0);assert.equal(f.rollbacks,1);
});

test("lost commit response is not success and stale retry cannot double-apply",async()=>{
  const f=fixture(),run=create(f);f.lostCommit=true;
  await assert.rejects(run(request,deposit),/PRACTICE_STATE_COMMIT_UNCONFIRMED/);
  assert.equal(f.row.state_revision,"2");assert.equal(f.rollbacks,0);
  assert.deepEqual(f.release,[true]);
  await assert.rejects(run(request,()=>assert.fail("duplicate application")),/PRACTICE_STATE_STALE_REVISION/);
  assert.equal(f.updates,1);assert.equal(f.commits,1);
});

test("rollback failure destroys connection and reports unconfirmed outcome",async()=>{
  const f=fixture();f.badRollback=true;
  await assert.rejects(create(f)(request,current=>current.snapshot),/PRACTICE_STATE_ROLLBACK_UNCONFIRMED/);
  assert.deepEqual(f.release,[true]);assert.equal(f.updates,0);
});

test("activation interlock is rechecked after calculation and before any write",async()=>{
  const f=fixture(),runtimeEnv={...env},run=create(f,{env:runtimeEnv});
  await assert.rejects(run(request,current=>{
    runtimeEnv.UAT_RELEASE="AUTHORIZED";return deposit(current);
  }),/PRACTICE_STATE_MUTATION_LOCAL_ONLY/);
  assert.equal(f.updates,0);assert.equal(f.rollbacks,1);
});

test("candidate is not mounted as an HTTP route and existing REAL behavior stays outside scope",()=>{
  const route=fs.readFileSync(new URL("../../src/modules/investor-dna/investorDNA.routes.js",import.meta.url),"utf8");
  assert.match(route,/router\.get\("\/:userId\/practice-state", getPracticeState\);/);
  assert.doesNotMatch(route,/router\.(?:post|put|patch|delete)\("\/:userId\/practice-state"/);
  assert.doesNotMatch(route,/localPracticeStateTransaction/);
});
