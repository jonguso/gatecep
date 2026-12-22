import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { createRealGoalRepository, validateRealGoalCommand } from "../../src/modules/investor-goals/realGoalDetails.repository.candidate.js";
import { createLocalRealGoalsService, createRealGoalsHandlers } from "../../src/modules/investor-goals/localRealGoals.http.js";
import { classifyRealRequestPath } from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";

const owner="11111111-1111-4111-8111-111111111111", session="22222222-2222-4222-8222-222222222222";
const other="33333333-3333-4333-8333-333333333333", token="a".repeat(64);
const hash=createHash("sha256").update(token).digest("hex");
const cmd={id:"GOAL_WEALTH_GROWTH",name:"Wealth Growth",targetAmount:120000.25,targetDate:"2027-03-31",expectedRevision:0};
const row=(scope="REAL",id=owner,rev=1)=>({user_id:id,product_scope:scope,goal_key:cmd.id,goal_name:cmd.name,
 target_amount:"120000.2500",target_date:cmd.targetDate,goal_revision:rev,updated_at:"2026-12-22T01:00:00Z"});
const env={NODE_ENV:"development",UAT_RELEASE:"HOLD",REAL_ACCESS_ENABLED:"true",REAL_LOCAL_UAT_ENABLED:"true",
 REAL_DEPLOYED_UAT_ENABLED:"false",REAL_LOCAL_GOALS_ENABLED:"true",CI:"false"};
