import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import vm from "node:vm";
import {buildInvestorDNARecord} from "../../src/modules/investor-dna/investorDNA.service.js";
import {createRealDNARepository,validateRealDNACommand,validateRealDNARecord} from "../../src/modules/investor-dna/realInvestorDNA.repository.candidate.js";
import {createLocalRealDNAService,createRealDNAHandlers} from "../../src/modules/investor-dna/localRealDNA.http.js";
import {classifyRealRequestPath} from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";

const owner="11111111-1111-4111-8111-111111111111",session="22222222-2222-4222-8222-222222222222";
const other="33333333-3333-4333-8333-333333333333",token="a".repeat(64);
const hash=createHash("sha256").update(token).digest("hex");
const cmd={goal:"WEALTH_GROWTH",timeHorizon:"5_PLUS_YEARS",marketDrop:"WAIT",contribution:"MONTHLY",
 experience:"INTERMEDIATE",amount:120000.25,startingCapital:25000.5,confirmed:true};
const {confirmed,...input}=cmd;
const payload={...buildInvestorDNARecord(input),startingCapital:input.startingCapital,confirmationSource:"INVESTOR_QUESTIONNAIRE"};
const nowIso="2026-12-22T00:00:00.000Z";
const row=(scope="REAL",id=owner,p=payload)=>({owner_id:id,product_scope:scope,dna_payload:p,
 created_at:nowIso,updated_at:nowIso});
const env={NODE_ENV:"development",UAT_RELEASE:"HOLD",REAL_ACCESS_ENABLED:"true",REAL_LOCAL_UAT_ENABLED:"true",
 REAL_DEPLOYED_UAT_ENABLED:"false",REAL_LOCAL_DNA_ENABLED:"true",CI:"false"};
