import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  commercialPlanExpiry, COMMERCIAL_PLAN_MONTHS, validateAdminExpiryUpdate
} from "../../src/modules/auth/realSubscriptionExpiryPolicy.p9h29f.candidate.js";
import { createRealSubscriptionAdmin } from "../../src/modules/auth/realSubscriptionAdmin.p9h29f.candidate.js";
import { createRealSubscriptionPostgresCandidate } from "../../src/modules/auth/realSubscriptionAdmin.postgres.p9h29f.candidate.js";
import { createOperationIdentity } from "../../src/modules/auth/realSubscriptionOperationIdentity.p9h29f.candidate.js";

const now = "2028-01-31T13:14:15.123Z";
const actor = {id:"11111111-1111-4111-8111-111111111111",role:"ADMIN",status:"ACTIVE"};
const target = {id:"22222222-2222-4222-8222-222222222222",role:"USER",status:"ACTIVE"};
const request = {actor,targetUserId:target.id,reason:"Commercial term UAT only"};
const canonical = {
  MONTHLY:"2028-02-29T13:14:15.123Z",
  QUARTERLY:"2028-04-30T13:14:15.123Z",
  SEMIANNUAL:"2028-07-31T13:14:15.123Z",
  ANNUAL:"2029-01-31T13:14:15.123Z",
  THREE_YEAR:"2031-01-31T13:14:15.123Z"
};
function row(plan_code, starts_at, expires_at, more = {}) {
  return {
    user_id:target.id,product_scope:"REAL_INVESTOR",status:"ACTIVE",
    authorization_source:"ADMIN_UAT",version:7,starts_at,expires_at,revoked_at:null,
    plan_code,...more
  };
}
const previous = row("MONTHLY","2028-01-01T13:14:15.123Z","2028-02-01T13:14:15.123Z");
const expired = row("MONTHLY","2027-12-01T13:14:15.123Z","2028-01-01T13:14:15.123Z");
const legacy = row(null,"2028-01-15T13:14:15.123Z","2028-02-10T13:14:15.123Z");

function fixture(initial = null, failAudit = false, principal = actor) {
  let current = initial, pending = null, audit;
  const events = [];
  const client = {
    async query(sql, args = []) {
      const q=sql.replace(/\s+/g," ").trim();
      if (q === "BEGIN") { pending=null; return {rows:[]}; }
      if (q.startsWith("SET LOCAL ")) return {rows:[]};
      if (q.startsWith("SELECT id, role, status")) {
        assert([actor.id,target.id].includes(args[0]));
        return {rows:[args[0]===actor.id?principal:target]};
      }
      if (q.startsWith("SELECT user_id, product_scope")) {
        assert.match(q,/revoked_at, plan_code/);
        assert.deepEqual(args,[target.id,"REAL_INVESTOR"]);
        return {rows:current?[current]:[]};
      }
      if (q.startsWith("INSERT INTO public.real_subscription_entitlements")) {
        assert.match(q,/revoked_at, plan_code\) VALUES \(\$1,\$2,\$3,\$4,\$5,\$6,\$7,\$8,\$9\)/);
        assert.equal(args[3],"ADMIN_UAT");
        assert.equal(args[4],1);
        pending=row(args[8],args[5].toISOString(),args[6].toISOString(),
          {status:args[2],version:args[4],revoked_at:args[7]});
        events.push("SAVE"); return {rowCount:1};
      }
      if (q.startsWith("UPDATE public.real_subscription_entitlements")) {
        assert.match(q,/starts_at = \$9, plan_code = \$10/);
        assert.equal(args[6], current.version);
        assert.equal(args[3], current.version+1);
        pending=row(args[9],args[8].toISOString(),args[7].toISOString(),
          {status:args[2],version:args[3],revoked_at:args[4]});
        events.push("SAVE"); return {rowCount:1};
      }
      if (q.startsWith("UPDATE public.auth_real_grants")) {
        assert.deepEqual(args.slice(0,2),[target.id,"REAL_INVESTOR"]);
        events.push("REVOKE"); return {rowCount:1};
      }
      if (q==="COMMIT") {current=pending;pending=null;events.push("COMMIT");return {rows:[]};}
      if (q==="ROLLBACK") {pending=null;events.push("ROLLBACK");return {rows:[]};}
      assert.fail("Unexpected mocked SQL: "+q);
    },
    release(){events.push("RELEASE");}
  };
  const adapter=createRealSubscriptionPostgresCandidate({
    pool:{async connect(){return client;}},
    clock:()=>Date.parse(now),
    appendAudit:async(event,db)=>{
      assert.equal(db,client);
      audit=event;events.push("AUDIT");
      if(failAudit)throw Error("MOCK_AUDIT_FAILURE");
      return {id:"33333333-3333-4333-8333-333333333333",...event};
    }
  });
  return {adapter,service:createRealSubscriptionAdmin({adapter,clock:()=>new Date(now)}),
    events,get current(){return current;},get audit(){return audit;}};
}
const committed=["SAVE","REVOKE","AUDIT","COMMIT","RELEASE"];
const rolledBack=["ROLLBACK","RELEASE"];