const options={host:"127.0.0.1",port:5432,database:"gatecep_trader"};
function fixture({grant={}, secondGrant={}, goalRows=[row()], target={}, commitError=false, localEnv=env, dns=[{address:"127.0.0.1"}]}={}){
 const calls=[];let verification=0,write=false;
 const query=async(sql,args)=>{
  calls.push({sql,args});
  if(sql.startsWith("BEGIN")){write=sql.includes("WRITE");return {rows:[]};}
  if(sql.startsWith("SET LOCAL")||sql==="ROLLBACK")return {rows:[]};
  if(sql==="COMMIT"){if(commitError)throw Error("uncertain");return {rows:[]};}
  if(sql.includes("current_database()"))return {rows:[{database_name:"gatecep_trader",server_address:"127.0.0.1",server_port:5432,read_only:write?"off":"on",...target}]};
  if(sql.startsWith("SELECT session_id::text")){assert.deepEqual(args,[hash,owner]);return {rows:[{session_id:session}]};}
  if(sql.includes("JOIN public.auth_sessions")){
   assert.deepEqual(args,[hash,owner,session]);
   if(write)assert.match(sql,/FOR SHARE OF g, s, e, u$/);
   else assert.doesNotMatch(sql,/FOR SHARE/);
   const now=Date.now(),past=new Date(now-1000),future=new Date(now+60000);
   const g={user_id:owner,session_id:session,product_scope:"REAL_INVESTOR",entitlement_version:1,current_version:1,
    password_reauthenticated:true,mfa_verified:false,issued_at:past,expires_at:future,revoked_at:null,
    session_issued_at:past,session_expires_at:future,session_revoked_at:null,entitlement_status:"ACTIVE",
    entitlement_starts_at:past,entitlement_expires_at:future,entitlement_revoked_at:null,user_role:"USER",
    user_status:"ACTIVE",email_verified_at:past,phone_verified_at:past,...grant,...(verification++?secondGrant:{})};
   return {rowCount:1,rows:[g]};
  }
  if(sql.includes("public.user_goals")){
   assert.match(sql,/'REAL'/);assert.doesNotMatch(sql,/'PRACTICE'/);
   return {rows:goalRows};
  }
  throw Error("UNEXPECTED_QUERY");
 };
 const pool={options,async connect(){return {query,release(discard){calls.push({sql:"RELEASE",discard});}};}};
 return {calls,service:createLocalRealGoalsService({pool,env:localEnv,lookup:async()=>dns})};
}
test("REAL repository reuses strict validation and binds all SQL to owner and REAL scope",async()=>{
 assert.throws(()=>validateRealGoalCommand({...cmd,productScope:"PRACTICE"}),{code:"REAL_GOAL_FIELDS_INVALID"});
 assert.throws(()=>validateRealGoalCommand({...cmd,targetAmount:1.001}),{code:"REAL_GOAL_AMOUNT_INVALID"});
 const calls=[];
 const repo=createRealGoalRepository({query:async(sql,args)=>{calls.push({sql,args});return{rows:[row("REAL",owner,sql.startsWith("UPDATE")?2:1)]};}});
 assert.equal((await repo.list(owner)).goals[0].targetAmount,cmd.targetAmount);
 assert.equal((await repo.save(owner,cmd)).goal.revision,1);
 assert.equal((await repo.save(owner,{...cmd,expectedRevision:1})).goal.revision,2);
 for(const {sql,args} of calls){assert.match(sql,/'REAL'/);assert.doesNotMatch(sql,/'PRACTICE'/);assert.ok(args.includes(owner));}
});
test("wrong product, other owner, subcent amount and competing revision are rejected",async()=>{
 for(const bad of [row("PRACTICE"),row("REAL",other),{...row(),target_amount:"120000.2501"}]){
  const repo=createRealGoalRepository({query:async()=>({rows:[bad]})});
  await assert.rejects(repo.list(owner));
 }
 const empty=createRealGoalRepository({query:async()=>({rows:[]})});
 await assert.rejects(empty.save(owner,{...cmd,expectedRevision:1}),{code:"REAL_GOAL_REVISION_CONFLICT"});
});
test("REAL reads and writes reverify trusted grant inside local transaction; no other records written",async()=>{
 for(const write of [false,true]){
  const f=fixture();
  const result=write?await f.service.save(owner,cmd,token):await f.service.list(owner,token);
  assert.equal(result.productScope,"REAL");
  assert.equal(f.calls.filter(c=>c.sql.includes("JOIN public.auth_sessions")).length,2);
  assert.equal(f.calls.filter(c=>c.sql==="COMMIT").length,write?1:0);
  assert.equal(f.calls.filter(c=>c.sql==="ROLLBACK").length,write?0:1);
  assert.equal(f.calls.some(c=>/^(INSERT|UPDATE|DELETE)/.test(c.sql)&&!c.sql.includes("public.user_goals")),false);
 }
});
test("missing, expired, revoked, unverified, non-password and changed grants deny or roll back",async()=>{
 for(const grant of [{revoked_at:new Date()},{expires_at:new Date(0)},{password_reauthenticated:false},
  {entitlement_status:"EXPIRED"},{current_version:2},{phone_verified_at:null},{session_revoked_at:new Date()}]){
  const f=fixture({grant});await assert.rejects(f.service.save(owner,cmd,token),{code:"REAL_STEP_UP_REQUIRED"});
  assert.equal(f.calls.some(c=>c.sql.includes("public.user_goals")),false);
  assert.ok(f.calls.some(c=>c.sql==="ROLLBACK"));
 }
 const expired=fixture({secondGrant:{expires_at:new Date(0)}});
 await assert.rejects(expired.service.save(owner,cmd,token),{code:"REAL_STEP_UP_REQUIRED"});
 assert.ok(expired.calls.some(c=>c.sql.startsWith("INSERT")));assert.ok(expired.calls.some(c=>c.sql==="ROLLBACK"));
 assert.ok(!expired.calls.some(c=>c.sql==="COMMIT"));
 const missing=fixture();await assert.rejects(missing.service.list(owner,null),{code:"REAL_STEP_UP_REQUIRED"});assert.equal(missing.calls.length,0);
});
test("local opt-in, DB identity and uncertain commit are fail closed",async()=>{
 for(const override of [{REAL_LOCAL_GOALS_ENABLED:"false"},{REAL_ACCESS_ENABLED:"false"},{REAL_DEPLOYED_UAT_ENABLED:"true"},{RAILWAY_PROJECT_ID:"x"},{PGHOST:"example.invalid"}]){
  const f=fixture({localEnv:{...env,...override}});await assert.rejects(f.service.list(owner,token));assert.equal(f.calls.length,0);
 }
 const remote=fixture({target:{server_address:"192.0.2.10"}});await assert.rejects(remote.service.save(owner,cmd,token));assert.ok(!remote.calls.some(c=>c.sql.includes("public.user_goals")));
 const uncertain=fixture({commitError:true});await assert.rejects(uncertain.service.save(owner,cmd,token),{code:"REAL_GOAL_COMMIT_UNCONFIRMED"});
 assert.equal(uncertain.calls.at(-1).discard,true);
});
test("HTTP rejects client scope/owner and missing grant, validates response scope and allows verified owner only",async()=>{
 let calls=0;const good={ownerId:owner,productScope:"REAL",goals:[{id:cmd.id,name:cmd.name,targetAmount:cmd.targetAmount,targetDate:cmd.targetDate,revision:1,currency:"KES",priority:"MEDIUM",source:"SERVER_REAL_GOALS",updatedAt:"2026-12-22T00:00:00Z"}]};
 const handlers=createRealGoalsHandlers({env,service:{list:async(o,t)=>{calls++;assert.equal(o,owner);assert.equal(t,token);return good;},save:async()=>{throw Error("unexpected");}}});
 const req={method:"GET",user:{id:owner,role:"USER"},params:{},query:{},get:()=>token};
 const send=async(r,h=handlers.getRealGoals)=>{const res={set(){},status(n){this.n=n;return this;},json(body){this.body=body;return this;}};await h(r,res);return res;};
 assert.equal((await send({...req,user:{id:owner,role:"ADMIN"}})).n,403);
 assert.equal((await send({...req,query:{ownerId:other}})).n,400);
 assert.equal((await send({...req,get:()=>null})).n,403);
 assert.equal((await send({...req,method:"POST",body:{...cmd,productScope:"PRACTICE"}},handlers.postRealGoal)).n,400);
 assert.equal(calls,0);assert.equal((await send(req)).n,200);assert.equal(calls,1);
 good.productScope="PRACTICE";assert.equal((await send(req)).n,503);
});
test("actual REAL route gate is opt-in, exact, local only, and requires auth plus grant",()=>{
 const source=readFileSync(new URL("../../src/server.js",import.meta.url),"utf8").replace(/\r\n/g,"\n");
 const a=source.indexOf("function localRealUatAuthorized() {"),b=source.indexOf("function enforceRealActivationHold() {");
 const c=source.indexOf("app.use((req, res, next) => {\n  const classification ="),d=source.indexOf('\napp.use("/user-portfolio", portfolioRoutes);',c);
 assert.ok(a>=0&&b>a&&c>b&&d>c);
 assert.ok(source.indexOf('app.get("/real-goals", getRealGoals);')>d);
 assert.ok(source.indexOf('app.post("/real-goals", postRealGoal);')>d);
 function gate(path,method,e=env,auth=true,grant=true){
  let middleware,result,calls=[];
  const res={status(n){this.n=n;return this;},json(x){result={status:this.n,code:x.code};}};
  vm.runInNewContext(source.slice(a,b)+"\n"+source.slice(c,d),{process:{env:e},app:{use(fn){middleware=fn;}},
   classifyRealRequestPath,authRequired(req,res,next){calls.push("AUTH");return auth?next():res.status(401).json({code:"AUTH"});},
   realProductionGrantRequired(req,res,next){calls.push("GRANT");return grant?next():res.status(403).json({code:"GRANT"});}});
  middleware({path,method},res,()=>{result={status:200,code:"NEXT"};});return {...result,calls};
 }
 for(const method of ["GET","POST"]){
  assert.deepEqual(gate("/real-goals",method),{status:200,code:"NEXT",calls:["AUTH","GRANT"]});
  assert.equal(gate("/real-goals",method,env,false).status,401);
  assert.equal(gate("/real-goals",method,env,true,false).status,403);
 }
 for(const path of ["/real-goals/","/REAL-GOALS","/real-goals/other"]){assert.equal(classifyRealRequestPath(path),"REAL");assert.equal(gate(path,"GET").status,503);}
 assert.equal(gate("/real-goals","PUT").status,503);
 assert.equal(gate("/real-goals","GET",{...env,REAL_LOCAL_GOALS_ENABLED:"false"}).status,503);
 const deployed={...env,NODE_ENV:"production",UAT_RELEASE:"AUTHORIZED",REAL_LOCAL_UAT_ENABLED:"false",REAL_DEPLOYED_UAT_ENABLED:"true",RAILWAY_PROJECT_ID:"p",RAILWAY_ENVIRONMENT_ID:"e",GATECEP_UAT_PROJECT_ID:"p",GATECEP_UAT_ENVIRONMENT_ID:"e"};
 assert.equal(gate("/real-goals","GET",deployed).status,503);
 assert.equal(classifyRealRequestPath("/investor-dna/"+owner+"/practice-goals"),"OTHER");
});
