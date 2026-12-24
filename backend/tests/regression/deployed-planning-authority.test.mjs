import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { assertDeployedPlanningEnabled, assertDeployedPlanningAddresses,
  assertDeployedPlanningTarget } from "../../src/modules/auth/deployedInvestorPlanningPolicy.js";
import { createLocalRealDNAService } from "../../src/modules/investor-dna/localRealDNA.http.js";
import { createLocalRealGoalsService } from "../../src/modules/investor-goals/localRealGoals.http.js";
import { buildInvestorDNARecord } from "../../src/modules/investor-dna/investorDNA.service.js";
import { classifyRealRequestPath } from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";

const env = {
  NODE_ENV:"production", UAT_RELEASE:"AUTHORIZED", REAL_ACCESS_ENABLED:"true",
  REAL_DEPLOYED_UAT_ENABLED:"true", REAL_LOCAL_UAT_ENABLED:"false",
  REAL_DEPLOYED_PLANNING_ENABLED:"true", RAILWAY_PROJECT_ID:"fixture-project",
  GATECEP_UAT_PROJECT_ID:"fixture-project", RAILWAY_ENVIRONMENT_ID:"fixture-env",
  GATECEP_UAT_ENVIRONMENT_ID:"fixture-env",
  DATABASE_URL:"postgresql://fixture:fixture@postgres.railway.internal:5432/railway"
};
const options = {connectionString:env.DATABASE_URL};
const failure = {code:"REAL_DEPLOYED_PLANNING_TARGET_REQUIRED"};
test("deployed planning opt-in requires the existing exact Railway UAT authorization", () => {
  assert.equal(assertDeployedPlanningEnabled(env,{options}),"postgres.railway.internal");
  for (const changes of [
    {REAL_DEPLOYED_PLANNING_ENABLED:undefined}, {REAL_ACCESS_ENABLED:"false"},
    {REAL_DEPLOYED_UAT_ENABLED:"false"}, {REAL_LOCAL_UAT_ENABLED:"true"},
    {NODE_ENV:"development"}, {UAT_RELEASE:"HOLD"}, {VERCEL:"1"},
    {GATECEP_UAT_PROJECT_ID:"other"}, {GATECEP_UAT_ENVIRONMENT_ID:"other"},
    {RAILWAY_PROJECT_ID:"",GATECEP_UAT_PROJECT_ID:""},
    {RAILWAY_ENVIRONMENT_ID:"",GATECEP_UAT_ENVIRONMENT_ID:""},
    {PGSERVICE:"other"},{PGSERVICEFILE:"other"},{PGHOSTADDR:"127.0.0.1"}
  ]) assert.throws(()=>assertDeployedPlanningEnabled({...env,...changes}),failure);
});
test("shared pool must match the private, approved production URL without alternate connection parameters", () => {
  for (const url of [
    "postgresql://x:y@localhost:5432/railway",
    "postgresql://x:y@postgres.railway.internal.example.com:5432/railway",
    "postgresql://x:y@proxy.example.com:5432/railway",
    "postgresql://x:y@postgres.railway.internal:5433/railway",
    "postgresql://x:y@postgres.railway.internal:5432/gatecep_trader",
    env.DATABASE_URL+"?host=other", env.DATABASE_URL+"#other", "invalid"
  ]) assert.throws(()=>assertDeployedPlanningEnabled({...env,DATABASE_URL:url},{options:{connectionString:url}}),failure);
  assert.throws(()=>assertDeployedPlanningEnabled(env,{options:{connectionString:"different"}}),failure);
  assert.throws(()=>assertDeployedPlanningEnabled(env,{options:{host:"postgres.railway.internal"}}),failure);
});
test("transaction checks resolved private IP, database, port and transaction mode; handles IPv6 spelling", () => {
  const addresses=[{address:"fd00:0:0:0:0:0:0:42"}];
  const row={database_name:"railway",server_address:"fd00::42",server_port:5432,read_only:"on"};
  assert.doesNotThrow(()=>assertDeployedPlanningTarget([row],addresses,false));
  assert.doesNotThrow(()=>assertDeployedPlanningTarget([{...row,server_address:"10.0.0.2",read_only:"off"}],[{address:"10.0.0.2"}],true));
  for (const patch of [{database_name:"gatecep_trader"},{server_port:5433},{server_address:"fd00::43"},{read_only:"off"}])
    assert.throws(()=>assertDeployedPlanningTarget([{...row,...patch}],addresses,false),failure);
  for(const ip of ["127.0.0.1","::1","192.0.2.1","2001:db8::1","0.0.0.0","invalid"])
    assert.throws(()=>assertDeployedPlanningAddresses([{address:ip}]),failure);
  assert.throws(()=>assertDeployedPlanningAddresses([...addresses,{address:"127.0.0.1"}]),failure);
});
const owner="11111111-1111-4111-8111-111111111111", session="22222222-2222-4222-8222-222222222222";
const token="a".repeat(64), hash=createHash("sha256").update(token).digest("hex");
const dnaCmd={goal:"WEALTH_GROWTH",timeHorizon:"5_PLUS_YEARS",marketDrop:"WAIT",contribution:"MONTHLY",
  experience:"INTERMEDIATE",amount:120000.25,startingCapital:25000.5,confirmed:true};