test("all five commercial terms use UTC calendar months with month-end and leap-year clamping",()=>{
  assert.deepEqual(COMMERCIAL_PLAN_MONTHS,{MONTHLY:1,QUARTERLY:3,SEMIANNUAL:6,ANNUAL:12,THREE_YEAR:36});
  for(const [plan,expiry] of Object.entries(canonical)) assert.equal(commercialPlanExpiry(now,plan),expiry);
  assert.equal(commercialPlanExpiry("2028-02-29T01:02:03.456Z","ANNUAL"),"2029-02-28T01:02:03.456Z");
  assert.equal(commercialPlanExpiry("2028-02-29T01:02:03.456Z","THREE_YEAR"),"2031-02-28T01:02:03.456Z");
  assert.equal(commercialPlanExpiry("2027-01-31T01:02:03.456Z","MONTHLY"),"2027-02-28T01:02:03.456Z");
  assert.throws(()=>commercialPlanExpiry(now,"TRIAL"),{code:"REAL_ADMIN_PLAN_INVALID"});
});

test("five commercial activations persist exact plan and term with ADMIN_UAT, audit, grant revocation, version one",async()=>{
  for(const [plan,expiry] of Object.entries(canonical)){
    const f=fixture();
    const result=await f.service.activate({...request,planCode:plan});
    assert.equal(result.version,1);
    assert.equal(f.current.plan_code,plan);
    assert.equal(f.current.authorization_source,"ADMIN_UAT");
    assert.equal(f.current.starts_at,now);
    assert.equal(f.current.expires_at,expiry);
    assert.equal(f.audit.beforeState,null);
    assert.equal(f.audit.afterState.planCode,plan);
    assert.equal(f.audit.afterState.authorizationSource,"ADMIN_UAT");
    assert.equal(f.audit.afterState.expiresAt,Date.parse(expiry));
    assert.deepEqual(f.events,committed);
  }
});

test("explicit and legacy trial requests retain strict 30-day cap without commercial fallback",async()=>{
  for(const planCode of [undefined,"TRIAL"]){
    const f=fixture();
    await f.service.activate({...request,planCode,expiresAt:"2028-03-01T13:14:15.123Z"});
    assert.equal(f.current.plan_code,"TRIAL");
    const denied=fixture();
    await assert.rejects(denied.service.activate({...request,planCode,expiresAt:"2028-03-01T13:14:15.124Z"}),{code:"REAL_ADMIN_EXPIRY_WINDOW_EXCEEDED"});
    assert.equal(denied.current,null);
    assert.deepEqual(denied.events,rolledBack);
  }
});

test("unknown, null, numeric and client-selected commercial expiries cannot activate",async()=>{
  for(const planCode of ["YEARLY","monthly","__proto__",null,36]){
    const f=fixture();
    await assert.rejects(f.service.activate({...request,planCode}),{code:"REAL_ADMIN_PLAN_INVALID"});
    assert.equal(f.current,null);assert.deepEqual(f.events,[]);
  }
  for(const expiresAt of [canonical.MONTHLY,null,"",canonical.THREE_YEAR]){
    const f=fixture();
    await assert.rejects(f.service.activate({...request,planCode:"MONTHLY",expiresAt}),{code:"REAL_ADMIN_PLAN_EXPIRY_FORBIDDEN"});
    assert.equal(f.current,null);
  }
});

