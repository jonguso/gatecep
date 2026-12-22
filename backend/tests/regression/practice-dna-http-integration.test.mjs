import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import { createLocalPracticeDNAQuery, createPracticeDNAHandlers } from "../../src/modules/investor-dna/localPracticeDNA.http.js";
import { createPersistentPracticeInvestorDNA } from "../../src/modules/investor-dna/investorDNA.persistentPractice.candidate.js";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const payload = {goal:"WEALTH_GROWTH",timeHorizon:"3_5_YEARS",marketDrop:"WAIT",contribution:"MONTHLY",experience:"BEGINNER",amount:10000};
const env = {NODE_ENV:"development", UAT_RELEASE:"HOLD"};
const lookup = async () => [{address:"127.0.0.1",family:4}];
const request = (body = payload, id = owner, path = owner) => ({user:{id},params:{userId:path},body});
function response() {
  return {statusCode:200,body:null,headers:{},
    status(code){this.statusCode=code;return this;},
    json(body){this.body=body;return this;},
    set(key,value){this.headers[key]=value;return this;}};
}
function fakePool() {
  const rows = new Map();
  const pool = {
    options:{host:"localhost",port:5432,database:"gatecep_trader"},
    connections:0,releases:0,sql:[],serverAddress:"127.0.0.1",
    async connect() {
      pool.connections++;
      return {
        async query(sql,params=[]) {
          pool.sql.push({sql,params});
          if (/current_database\(\)/.test(sql)) {
            return {rows:[{database_name:"gatecep_trader",server_address:pool.serverAddress,server_port:5432}]};
          }
          assert.match(sql, /'PRACTICE'/);
          const key=params[0]+":PRACTICE";
          if (/INSERT INTO/.test(sql)) {
            if (rows.has(key)) return {rows:[]};
            const row = {owner_id:params[0],product_scope:"PRACTICE",dna_payload:JSON.parse(params[1]),
              created_at:"2026-12-20T00:00:00Z",updated_at:"2026-12-20T00:00:00Z"};
            rows.set(key,row);
            return {rows:[row]};
          }
          return {rows:rows.has(key)?[rows.get(key)]:[]};
        },
        release(){pool.releases++;}
      };
    }
  };
  return {pool,rows};
}
const build = pool => createPracticeDNAHandlers({service:createPersistentPracticeInvestorDNA({
  query:createLocalPracticeDNAQuery({pool,env,lookup})
})});

test("active HTTP handlers create and restore Practice DNA without replacing the existing record", async () => {
  const {pool,rows}=fakePool();
  rows.set(owner+":REAL",{sentinel:true});
  let handlers=build(pool);
  let res=response();
  await handlers.get(request(),res);
  assert.equal(res.statusCode,404);
  assert.equal(res.body.code,"PRACTICE_DNA_NOT_FOUND");
  res=response();
  await handlers.create(request({...payload,userId:owner}),res);
  assert.equal(res.statusCode,201);
  const first=res.body;
  assert.equal(first.created,true);
  assert.equal(first.dna.productScope,"PRACTICE");
  handlers=build(pool);
  res=response();
  await handlers.get(request(),res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body.dna,first.dna);
  res=response();
  await handlers.create(request({...payload,goal:"RETIREMENT"}),res);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.created,false);
  assert.deepEqual(res.body.dna,first.dna);
  assert.deepEqual(rows.get(owner+":REAL"),{sentinel:true});
  assert.equal(pool.connections,pool.releases);
});

test("HTTP owner checks and invalid fields fail before touching PostgreSQL", async () => {
  const {pool}=fakePool();
  const handlers=build(pool);
  const cases=[
    ["get",request(payload,owner,other),403],
    ["get",request(payload,undefined,other),403],
    ["get",{user:null,params:{userId:owner}},401],
    ["create",request({...payload,userId:other}),403],
    ["create",request({...payload,productScope:"REAL"}),400],
    ["create",request({...payload,riskScore:100}),400],
    ["create",request({...payload,amount:0}),400],
    ["create",request([]),400],
    ["update",request(payload,owner,other),403],
    ["update",request(),405]
  ];
  for (const [method,req,expected] of cases) {
    const res=response();
    await handlers[method](req,res);
    assert.equal(res.statusCode,expected);
  }
  assert.equal(pool.connections,0);
});

test("local-only activation refuses deployed, CI, nonlocal pool and DNS targets", async () => {
  const {pool}=fakePool();
  for (const changes of [{NODE_ENV:"production"},{UAT_RELEASE:"AUTHORIZED"},{CI:"true"},
      {RAILWAY_PROJECT_ID:"present"},{RAILWAY_ENVIRONMENT_ID:"present"},{VERCEL:"1"},{PGHOSTADDR:"remote"}]) {
    await assert.rejects(createLocalPracticeDNAQuery({pool,env:{...env,...changes},lookup})("SELECT 1",[]),
      /PRACTICE_DNA_LOCAL_DATABASE_REQUIRED/);
  }
  await assert.rejects(createLocalPracticeDNAQuery({pool,env,lookup:async()=>[{address:"192.0.2.1"}]})("SELECT 1",[]),
    /PRACTICE_DNA_LOCAL_DATABASE_REQUIRED/);
  for (const options of [{host:"example.invalid"},{database:"other"},{port:6432},{connectionString:"not-local"}]) {
    await assert.rejects(createLocalPracticeDNAQuery({pool:{...pool,options:{...pool.options,...options}},env,lookup})("SELECT 1",[]),
      /PRACTICE_DNA_LOCAL_DATABASE_REQUIRED/);
  }
  assert.equal(pool.connections,0);
});

test("connected database identity mismatch denies DNA before any data query", async () => {
  const {pool}=fakePool();
  pool.serverAddress="192.0.2.1";
  const res=response();
  await build(pool).create(request(),res);
  assert.equal(res.statusCode,503);
  assert.equal(res.body.code,"PRACTICE_DNA_UNAVAILABLE");
  assert.equal(pool.sql.length,1);
  assert.equal(pool.releases,1);
});

test("database errors are never reported as new investors or exposed as raw database details", async () => {
  const {pool}=fakePool();
  pool.connect=async()=>{throw Error("sensitive database details");};
  const handlers=build(pool);
  for (const method of ["get","create"]) {
    const res=response();
    await handlers[method](request(),res);
    assert.equal(res.statusCode,503);
    assert.deepEqual(res.body,{ok:false,code:"PRACTICE_DNA_UNAVAILABLE",error:"PRACTICE_DNA_UNAVAILABLE"});
  }
});

test("existing route authorization and actual controller composition remain explicit", () => {
  const route=fs.readFileSync(new URL("../../src/modules/investor-dna/investorDNA.routes.js",import.meta.url),"utf8");
  const controller=fs.readFileSync(new URL("../../src/modules/investor-dna/investorDNA.controller.js",import.meta.url),"utf8");
  assert.match(route,/router\.use\(authRequired, requireRole\("USER"\)\);/);
  assert.equal((route.match(/req\.params\.userId !== req\.user\.id/g)||[]).length,2);
  assert.match(route,/req\.body\.userId !== req\.user\.id/);
  assert.match(controller,/createPersistentPracticeInvestorDNA\(\{/);
  assert.match(controller,/query: createLocalPracticeDNAQuery\(\{pool\}\)/);
  assert.doesNotMatch(controller,/from "\.\/investorDNA\.service\.js"/);
  for (const method of ["create","get","update"]) {
    assert.ok(controller.includes("export const "+method+" = handlers."+method+";"));
  }
});
