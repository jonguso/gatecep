import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {createLocalPracticeGoalsService,createPracticeGoalsHandlers,assertLocalPracticeGoalsEnabled} from
  "../../src/modules/investor-goals/localPracticeGoals.http.js";
import {classifyRealRequestPath} from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";

const owner="11111111-1111-4111-8111-111111111111", other="22222222-2222-4222-8222-222222222222";
const env={NODE_ENV:"development",UAT_RELEASE:"HOLD",PRACTICE_LOCAL_GOALS_ENABLED:"true"};
const command={id:"GOAL_GROWTH",name:"Growth",targetAmount:1250000,targetDate:"2027-03-31",expectedRevision:0};
const now="2026-12-21T12:00:00.000Z";
const lookup=async()=>[{address:"::1"}];
function db({authStatus="ACTIVE",dna=true,dbName="gatecep_trader",commitFails=false,rollbackFails=false,address="::1"}={}){
  const calls=[],rows=new Map();let readOnly="on",pending,connections=0,released;
  const row=(id,name,amount,date,revision)=>({user_id:owner,product_scope:"PRACTICE",goal_key:id,goal_name:name,
    target_amount:Number(amount).toFixed(4),target_date:date,goal_revision:revision,updated_at:now});
  const client={
    async query(sql,args){
      const q=sql.trim().replace(/\s+/g," ");calls.push({sql:q,args});
      if(q.startsWith("BEGIN")) {readOnly=q.includes("READ WRITE")?"off":"on";pending=new Map(rows);return {rows:[]};}
      if(q.startsWith("SET LOCAL"))return {rows:[]};
      if(q.startsWith("SELECT current_database"))return {rows:[{database_name:dbName,server_address:address,server_port:5432,read_only:readOnly}]};
      if(q.includes("FROM public.auth_users"))return {rows:[{owner_id:owner,role:"USER",status:authStatus}]};
      if(q.includes("FROM public.investor_dna_profiles"))return {rows:dna?[{owner_id:owner,product_scope:"PRACTICE",payload_type:"object"}]:[]};
      if(q.startsWith("SELECT")&&q.includes("FROM public.user_goals")){
        assert.deepEqual(args,[owner]);return {rows:[...pending.values()]};
      }
      if(q.startsWith("INSERT INTO public.user_goals")){
        assert.equal(readOnly,"off");assert.equal(args[1],owner);
        const [, ,id,name,amount,date]=args;
        if(pending.has(id))return {rows:[]};
        const r=row(id,name,amount,date,1);pending.set(id,r);return {rows:[r]};
      }
      if(q.startsWith("UPDATE public.user_goals")){
        assert.equal(readOnly,"off");assert.equal(args[0],owner);
        const [,id,name,amount,date,revision]=args;
        if(pending.get(id)?.goal_revision!==revision)return {rows:[]};
        const r=row(id,name,amount,date,revision+1);pending.set(id,r);return {rows:[r]};
      }
      if(q==="COMMIT"){
        if(commitFails)throw Error("private socket failure");
        rows.clear();for(const [k,v] of pending)rows.set(k,v);return {rows:[]};
      }
      if(q==="ROLLBACK"){
        if(rollbackFails)throw Error("private rollback failure");
        pending=null;return {rows:[]};
      }
      throw Error("unexpected query "+q);
    },
    release(value){released=value;}
  };
  const pool={options:{host:"::1",port:5432,database:"gatecep_trader"},async connect(){connections++;return client;}};
  return {pool,calls,rows,connections:()=>connections,released:()=>released};
}
function req(method,extras={}){
  return {method,user:{id:owner,role:"USER"},params:{userId:owner},query:{},
    ...(method==="POST"?{body:command}:{}),...extras};
}
async function invoke(handler,request){
  const out={headers:{}},res={set(k,v){out.headers[k]=v;return this;},status(n){out.status=n;return this;},
    json(x){out.body=x;return this;}};
  await handler(request,res);return out;
}