test("expired commercial renewal starts from server now, retains authority, retry does not extend again",async()=>{
  const f=fixture(expired);
  await f.service.updateExpiry({...request,planCode:"MONTHLY"});
  assert.equal(f.current.starts_at,now);
  assert.equal(f.current.expires_at,canonical.MONTHLY);
  assert.equal(f.current.version,8);
  assert.equal(f.audit.beforeState.planCode,"MONTHLY");
  assert.equal(f.audit.afterState.planCode,"MONTHLY");
  await assert.rejects(f.service.updateExpiry({...request,planCode:"MONTHLY"}),{code:"REAL_ADMIN_EXPIRY_UNCHANGED"});
  assert.equal(f.current.version,8);
  assert.deepEqual(f.events,[...committed,...rolledBack]);
});

test("active term upgrade is anchored to original start, not appended to expiry",async()=>{
  const f=fixture(previous);
  await f.service.updateExpiry({...request,planCode:"ANNUAL"});
  assert.equal(f.current.starts_at,previous.starts_at);
  assert.equal(f.current.expires_at,"2029-01-01T13:14:15.123Z");
  assert.equal(f.current.plan_code,"ANNUAL");
  assert.equal(f.audit.beforeState.planCode,"MONTHLY");
  assert.equal(f.audit.afterState.planCode,"ANNUAL");
  await assert.rejects(f.service.updateExpiry({...request,planCode:"MONTHLY"}),{code:"REAL_ADMIN_PLAN_TRANSITION_INVALID"});
  assert.equal(f.current.version,8);
  assert.deepEqual(f.events,[...committed,...rolledBack]);
});

test("legacy short ADMIN_UAT record can change term; longer unknown legacy and commercial-to-trial are denied",async()=>{
  const f=fixture(legacy);
  await f.service.updateExpiry({...request,planCode:"QUARTERLY"});
  assert.equal(f.current.starts_at,legacy.starts_at);
  assert.equal(f.current.expires_at,"2028-04-15T13:14:15.123Z");
  assert.equal(f.audit.beforeState.planCode,null);
  const unknown=fixture({...legacy,expires_at:"2028-05-15T13:14:15.123Z"});
  await assert.rejects(unknown.service.updateExpiry({...request,planCode:"ANNUAL"}),{code:"REAL_ADMIN_EXPIRY_TARGET_INELIGIBLE"});
  const commercial=fixture(previous);
  await assert.rejects(commercial.service.updateExpiry({...request,expiresAt:"2028-02-01T00:00:00.000Z"}),{code:"REAL_ADMIN_PLAN_TRANSITION_INVALID"});
  assert.deepEqual(commercial.events,rolledBack);
});

test("untrusted actor, persisted non-admin, verified payment, suspended and cancelled entitlements cannot be edited",async()=>{
  const f=fixture();
  await assert.rejects(f.service.activate({...request,actor:{...actor,role:"USER"},planCode:"MONTHLY"}),{code:"REAL_ADMIN_REQUIRED"});
  assert.deepEqual(f.events,[]);
  const denied=fixture(null,false,{...actor,role:"USER"});
  await assert.rejects(denied.service.activate({...request,planCode:"MONTHLY"}),{code:"PERSISTED_ADMIN_REQUIRED"});
  assert.deepEqual(denied.events,rolledBack);
  for(const before of [
    {...previous,authorization_source:"VERIFIED_PAYMENT"},
    {...previous,status:"SUSPENDED"},
    {...previous,status:"CANCELLED"}
  ]){
    const blocked=fixture(before);
    await assert.rejects(blocked.service.updateExpiry({...request,planCode:"THREE_YEAR"}));
    assert.equal(blocked.current,before);
    assert.deepEqual(blocked.events,rolledBack);
  }
});

