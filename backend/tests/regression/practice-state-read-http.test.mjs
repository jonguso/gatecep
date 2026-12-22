import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import {
  createLocalPracticeAccountStateReader,createPracticeAccountStateGetHandler
} from "../../src/modules/practice-state/localPracticeAccountState.http.js";
import { practiceSnapshotDigest } from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import { classifyRealRequestPath } from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";

const owner="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
const env={NODE_ENV:"development",UAT_RELEASE:"HOLD",REAL_DEPLOYED_UAT_ENABLED:"false"};
const lookup=async()=>[{address:"::1"}];
const snapshot={
  practicePortfolio:JSON.stringify({type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",availableCash:12,
    holdings:[{symbol:"MOCK",quantity:2}],practiceRevision:13,practiceOperations:{one:{}},practiceSettlements:{one:{}}}),
  practiceSimulatedTrades:"[{}]",practiceFundingEvents:"[{}]",practiceExecutionHistory:"[{}]",
  practicePendingFundingIntent:null,practiceCorporateActionProjections:null
};
const digest=practiceSnapshotDigest(owner,snapshot);
function fakePool(){
  const f={sql:[],connections:0,release:[],identity:{database_name:"gatecep_trader",server_address:"::1",server_port:5432,read_only:"on"},
    auth:[{owner_id:owner,role:"USER",status:"ACTIVE"}],
    dna:[{owner_id:owner,product_scope:"PRACTICE",payload_type:"object"}],
    state:[{owner_id:owner,product_scope:"PRACTICE",state_revision:"1",state_origin:"LOCAL_UAT_LEGACY_BASELINE",
      snapshot_version:1,snapshot_payload:snapshot,snapshot_sha256:digest}]};
  f.pool={options:{host:"::1",port:5432,database:"gatecep_trader"},connect:async()=>{
    f.connections++;
    return {query:async(sql,params)=>{
      f.sql.push(sql);
      if(sql==="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")return {rows:[]};
      if(sql==="ROLLBACK"){if(f.failRollback)throw Error("sensitive rollback detail");return {rows:[]};}
      if(/current_database\(\)/.test(sql))return {rows:[f.identity]};
      assert.deepEqual(params,[owner]);
      if(sql.includes("FROM public.auth_users"))return {rows:f.auth};
      if(sql.includes("FROM public.investor_dna_profiles"))return {rows:f.dna};
      if(sql.includes("FROM public.practice_account_states"))return {rows:f.state};
      throw Error("unexpected SQL");
    },release:value=>f.release.push(value)};
  }};
  return f;
}
const make=(f,options={})=>createPracticeAccountStateGetHandler({
  read:createLocalPracticeAccountStateReader({pool:f.pool,env,lookup,...options})
});
function response(){
  return {statusCode:200,headers:{},body:null,
    set(k,v){this.headers[k]=v;return this;},
    status(n){this.statusCode=n;return this;},
    json(v){this.body=v;return this;}};
}
const request=(changes={})=>({method:"GET",user:{id:owner,role:"USER"},params:{userId:owner},query:{},...changes});
async function call(handler,req=request()){
  const res=response();await handler(req,res);return res;
}