const options={host:"127.0.0.1",port:5432,database:"gatecep_trader"};
function repositoryFixture(initial){
 const calls=[];let saved=initial;
 const query=async(sql,args)=>{
  calls.push({sql,args});
  assert.match(sql,/'REAL'/);assert.doesNotMatch(sql,/'PRACTICE'/);
  assert.equal(args[0],owner);
  if(sql.startsWith("INSERT")){
   assert.match(sql,/ON CONFLICT \(owner_id, product_scope\) DO NOTHING/);
   if(saved)return {rows:[]};
   saved=row("REAL",owner,JSON.parse(args[1]));return {rows:[saved]};
  }
  assert.match(sql,/^SELECT/);
  return {rows:saved?[saved]:[]};
 };
 return {calls,query,repo:createRealDNARepository({query})};
}
test("REAL questionnaire is explicit, strict, server-calculated and owner/scope cannot be forged",()=>{
 assert.deepEqual(validateRealDNACommand(cmd),cmd);
 for(const bad of [{...cmd,confirmed:false},{...cmd,productScope:"PRACTICE"},{...cmd,userId:other},
  {...cmd,riskScore:100},{...cmd,amount:0},{...cmd,amount:1.001},{...cmd,amount:Infinity},
  {...cmd,amount:"100"},{...cmd,marketDrop:"UNKNOWN"},{...cmd,experience:null},null]){
  assert.throws(()=>validateRealDNACommand(bad));
 }
});
test("first REAL DNA create is separate and a fresh repository reads the same confirmed record",async()=>{
 const f=repositoryFixture();
 assert.deepEqual(await f.repo.read(owner),{ownerId:owner,productScope:"REAL",status:"MISSING",dna:null});
 const first=await f.repo.createIfAbsent(owner,cmd);
 assert.equal(first.created,true);assert.equal(first.dna.riskScore,payload.riskScore);assert.equal(first.dna.startingCapital,cmd.startingCapital);
 assert.equal(first.dna.id,"REAL-DNA-"+owner);assert.equal(first.dna.confirmationSource,"INVESTOR_QUESTIONNAIRE");
 assert.equal(first.dna.productScope,"REAL");assert.equal(first.dna.source,"SERVER_REAL_DNA");
 assert.deepEqual(validateRealDNARecord(first.dna,owner),first.dna);
 const restored=await createRealDNARepository({query:f.query}).read(owner);
 assert.deepEqual(restored.dna,first.dna);
 assert.equal(Object.hasOwn(first,"wealthBlueprint"),false);
 assert.equal(f.calls.filter(c=>c.sql.startsWith("INSERT")).length,1);
});
test("identical retry preserves original; conflicting second questionnaire never overwrites",async()=>{
 const f=repositoryFixture(row());
 const retry=await f.repo.createIfAbsent(owner,cmd);
 assert.equal(retry.created,false);assert.equal(retry.dna.createdAt,nowIso);
 await assert.rejects(f.repo.createIfAbsent(owner,{...cmd,marketDrop:"SELL"}),{code:"REAL_DNA_ALREADY_EXISTS_CONFLICT"});
 await assert.rejects(f.repo.createIfAbsent(owner,{...cmd,startingCapital:1}),{code:"REAL_DNA_ALREADY_EXISTS_CONFLICT"});
 assert.ok(!f.calls.some(c=>/^(UPDATE|DELETE)/.test(c.sql)));
 assert.deepEqual((await f.repo.read(owner)).dna,retry.dna);
});
test("unavailable, corrupt, unconfirmed, Practice and foreign DNA are not missing REAL DNA",async()=>{
 for(const bad of [row("PRACTICE"),row("REAL",other),row("REAL",owner,{}),
  row("REAL",owner,{...payload,riskScore:99}),
  row("REAL",owner,{...payload,confirmationSource:"PRACTICE"}),
  {...row(),updated_at:"invalid"}]){
  await assert.rejects(createRealDNARepository({query:async()=>({rows:[bad]})}).read(owner));
 }
 await assert.rejects(createRealDNARepository({query:async()=>{throw Error("db unavailable");}}).read(owner));
 const f=repositoryFixture();
 await assert.rejects(f.repo.createIfAbsent("invalid",cmd));await assert.rejects(f.repo.createIfAbsent(owner,{...cmd,ownerId:other}));
 assert.equal(f.calls.length,0);
});
function transactionFixture({grant={},secondGrant={},dnaRows=[row()],target={},commitError=false,
 localEnv=env,dns=[{address:"127.0.0.1"}],boundSession=session,dbOptions=options}={}){
 const calls=[];let verification=0,write=false;
 const query=async(sql,args)=>{
  calls.push({sql,args});
  if(sql.startsWith("BEGIN")){write=sql.includes("WRITE");return {rows:[]};}
  if(sql.startsWith("SET LOCAL")||sql==="ROLLBACK")return {rows:[]};
  if(sql==="COMMIT"){if(commitError)throw Error("uncertain");return {rows:[]};}
  if(sql.includes("current_database()"))return {rows:[{database_name:"gatecep_trader",server_address:"127.0.0.1",server_port:5432,read_only:write?"off":"on",...target}]};
  if(sql.startsWith("SELECT session_id::text")){
   assert.deepEqual(args,[hash,owner]);return {rows:boundSession?[{session_id:boundSession}]:[]};
  }
  if(sql.includes("JOIN public.auth_sessions")){
   assert.deepEqual(args,[hash,owner,session]);
   if(write)assert.match(sql,/FOR SHARE OF g, s, e, u$/);else assert.doesNotMatch(sql,/FOR SHARE/);
   const now=Date.now(),past=new Date(now-1000),future=new Date(now+60000);
   const g={user_id:owner,session_id:session,product_scope:"REAL_INVESTOR",entitlement_version:1,current_version:1,
    password_reauthenticated:true,mfa_verified:false,issued_at:past,expires_at:future,revoked_at:null,
    session_issued_at:past,session_expires_at:future,session_revoked_at:null,entitlement_status:"ACTIVE",
    entitlement_starts_at:past,entitlement_expires_at:future,entitlement_revoked_at:null,user_role:"USER",
    user_status:"ACTIVE",email_verified_at:past,phone_verified_at:past,...grant,...(verification++?secondGrant:{})};
   return {rowCount:1,rows:[g]};
  }
  if(sql.includes("public.investor_dna_profiles")){
   assert.match(sql,/'REAL'/);assert.doesNotMatch(sql,/'PRACTICE'/);assert.equal(args[0],owner);
   if(sql.startsWith("INSERT"))assert.deepEqual(JSON.parse(args[1]),payload);
   return {rows:dnaRows};
  }
  throw Error("UNEXPECTED_QUERY");
 };
 const pool={options:dbOptions,async connect(){return {query,release(discard){calls.push({sql:"RELEASE",discard});}};}};
 return {calls,service:createLocalRealDNAService({pool,env:localEnv,lookup:async()=>dns})};
}
test("local transaction verifies REAL grant twice and locks write authorization; only DNA row inserted",async()=>{
 for(const write of [false,true]){
  const f=transactionFixture();
  const result=write?await f.service.createIfAbsent(owner,cmd,token):await f.service.read(owner,token);
  assert.equal(result.status,"READY");
  assert.equal(f.calls.filter(c=>c.sql.includes("JOIN public.auth_sessions")).length,2);
  assert.equal(f.calls.filter(c=>c.sql==="COMMIT").length,write?1:0);
  assert.equal(f.calls.filter(c=>c.sql==="ROLLBACK").length,write?0:1);
  assert.equal(f.calls.filter(c=>/^INSERT/.test(c.sql)).length,write?1:0);
  assert.ok(!f.calls.some(c=>/^(INSERT|UPDATE|DELETE)/.test(c.sql)&&!c.sql.includes("public.investor_dna_profiles")));
 }
});
test("missing, expired, revoked or non-password grants and unverified users deny REAL DNA",async()=>{
 for(const grant of [{revoked_at:new Date()},{expires_at:new Date(0)},{password_reauthenticated:false},
  {entitlement_status:"EXPIRED"},{current_version:2},{phone_verified_at:null},{session_revoked_at:new Date()}]){
  const f=transactionFixture({grant});
  await assert.rejects(f.service.createIfAbsent(owner,cmd,token),{code:"REAL_STEP_UP_REQUIRED"});
  assert.ok(!f.calls.some(c=>c.sql.includes("public.investor_dna_profiles")));
  assert.ok(f.calls.some(c=>c.sql==="ROLLBACK"));
 }
 const missing=transactionFixture();await assert.rejects(missing.service.read(owner,null),{code:"REAL_STEP_UP_REQUIRED"});
 assert.equal(missing.calls.length,0);
 const unbound=transactionFixture({boundSession:null});await assert.rejects(unbound.service.read(owner,token),{code:"REAL_STEP_UP_REQUIRED"});
});
test("grant expiry after insert rolls back; commit uncertainty is never acknowledged",async()=>{
 const expired=transactionFixture({secondGrant:{expires_at:new Date(0)}});
 await assert.rejects(expired.service.createIfAbsent(owner,cmd,token),{code:"REAL_STEP_UP_REQUIRED"});
 assert.ok(expired.calls.some(c=>c.sql.startsWith("INSERT")));assert.ok(expired.calls.some(c=>c.sql==="ROLLBACK"));
 assert.ok(!expired.calls.some(c=>c.sql==="COMMIT"));
 const uncertain=transactionFixture({commitError:true});
 await assert.rejects(uncertain.service.createIfAbsent(owner,cmd,token),{code:"REAL_DNA_COMMIT_UNCONFIRMED"});
 assert.equal(uncertain.calls.at(-1).discard,true);
});
test("local flag, approved database identity and loopback checks fail closed",async()=>{
 for(const override of [{REAL_LOCAL_DNA_ENABLED:"false",REAL_LOCAL_GOALS_ENABLED:"true"},
  {REAL_ACCESS_ENABLED:"false"},{REAL_DEPLOYED_UAT_ENABLED:"true"},{RAILWAY_PROJECT_ID:"x"},
  {PGHOST:"example.invalid"},{PGHOSTADDR:"192.0.2.1"},{CI:"true"}]){
  const f=transactionFixture({localEnv:{...env,...override}});
  await assert.rejects(f.service.read(owner,token),{code:"REAL_DNA_LOCAL_ONLY"});assert.equal(f.calls.length,0);
 }
 for(const f of [transactionFixture({target:{server_address:"192.0.2.1"}}),
  transactionFixture({target:{database_name:"other"}}),transactionFixture({dns:[{address:"192.0.2.1"}]}),
  transactionFixture({dbOptions:{...options,connectionString:"forbidden"}})]){
  await assert.rejects(f.service.createIfAbsent(owner,cmd,token));
  assert.ok(!f.calls.some(c=>c.sql.includes("public.investor_dna_profiles")));
 }
});
test("HTTP distinguishes missing from unavailable, checks owner/role/confirmation and projects response",async()=>{
 const f=repositoryFixture();
 let calls=0,forceError=false,badScope=false;
 const service={read:async(o,t)=>{calls++;assert.equal(t,token);if(forceError)throw Error("not available");
  const result=await f.repo.read(o);return badScope?{...result,productScope:"PRACTICE"}:result;},
  createIfAbsent:async(o,p,t)=>{calls++;assert.equal(t,token);return f.repo.createIfAbsent(o,p);}};
 const handlers=createRealDNAHandlers({service,env});
 const req={method:"GET",user:{id:owner,role:"USER"},params:{},query:{},get:()=>token};
 const post={...req,method:"POST",body:cmd};
 const send=async(r,h=handlers.getRealDNA)=>{const res={headers:{},set(k,v){this.headers[k]=v;},status(n){this.n=n;return this;},
  json(body){this.body=body;return this;}};await h(r,res);return res;};
 assert.equal((await send({...req,user:{id:owner,role:"ADMIN"}})).n,403);
 assert.equal((await send({...req,query:{ownerId:other}})).n,400);
 assert.equal((await send({...req,get:()=>null})).n,403);
 assert.equal((await send({...post,body:{...cmd,confirmed:false}},handlers.postRealDNA)).n,400);
 assert.equal((await send({...post,body:{...cmd,startingCapital:-1}},handlers.postRealDNA)).n,400);
 assert.equal(calls,0);
 const missing=await send(req);assert.equal(missing.n,200);assert.equal(missing.body.status,"MISSING");
 assert.equal(missing.body.dna,null);assert.equal(missing.headers["Cache-Control"],"private, no-store");
 const created=await send(post,handlers.postRealDNA);assert.equal(created.n,200);assert.equal(created.body.created,true);
 assert.equal((await send({...post,body:{...cmd,amount:1000}},handlers.postRealDNA)).n,409);
 assert.deepEqual((await send(req)).body.dna,created.body.dna);
 forceError=true;const unavailable=await send(req);assert.equal(unavailable.n,503);assert.equal(unavailable.body.code,"REAL_DNA_UNAVAILABLE");
 forceError=false;badScope=true;assert.equal((await send(req)).n,503);
});
test("actual global route gate permits only exact locally enabled REAL DNA GET/POST with auth and grant",()=>{
 const source=readFileSync(new URL("../../src/server.js",import.meta.url),"utf8").replace(/\r\n/g,"\n");
 const a=source.indexOf("function localRealUatAuthorized() {"),b=source.indexOf("function enforceRealActivationHold() {");
 const c=source.indexOf("app.use((req, res, next) => {\n  const classification ="),d=source.indexOf('\napp.use("/user-portfolio", portfolioRoutes);',c);
 assert.ok(a>=0&&b>a&&c>b&&d>c);
 assert.ok(source.indexOf('app.get("/real-investor-dna", getRealDNA);')>d);
 assert.ok(source.indexOf('app.post("/real-investor-dna", postRealDNA);')>d);
 function gate(path,method,e=env,auth=true,grant=true){
  let middleware,result,calls=[];
  const res={status(n){this.n=n;return this;},json(x){result={status:this.n,code:x.code};}};
  vm.runInNewContext(source.slice(a,b)+"\n"+source.slice(c,d),{process:{env:e},app:{use(fn){middleware=fn;}},
   classifyRealRequestPath,authRequired(req,res,next){calls.push("AUTH");return auth?next():res.status(401).json({code:"AUTH"});},
   realProductionGrantRequired(req,res,next){calls.push("GRANT");return grant?next():res.status(403).json({code:"GRANT"});}});
  middleware({path,method},res,()=>{result={status:200,code:"NEXT"};});return {...result,calls};
 }
 for(const method of ["GET","POST"]){
  assert.deepEqual(gate("/real-investor-dna",method),{status:200,code:"NEXT",calls:["AUTH","GRANT"]});
  assert.equal(gate("/real-investor-dna",method,env,false).status,401);
  assert.equal(gate("/real-investor-dna",method,env,true,false).status,403);
 }
 for(const path of ["/real-investor-dna/","/REAL-INVESTOR-DNA","/real-investor-dna/other"]){
  assert.equal(classifyRealRequestPath(path),"REAL");assert.equal(gate(path,"GET").status,503);
 }
 for(const method of ["PATCH","PUT","DELETE"])assert.equal(gate("/real-investor-dna",method).status,503);
 assert.equal(gate("/real-investor-dna","GET",{...env,REAL_LOCAL_DNA_ENABLED:"false",REAL_LOCAL_GOALS_ENABLED:"true"}).status,503);
 const deployed={...env,NODE_ENV:"production",UAT_RELEASE:"AUTHORIZED",REAL_LOCAL_UAT_ENABLED:"false",REAL_DEPLOYED_UAT_ENABLED:"true",
  RAILWAY_PROJECT_ID:"p",RAILWAY_ENVIRONMENT_ID:"e",GATECEP_UAT_PROJECT_ID:"p",GATECEP_UAT_ENVIRONMENT_ID:"e"};
 assert.equal(gate("/real-investor-dna","GET",deployed).status,503);
 assert.equal(classifyRealRequestPath("/investor-dna/"+owner),"OTHER");
 assert.equal(gate("/real-goals","GET",{...env,REAL_LOCAL_GOALS_ENABLED:"true"}).status,200);
 assert.equal(gate("/user-portfolio","PUT").status,503);
});