test("same authenticated Practice owner reads and saves revisioned goals through local PostgreSQL transaction boundary",async()=>{
  const f=db(), service=createLocalPracticeGoalsService({pool:f.pool,env,lookup});
  const h=createPracticeGoalsHandlers({service,env});
  const empty=await invoke(h.getPracticeGoals,req("GET"));
  assert.deepEqual(empty.body,{ok:true,ownerId:owner,productScope:"PRACTICE",goals:[]});
  assert.equal(empty.headers["Cache-Control"],"private, no-store");
  const saved=await invoke(h.postPracticeGoal,req("POST"));
  assert.equal(saved.status,200);assert.equal(saved.body.goal.revision,1);
  const later=createPracticeGoalsHandlers({service:createLocalPracticeGoalsService({pool:f.pool,env,lookup}),env});
  assert.deepEqual((await invoke(later.getPracticeGoals,req("GET"))).body.goals,[saved.body.goal]);
  const second=await invoke(later.postPracticeGoal,req("POST",{body:{...command,targetAmount:1300000,expectedRevision:1}}));
  assert.equal(second.body.goal.revision,2);
  const writes=f.calls.filter(c=>/^(INSERT|UPDATE|DELETE)/.test(c.sql));
  assert.equal(writes.length,2);
  assert.ok(writes.every(c=>c.sql.includes("public.user_goals")&&c.sql.includes("'PRACTICE'")));
  assert.ok(f.calls.some(c=>c.sql.includes("auth_users")&&c.sql.endsWith("FOR SHARE")));
  assert.ok(f.calls.some(c=>c.sql.includes("investor_dna_profiles")&&c.sql.endsWith("FOR SHARE")));
  assert.equal(f.calls.filter(c=>c.sql==="COMMIT").length,2);
});

test("missing authentication, role mismatch, foreign owner, query and wrong method never touch database",async()=>{
  const f=db(),h=createPracticeGoalsHandlers({service:createLocalPracticeGoalsService({pool:f.pool,env,lookup}),env});
  for(const [r,status] of [
    [req("GET",{user:null}),401],[req("GET",{user:{id:owner,role:"ADMIN"}}),403],
    [req("GET",{params:{userId:other}}),403],[req("GET",{query:{scope:"REAL"}}),400],
    [req("GET",{body:{targetAmount:1}}),400],[req("HEAD"),405]
  ])assert.equal((await invoke(h.getPracticeGoals,r)).status,status);
  assert.equal(f.connections(),0);
});

test("invalid amounts, foreign ownership and product fields in mutation never reach database",async()=>{
  const f=db(),h=createPracticeGoalsHandlers({service:createLocalPracticeGoalsService({pool:f.pool,env,lookup}),env});
  for(const body of [
    {...command,userId:other},{...command,productScope:"REAL"},{...command,currentAmount:1},
    {...command,targetAmount:0},{...command,targetDate:"2027-02-30"},{...command,expectedRevision:null}
  ]) assert.equal((await invoke(h.postPracticeGoal,req("POST",{body}))).status,400);
  assert.equal(f.connections(),0);
});

test("explicit local gate blocks deployed, CI, wrong database, connection string and nonlocal DNS before pool connect",async()=>{
  const f=db();
  for(const changes of [{PRACTICE_LOCAL_GOALS_ENABLED:"false"},{NODE_ENV:"production"},{UAT_RELEASE:"AUTHORIZED"},
    {CI:"true"},{RAILWAY_ENVIRONMENT:"production"},{VERCEL:"1"},{REAL_DEPLOYED_UAT_ENABLED:"true"},
    {PGHOST:"remote"},{PGDATABASE:"other"},{PGHOSTADDR:"127.0.0.1"}]){
    const service=createLocalPracticeGoalsService({pool:f.pool,env:{...env,...changes},lookup});
    await assert.rejects(service.list(owner),/LOCAL_ONLY/);
  }
  await assert.rejects(createLocalPracticeGoalsService({pool:f.pool,env,lookup:async()=>[{address:"::1"},{address:"192.0.2.1"}]}).list(owner),/LOCAL_ONLY/);
  const remote={...f.pool,options:{...f.pool.options,connectionString:"postgres://remote"}};
  assert.throws(()=>assertLocalPracticeGoalsEnabled(env,remote),/LOCAL_ONLY/);
  assert.equal(f.connections(),0);
});

test("connected identity mismatch, inactive owner and missing Practice DNA never issue goal queries",async()=>{
  for(const [config,status] of [[{dbName:"other"},503],[{address:"192.0.2.1"},503],[{authStatus:"DISABLED"},403],[{dna:false},409]]){
    const f=db(config), h=createPracticeGoalsHandlers({service:createLocalPracticeGoalsService({pool:f.pool,env,lookup}),env});
    assert.equal((await invoke(h.postPracticeGoal,req("POST"))).status,status);
    assert.ok(!f.calls.some(c=>c.sql.includes("public.user_goals")));
    assert.ok(f.calls.some(c=>c.sql==="ROLLBACK"));
    assert.equal(f.released(),undefined);
  }
});