test("persistence rejects commercial expiry, plan or start inconsistent with the locked request",async()=>{
  for(const invalid of [
    {planCode:"MONTHLY",expiresAt:canonical.THREE_YEAR},
    {planCode:"THREE_YEAR",expiresAt:canonical.THREE_YEAR},
    {planCode:"MONTHLY",expiresAt:canonical.MONTHLY,startsAt:"2028-01-31T13:14:14.123Z"}
  ]){
    const f=fixture();
    const operationIdentity=createOperationIdentity({actorUserId:actor.id,targetUserId:target.id,
      action:"ACTIVATE",reason:request.reason,planCode:"MONTHLY"});
    await assert.rejects(f.adapter.transaction(async tx=>{
      await tx.authorizeAdmin(actor.id);await tx.lockTargetUser(target.id);
      await tx.lockEntitlement(target.id,"REAL_INVESTOR");
      await tx.saveEntitlement({userId:target.id,productScope:"REAL_INVESTOR",status:"ACTIVE",version:1,
        startsAt:now,expiresAt:canonical.MONTHLY,revokedAt:null,...invalid});
    },{now,operationIdentity}));
    assert.equal(f.current,null);assert.deepEqual(f.events,rolledBack);
  }
});

test("commercial audit failure rolls back plan, expiry and grant transaction; suspend/revoke preserve stored plan",async()=>{
  const broken=fixture(previous,true);
  await assert.rejects(broken.service.updateExpiry({...request,planCode:"ANNUAL"}),/MOCK_AUDIT_FAILURE/);
  assert.equal(broken.current,previous);
  assert.deepEqual(broken.events,["SAVE","REVOKE","AUDIT","ROLLBACK","RELEASE"]);
  for(const action of ["suspend","revoke"]){
    const f=fixture(previous);
    await f.service[action](request);
    assert.equal(f.current.plan_code,"MONTHLY");
    assert.equal(f.current.expires_at,previous.expires_at);
    assert.equal(f.current.starts_at,previous.starts_at);
    assert.equal(f.audit.afterState.planCode,"MONTHLY");
    assert.deepEqual(f.events,committed);
  }
});

test("server-generated operation fingerprint binds explicit plan without altering legacy input shape",()=>{
  const input={actorUserId:actor.id,targetUserId:target.id,action:"ACTIVATE",reason:request.reason};
  const options={generateId:()=>"33333333-3333-4333-8333-333333333333"};
  const a=createOperationIdentity({...input,planCode:"MONTHLY"},options);
  const b=createOperationIdentity({...input,planCode:"ANNUAL"},options);
  assert.notEqual(a.requestFingerprint,b.requestFingerprint);
  assert.equal(a.request.planCode,"MONTHLY");
  assert.equal(a.request.expiresAt,null);
  const legacy=createOperationIdentity({...input,expiresAt:canonical.MONTHLY},options);
  assert.equal(Object.hasOwn(legacy.request,"planCode"),false);
  assert.throws(()=>createOperationIdentity({...input,planCode:"MONTHLY",operationId:options.generateId()},options),{code:"CLIENT_OPERATION_ID_FORBIDDEN"});
});

// Execute the real HTTP handler with a minimal isolated Router collector.
// No network server, authentication secret, database, or provider is contacted.
const authRoot=new URL("../../src/modules/auth/",import.meta.url);
const mobileRoot=new URL("../../../mobile/src/features/admin/",import.meta.url);
const policyUrl=new URL("realSubscriptionExpiryPolicy.p9h29f.candidate.js",authRoot).href;
const inlineImport=async(source)=>import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
async function isolatedRouter(file){
  let source=readFileSync(new URL(file,authRoot),"utf8");
  const anchor='import express from "express";';
  assert.equal(source.split(anchor).length,2);
  source=source.replace(anchor,`const express={Router:()=>({
    handlers:{},post(path,...fn){this.handlers[path]=fn.at(-1)},get(path,...fn){this.handlers[path]=fn.at(-1)}
  })};`);
  source=source.replace('"./realSubscriptionExpiryPolicy.p9h29f.candidate.js"',JSON.stringify(policyUrl));
  return inlineImport(source);
}
async function routeResult(handler, req){
  let code,body;
  const res={set(){},status(x){code=x;return this;},json(x){body=x;return this;}};
  await handler(req,res);
  return {code,body};
}
const middleware=()=>{};
async function adminApi(){
  const source=readFileSync(new URL("api/realSubscriptionAdminApi.p9h29f.js",mobileRoot),"utf8");
  const anchor='import { API_URL } from "../../../config/apiConfig";';
  assert.equal(source.split(anchor).length,2);
  return inlineImport(source.replace(anchor,'const API_URL="https://gatecep.invalid";'));
}