test("authenticated active investor restores exact PRACTICE bundle in a rolled-back read-only transaction",async()=>{
  const f=fakePool(),res=await call(make(f));
  assert.equal(res.statusCode,200);
  assert.equal(res.body.ok,true);
  assert.equal(res.body.state.ownerId,owner);
  assert.equal(res.body.state.productScope,"PRACTICE");
  assert.equal(res.body.state.stateRevision,1);
  assert.equal(res.body.state.sha256,digest);
  assert.deepEqual(res.body.state.snapshot,snapshot);
  assert.match(res.headers["Cache-Control"],/no-store/);
  assert.equal(f.sql[0],"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  assert.equal(f.sql.at(-1),"ROLLBACK");
  assert.equal(f.sql.length,6);
  assert.ok(f.sql.slice(1,-1).every(sql=>/^SELECT /.test(sql)));
  assert.deepEqual(f.release,[undefined]);
});

test("method, missing authentication, wrong role, foreign owner and query override fail before connecting",async()=>{
  const f=fakePool(),handler=make(f);
  for(const [changes,status] of [
    [{method:"POST"},405],[{method:"PATCH"},405],[{method:"DELETE"},405],[{method:"HEAD"},405],
    [{user:null},401],[{user:{id:owner,role:"ADMIN"}},403],[{params:{userId:other}},403],
    [{query:{ownerId:other}},400]
  ])assert.equal((await call(handler,request(changes))).statusCode,status);
  assert.equal(f.connections,0);
});

test("active status and Practice DNA are confirmed from database; missing DNA is not missing portfolio",async()=>{
  const f=fakePool(),handler=make(f);
  f.auth=[{owner_id:owner,role:"USER",status:"DISABLED"}];
  let res=await call(handler);
  assert.equal(res.statusCode,403);
  assert.equal(res.body.code,"PRACTICE_STATE_ACTIVE_OWNER_REQUIRED");
  assert.ok(!f.sql.some(sql=>sql.includes("FROM public.practice_account_states")));
  f.auth=[{owner_id:owner,role:"USER",status:"ACTIVE"}];f.dna=[];
  res=await call(handler);
  assert.equal(res.statusCode,409);
  assert.equal(res.body.code,"PRACTICE_STATE_DNA_REQUIRED");
  assert.equal(f.sql.at(-1),"ROLLBACK");
  assert.ok(!f.sql.some(sql=>sql.includes("FROM public.practice_account_states")));
});

test("confirmed absent state is distinct from query failure, digest corruption or cross-owner state",async()=>{
  const f=fakePool(),handler=make(f);
  const valid=f.state[0];
  f.state=[];
  let res=await call(handler);
  assert.deepEqual(res.body,{ok:false,code:"PRACTICE_STATE_NOT_FOUND"});
  assert.equal(res.statusCode,404);
  for(const invalid of [{...valid,snapshot_sha256:"0".repeat(64)},{...valid,owner_id:other},{...valid,product_scope:"REAL"}]){
    f.state=[invalid];
    res=await call(handler);
    assert.equal(res.statusCode,503);
    assert.deepEqual(res.body,{ok:false,code:"PRACTICE_STATE_UNAVAILABLE"});
  }
  f.pool.connect=async()=>{throw Error("private database error detail");};
  res=await call(handler);
  assert.deepEqual(res.body,{ok:false,code:"PRACTICE_STATE_UNAVAILABLE"});
});

test("local development HOLD only; rejects deployment, remote pool and DNS before opening connection",async()=>{
  const f=fakePool();
  for(const changed of [
    {NODE_ENV:"production"},{UAT_RELEASE:"AUTHORIZED"},{REAL_DEPLOYED_UAT_ENABLED:"true"},
    {RAILWAY_PROJECT_ID:"x"},{RAILWAY_ENVIRONMENT_ID:"x"},{VERCEL:"1"},{CI:"true"},{PGHOSTADDR:"remote"}
  ])assert.equal((await call(make(f,{env:{...env,...changed}}))).statusCode,503);
  assert.equal((await call(make(f,{lookup:async()=>[{address:"192.0.2.1"}]}))).statusCode,503);
  for(const options of [{host:"example.invalid"},{database:"remote"},{port:6432},{connectionString:"remote"}]){
    assert.equal((await call(make(f,{pool:{...f.pool,options:{...f.pool.options,...options}}}))).statusCode,503);
  }
  assert.equal(f.connections,0);
});

test("connected identity and read-only transaction are checked before reading investor state",async()=>{
  const f=fakePool();
  for(const changed of [{server_address:"192.0.2.1"},{database_name:"other"},{read_only:"off"}]){
    f.identity={database_name:"gatecep_trader",server_address:"::1",server_port:5432,read_only:"on",...changed};
    const res=await call(make(f));
    assert.equal(res.statusCode,503);
    assert.equal(f.sql.at(-1),"ROLLBACK");
    assert.ok(!f.sql.some(sql=>sql.includes("FROM public.auth_users")));
  }
});

test("rollback failure releases suspect connection for destruction and cannot deliver snapshot",async()=>{
  const f=fakePool();f.failRollback=true;
  const res=await call(make(f));
  assert.equal(res.statusCode,503);
  assert.deepEqual(res.body,{ok:false,code:"PRACTICE_STATE_UNAVAILABLE"});
  assert.deepEqual(f.release,[true]);
});

test("actual exact route composition remains USER-protected and the existing REAL classification is unchanged",()=>{
  const route=fs.readFileSync(new URL("../../src/modules/investor-dna/investorDNA.routes.js",import.meta.url),"utf8");
  const controller=fs.readFileSync(new URL("../../src/modules/practice-state/practiceAccountState.controller.js",import.meta.url),"utf8");
  const server=fs.readFileSync(new URL("../../src/server.js",import.meta.url),"utf8");
  assert.ok(route.indexOf('router.use(authRequired, requireRole("USER"));')<route.indexOf('router.get("/:userId/practice-state", getPracticeState);'));
  assert.match(route,/router\.get\("\/:userId\/practice-state", getPracticeState\);/);
  assert.match(route,/import \{ getPracticeState \} from "\.\.\/practice-state\/practiceAccountState\.controller\.js";/);
  assert.doesNotMatch(route,/router\.(?:post|put|patch|delete)\("\/:userId\/practice-state"/);
  assert.match(controller,/read:createLocalPracticeAccountStateReader\(\{pool\}\)/);
  assert.match(server,/app\.use\("\/investor-dna", investorDNARoutes\);/);
  assert.equal(classifyRealRequestPath("/investor-dna/"+owner+"/practice-state"),"OTHER");
  assert.equal(classifyRealRequestPath("/user-portfolio"),"REAL");
  assert.equal(classifyRealRequestPath("/transactions/history"),"REAL");
});