test("stale cross-browser save returns conflict and rolls back, leaving newer goal intact",async()=>{
  const f=db(),h=createPracticeGoalsHandlers({service:createLocalPracticeGoalsService({pool:f.pool,env,lookup}),env});
  assert.equal((await invoke(h.postPracticeGoal,req("POST"))).status,200);
  const stale=await invoke(h.postPracticeGoal,req("POST",{body:{...command,targetAmount:1}}));
  assert.deepEqual(stale.body,{ok:false,code:"PRACTICE_GOAL_REVISION_CONFLICT"});
  assert.equal(stale.status,409);
  assert.equal(f.calls.filter(c=>c.sql==="COMMIT").length,1);
  assert.equal((await invoke(h.getPracticeGoals,req("GET"))).body.goals[0].targetAmount,command.targetAmount);
});

test("uncertain commit or rollback returns explicit unavailable response, discards connection, never automatically resubmits",async()=>{
  const f=db({commitFails:true}),h=createPracticeGoalsHandlers({service:createLocalPracticeGoalsService({pool:f.pool,env,lookup}),env});
  const result=await invoke(h.postPracticeGoal,req("POST"));
  assert.deepEqual(result.body,{ok:false,code:"PRACTICE_GOAL_COMMIT_UNCONFIRMED"});assert.equal(result.status,503);
  assert.equal(f.calls.filter(c=>c.sql==="COMMIT").length,1);assert.equal(f.released(),true);
  const r=db({rollbackFails:true}),rh=createPracticeGoalsHandlers({service:createLocalPracticeGoalsService({pool:r.pool,env,lookup}),env});
  assert.deepEqual((await invoke(rh.getPracticeGoals,req("GET"))).body,{ok:false,code:"PRACTICE_GOAL_ROLLBACK_UNCONFIRMED"});
  assert.equal(r.released(),true);
});

test("malformed, foreign and unavailable goal responses fail closed rather than reporting empty goals",async()=>{
  for(const result of [
    {ownerId:other,productScope:"PRACTICE",goals:[]},
    {ownerId:owner,productScope:"REAL",goals:[]},
    {ownerId:owner,productScope:"PRACTICE",goals:[{...command,revision:1,currency:"KES",priority:"MEDIUM",source:"SERVER_PRACTICE_GOALS",updatedAt:now,targetDate:"2027-02-30"}]},
    null
  ]){
    const h=createPracticeGoalsHandlers({service:{list:async()=>result,save:async()=>result},env});
    assert.deepEqual((await invoke(h.getPracticeGoals,req("GET"))).body,{ok:false,code:"PRACTICE_GOALS_UNAVAILABLE"});
  }
  const h=createPracticeGoalsHandlers({service:{list:async()=>{throw Error("private SQL detail");},save:async()=>{}},env});
  assert.deepEqual((await invoke(h.getPracticeGoals,req("GET"))).body,{ok:false,code:"PRACTICE_GOALS_UNAVAILABLE"});
});

test("actual route composition retains Practice funding and OMS routes behind USER authorization and outside REAL classification",()=>{
  const route=readFileSync(new URL("../../src/modules/investor-dna/investorDNA.routes.js",import.meta.url),"utf8");
  const controller=readFileSync(new URL("../../src/modules/investor-goals/practiceGoals.controller.js",import.meta.url),"utf8");
  for(const entry of ['router.get("/:userId/practice-goals", getPracticeGoals);','router.post("/:userId/practice-goals", postPracticeGoal);',
    'router.get("/:userId/practice-state", getPracticeState);','router.post("/:userId/practice-state/funding", postPracticeFunding);',
    'router.get("/:userId/practice-state/oms", getPracticeOms);','router.post("/:userId/practice-state/oms/command", postPracticeOmsCommand);']){
    assert.ok(route.includes(entry));
    assert.ok(route.indexOf('router.use(authRequired, requireRole("USER"));')>=0&&
      route.indexOf('router.use(authRequired, requireRole("USER"));')<route.indexOf(entry));
  }
  assert.equal(classifyRealRequestPath("/investor-dna/"+owner+"/practice-goals"),"OTHER");
  assert.match(controller,/service:createLocalPracticeGoalsService\(\{pool\}\)/);
});

test("actual UAT amount survives padded PostgreSQL RETURNING and subsequent authenticated GET",async()=>{
  const f=db(),h=createPracticeGoalsHandlers({service:createLocalPracticeGoalsService({pool:f.pool,env,lookup}),env});
  const saved=await invoke(h.postPracticeGoal,req("POST",{body:{...command,targetAmount:10000}}));
  assert.equal(saved.status,200);
  assert.equal(saved.body.goal.targetAmount,10000);
  assert.equal(saved.body.goal.revision,1);
  assert.equal(f.calls.filter(c=>c.sql==="COMMIT").length,1);
  const restored=await invoke(h.getPracticeGoals,req("GET"));
  assert.equal(restored.status,200);
  assert.deepEqual(restored.body.goals,[saved.body.goal]);
});