test("frontend commercial plan request reaches real admin HTTP, service, locked adapter and audit without arbitrary expiry",async()=>{
  const f=fixture();
  const {createRealSubscriptionAdminHttpRouter}=await isolatedRouter("realSubscriptionAdmin.http.p9h29f.candidate.js");
  const router=createRealSubscriptionAdminHttpRouter({service:f.service,authRequired:middleware,requireAdmin:middleware});
  const {mutateAdminRealSubscription,REAL_SUBSCRIPTION_PLAN_LABELS}=await adminApi();
  assert.deepEqual(Object.keys(REAL_SUBSCRIPTION_PLAN_LABELS),["TRIAL",...Object.keys(COMMERCIAL_PLAN_MONTHS)]);
  const oldFetch=globalThis.fetch;
  try{
    globalThis.fetch=async(url,opts)=>{
      assert.equal(url,"https://gatecep.invalid/admin/real-subscriptions/activate");
      assert.deepEqual(JSON.parse(opts.body),{targetUserId:target.id,reason:request.reason,planCode:"THREE_YEAR"});
      const result=await routeResult(router.handlers["/activate"],{user:actor,body:JSON.parse(opts.body)});
      return {ok:result.code===200,status:result.code,json:async()=>result.body};
    };
    await mutateAdminRealSubscription({accessToken:"mock",targetUserId:target.id,action:"activate",reason:request.reason,planCode:"THREE_YEAR"});
    assert.equal(f.current.expires_at,canonical.THREE_YEAR);
    assert.equal(f.current.plan_code,"THREE_YEAR");
    assert.equal(f.current.authorization_source,"ADMIN_UAT");
    await assert.rejects(mutateAdminRealSubscription({accessToken:"mock",targetUserId:target.id,action:"activate",reason:request.reason,planCode:"MONTHLY",expiresAt:canonical.THREE_YEAR}),/ADMIN_SUBSCRIPTION_PLAN_EXPIRY_FORBIDDEN/);
  }finally{globalThis.fetch=oldFetch;}
});

test("HTTP rejects payment authority, custom commercial dates, prices and nonadmin access before saving",async()=>{
  const f=fixture();
  const {createRealSubscriptionAdminHttpRouter}=await isolatedRouter("realSubscriptionAdmin.http.p9h29f.candidate.js");
  const router=createRealSubscriptionAdminHttpRouter({service:f.service,authRequired:middleware,requireAdmin:middleware});
  const body={targetUserId:target.id,reason:request.reason,planCode:"MONTHLY"};
  for(const extra of [
    {authorizationSource:"VERIFIED_PAYMENT"},{price:1},{discount:99},{expiresAt:canonical.THREE_YEAR},
    {planCode:"UNKNOWN"},{planCode:null},{operationId:"forged"},{startsAt:now}
  ]){
    const r=await routeResult(router.handlers["/activate"],{user:actor,body:{...body,...extra}});
    assert.equal(r.code,400);
  }
  const denied=await routeResult(router.handlers["/activate"],{user:{...actor,role:"USER"},body});
  assert.equal(denied.code,403);
  assert.equal(f.current,null);assert.deepEqual(f.events,[]);
});