const {confirmed,...dnaInput}=dnaCmd;
const dnaRow={owner_id:owner,product_scope:"REAL",
  dna_payload:{...buildInvestorDNARecord(dnaInput),startingCapital:dnaInput.startingCapital,confirmationSource:"INVESTOR_QUESTIONNAIRE"},
  created_at:"2026-12-22T00:00:00Z",updated_at:"2026-12-22T00:00:00Z"};
const goalCmd={id:"GOAL_WEALTH_GROWTH",name:"Wealth Growth",targetAmount:120000.25,targetDate:"2027-03-31",expectedRevision:0};
const goalRow={user_id:owner,product_scope:"REAL",goal_key:goalCmd.id,goal_name:goalCmd.name,
  target_amount:"120000.2500",target_date:goalCmd.targetDate,goal_revision:1,updated_at:"2026-12-22T00:00:00Z"};
function serviceFixture(kind,{target={},secondGrant={},config={},dns=[{address:"fd00::42"}],switchOff=false}={}) {
  const calls=[]; let write=false, checks=0;
  const runtime={...env,...config};
  const table=kind==="dna"?"public.investor_dna_profiles":"public.user_goals";
  const query=async(sql,args)=>{
    calls.push(sql);
    if(sql.startsWith("BEGIN")) {write=sql.includes("WRITE");return {rows:[]};}
    if(sql.startsWith("SET LOCAL")||sql==="ROLLBACK"||sql==="COMMIT") return {rows:[]};
    if(sql.includes("current_database()")) return {rows:[{database_name:"railway",server_address:"fd00::42",server_port:5432,read_only:write?"off":"on",...target}]};
    if(sql.startsWith("SELECT session_id::text")) {assert.deepEqual(args,[hash,owner]);return {rows:[{session_id:session}]};}
    if(sql.includes("JOIN public.auth_sessions")){
      assert.deepEqual(args,[hash,owner,session]);
      if(write)assert.match(sql,/FOR SHARE OF g, s, e, u$/);
      const now=Date.now(),past=new Date(now-1000),future=new Date(now+60000);
      const row={user_id:owner,session_id:session,product_scope:"REAL_INVESTOR",entitlement_version:1,current_version:1,
        password_reauthenticated:true,mfa_verified:false,issued_at:past,expires_at:future,revoked_at:null,
        session_issued_at:past,session_expires_at:future,session_revoked_at:null,entitlement_status:"ACTIVE",
        entitlement_starts_at:past,entitlement_expires_at:future,entitlement_revoked_at:null,user_role:"USER",
        user_status:"ACTIVE",email_verified_at:past,phone_verified_at:past,...(checks++?secondGrant:{})};
      if(switchOff&&checks===2)runtime.REAL_DEPLOYED_PLANNING_ENABLED="false";
      return {rowCount:1,rows:[row]};
    }
    if(sql.includes(table)){
      assert.match(sql,/'REAL'/);assert.doesNotMatch(sql,/'PRACTICE'/);assert.ok(args.includes(owner));
      return {rows:[kind==="dna"?dnaRow:goalRow]};
    }
    throw Error("UNEXPECTED_SQL");
  };
  const pool={options,async connect(){calls.push("CONNECT");return {query,release(){calls.push("RELEASE");}};}};
  const service=(kind==="dna"?createLocalRealDNAService:createLocalRealGoalsService)({pool,env:runtime,lookup:async()=>dns});
  return {calls,table,read:()=>kind==="dna"?service.read(owner,token):service.list(owner,token),
    save:()=>kind==="dna"?service.createIfAbsent(owner,dnaCmd,token):service.save(owner,goalCmd,token)};
}
test("both deployed services use the same REAL grant checks and scoped repository for GET and POST",async()=>{
  for(const kind of ["dna","goal"])for(const write of [false,true]){
    const f=serviceFixture(kind);const result=await (write?f.save():f.read());
    assert.equal(result.productScope,"REAL");
    assert.equal(f.calls.filter(sql=>sql.includes("JOIN public.auth_sessions")).length,2);
    assert.equal(f.calls.includes("COMMIT"),write);
    assert.equal(f.calls.includes("ROLLBACK"),!write);
    assert.equal(f.calls.filter(sql=>/^(INSERT|UPDATE|DELETE)/.test(sql)).length,write?1:0);
    assert.ok(!f.calls.some(sql=>/^(INSERT|UPDATE|DELETE)/.test(sql)&&!sql.includes(f.table)));
  }
});
test("both deployed services fail before financial query for wrong database, held flag, or public DNS",async()=>{
  for(const kind of ["dna","goal"])for(const setup of [{target:{database_name:"wrong"}},{target:{server_address:"fd00::43"}},
      {config:{REAL_DEPLOYED_PLANNING_ENABLED:"false"}},{dns:[{address:"127.0.0.1"}]}]){
    const f=serviceFixture(kind,setup);
    await assert.rejects(f.save());
    assert.ok(!f.calls.some(sql=>sql.includes(f.table)));
    assert.ok(!f.calls.includes("COMMIT"));
  }
});
test("both deployed writers roll back when entitlement changes or activation is held before commit",async()=>{
  for(const kind of ["dna","goal"])for(const setup of [{secondGrant:{entitlement_status:"REVOKED"}},{switchOff:true}]){
    const f=serviceFixture(kind,setup);await assert.rejects(f.save());
    assert.ok(f.calls.some(sql=>sql.startsWith("INSERT")&&sql.includes(f.table)));
    assert.ok(f.calls.includes("ROLLBACK"));assert.ok(!f.calls.includes("COMMIT"));
  }
});
const server=readFileSync(new URL("../../src/server.js",import.meta.url),"utf8").replace(/\r\n/g,"\n");
function route(method,path,changes={},authenticated=true,grant=true) {
  const a=server.indexOf("function localRealUatAuthorized() {");
  const b=server.indexOf("function enforceRealActivationHold() {",a);
  const c=server.indexOf("app.use((req, res, next) => {\n  const classification =");
  const d=server.indexOf('\napp.use("/user-portfolio", portfolioRoutes);',c);
  assert.ok(a>=0&&b>a&&c>=0&&d>c);
  let middleware,result;const calls=[];
  vm.runInNewContext(server.slice(a,b)+"\n"+server.slice(c,d),{
    process:{env:{...env,...changes}},pool:{options},
    app:{use(fn){middleware=fn;}},classifyRealRequestPath,
    authRequired(req,res,next){calls.push("AUTH");return authenticated?next():res.status(401).json({});},
    realProductionGrantRequired(req,res,next){calls.push("GRANT");return grant?next():res.status(403).json({});}
  });
  const res={status(n){this.n=n;return this;},json(){result=this.n;return this;}};
  middleware({method,path},res,()=>{result=200;});
  return {result,calls};
}
test("exact deployed planning routes remain held by default and require auth plus REAL grant",()=>{
  for(const path of ["/real-goals","/real-investor-dna"])for(const method of ["GET","POST"]){
    assert.equal(classifyRealRequestPath(path),"REAL");
    assert.deepEqual(route(method,path),{result:200,calls:["AUTH","GRANT"]});
    assert.deepEqual(route(method,path,{REAL_DEPLOYED_PLANNING_ENABLED:"false"}),{result:503,calls:[]});
    assert.deepEqual(route(method,path,{GATECEP_UAT_PROJECT_ID:"other"}),{result:503,calls:[]});
    assert.deepEqual(route(method,path,{},false),{result:401,calls:["AUTH"]});
    assert.deepEqual(route(method,path,{},true,false),{result:403,calls:["AUTH","GRANT"]});
  }
  for(const path of ["/real-goals","/real-investor-dna"]){
    assert.deepEqual(route("PUT",path),{result:503,calls:[]});
    assert.deepEqual(route("DELETE",path),{result:503,calls:[]});
  }
  assert.deepEqual(route("POST","/user-brokers",{REAL_DEPLOYED_PLANNING_ENABLED:"false"}),{result:200,calls:["AUTH","GRANT"]});
  assert.deepEqual(route("PUT","/user-portfolio/authoritative-snapshot",{REAL_DEPLOYED_PLANNING_ENABLED:"false"}),{result:200,calls:["AUTH","GRANT"]});
});