test("starting capital must be explicitly confirmed, supports zero, and has no risk scoring effect",async()=>{
 const {startingCapital,...without}=cmd;
 for(const bad of [without,...[-1,1.001,Infinity,NaN,"25000",null,1e12+1].map(startingCapital=>({...cmd,startingCapital}))])
  assert.throws(()=>validateRealDNACommand(bad));
 const a=await repositoryFixture().repo.createIfAbsent(owner,cmd);
 const b=await repositoryFixture().repo.createIfAbsent(owner,{...cmd,startingCapital:0});
 assert.equal(b.dna.startingCapital,0);assert.equal(a.dna.riskScore,b.dna.riskScore);
 assert.equal(a.dna.amount,b.dna.amount);assert.equal(a.dna.riskProfile,b.dna.riskProfile);
});
test("earlier confirmed REAL DNA without capital restores without fabricating or overwriting it",async()=>{
 const {startingCapital,...legacy}=payload;
 const f=repositoryFixture(row("REAL",owner,legacy));
 const existing=await f.repo.read(owner);
 assert.equal(existing.status,"READY");assert.equal(Object.hasOwn(existing.dna,"startingCapital"),false);
 assert.deepEqual(validateRealDNARecord(existing.dna,owner),existing.dna);
 await assert.rejects(f.repo.createIfAbsent(owner,cmd),{code:"REAL_DNA_ALREADY_EXISTS_CONFLICT"});
 assert.deepEqual(await f.repo.read(owner),existing);
 assert.ok(!f.calls.some(c=>/^(UPDATE|DELETE)/.test(c.sql)));
});
test("invalid explicit capital in persisted DNA is corruption, never missing",async()=>{
 for(const startingCapital of [-1,null,1.123,"25000",1e12+1]){
  await assert.rejects(repositoryFixture(row("REAL",owner,{...payload,startingCapital})).repo.read(owner));
 }
});