test("admin status re-reads persisted plan and source; legacy record remains unclassified, none and cancelled render safely",async()=>{
  const {createRealSubscriptionAdminStatusRouter}=await isolatedRouter("realSubscriptionAdminStatus.p9h29f.candidate.js");
  const {loadAdminRealSubscription}=await adminApi();
  let current=previous;
  const router=createRealSubscriptionAdminStatusRouter({
    pool:{async query(sql,args){
      if(sql.includes("FROM public.auth_users"))return {rows:[target]};
      assert.match(sql,/authorization_source, plan_code/);
      assert.deepEqual(args,[target.id,"REAL_INVESTOR"]);
      return {rows:current?[current]:[]};
    }},authRequired:middleware,requireAdmin:middleware,clock:()=>Date.parse(now)
  });
  const oldFetch=globalThis.fetch;
  try{
    globalThis.fetch=async()=>{
      const r=await routeResult(router.handlers["/:targetUserId"],{user:actor,params:{targetUserId:target.id}});
      return {ok:r.code===200,status:r.code,json:async()=>r.body};
    };
    const load=()=>loadAdminRealSubscription({accessToken:"mock",targetUserId:target.id});
    assert.deepEqual(await load(),{status:"ACTIVE",expiresAt:previous.expires_at,planCode:"MONTHLY",authorizationSource:"ADMIN_UAT",plansSupported:true});
    current=legacy;assert.equal((await load()).planCode,null);
    current=expired;assert.equal((await load()).status,"EXPIRED");
    current={...previous,status:"CANCELLED"};assert.equal((await load()).status,"REVOKED");
    current=null;assert.deepEqual(await load(),{status:"NONE",expiresAt:null,planCode:null,authorizationSource:null,plansSupported:true});
  }finally{globalThis.fetch=oldFetch;}
});

test("editor uses selected plan, retains date/time only for trial, labels UAT and never claims payment",()=>{
  const source=readFileSync(new URL("RealSubscriptionAdminEditor.p9h29f.js",mobileRoot),"utf8");
  assert.match(source,/availablePlans\.map/);
  assert.match(source,/needsExpiry && planCode === "TRIAL"/);
  assert.match(source,/needsExpiry && record\.plansSupported \? \{ planCode \}/);
  assert.match(source,/Administrative UAT only\. No payment is collected\./);
  assert.match(source,/record\?\.authorizationSource === "VERIFIED_PAYMENT"\s*\? \[\]/);
  assert.match(source,/const availablePlans[\s\S]*record\?\.plansSupported === true/);
});

test("schema candidate permits legacy NULL and constrains each explicit period without backfill",()=>{
  const source=readFileSync(new URL("realSubscriptionPlans.schema.candidate.sql",authRoot),"utf8");
  assert.match(source,/ADD COLUMN plan_code text,/);
  assert.match(source,/plan_code IS NULL OR CASE plan_code/);
  assert.match(source,/WHEN 'TRIAL' THEN expires_at - starts_at <= interval '720 hours'/);
  for(const [code,months] of Object.entries(COMMERCIAL_PLAN_MONTHS)){
    assert(source.includes("WHEN '"+code+"' THEN expires_at = ((starts_at AT TIME ZONE 'UTC') + interval '"+months+" month"+(months===1?"":"s")+"') AT TIME ZONE 'UTC'"));
  }
  assert.match(source,/ELSE false/);
  const sql=source.replace(/^--.*$/gm,"");
  assert.doesNotMatch(sql,/\b(?:UPDATE|INSERT|DELETE|DROP|TRUNCATE|DEFAULT|GRANT|REVOKE)\b/i);
});

test("legacy status response cannot enable commercial plan UI and incomplete new response fails closed",async()=>{
  const {loadAdminRealSubscription}=await adminApi();
  const oldFetch=globalThis.fetch;
  let result={ok:true,targetUserId:target.id,scope:"REAL_INVESTOR",status:"ACTIVE",expiresAt:previous.expires_at};
  try{
    globalThis.fetch=async()=>({ok:true,json:async()=>result});
    const load=()=>loadAdminRealSubscription({accessToken:"mock",targetUserId:target.id});
    assert.equal((await load()).plansSupported,false);
    result={...result,planCode:"MONTHLY"};
    await assert.rejects(load(),/ADMIN_SUBSCRIPTION_STATUS_INVALID/);
    result={...result,authorizationSource:null};
    await assert.rejects(load(),/ADMIN_SUBSCRIPTION_STATUS_INVALID/);
  }finally{globalThis.fetch=oldFetch;}
});
