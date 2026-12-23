import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source=readFileSync(new URL("../../src/server.js",import.meta.url),"utf8").replace(/\r\n/g,"\n");
const owner="11111111-1111-4111-8111-111111111111";
const foreign="22222222-2222-4222-8222-222222222222";
const session="33333333-3333-4333-8333-333333333333";
const local={REAL_LOCAL_UAT_ENABLED:"true",REAL_DEPLOYED_UAT_ENABLED:"false",REAL_ACCESS_ENABLED:"true",
  NODE_ENV:"development",UAT_RELEASE:"HOLD",CI:"false",PGHOST:"::1",PGPORT:"5432",PGDATABASE:"gatecep_trader",
  REAL_LOCAL_UPLOAD_ENABLED:"true",REAL_LOCAL_UPLOAD_OWNER_ID:owner};
const deployed={REAL_LOCAL_UAT_ENABLED:"false",REAL_DEPLOYED_UAT_ENABLED:"true",REAL_ACCESS_ENABLED:"true",
  NODE_ENV:"production",UAT_RELEASE:"AUTHORIZED",RAILWAY_PROJECT_ID:"test-project",RAILWAY_ENVIRONMENT_ID:"test-env",
  GATECEP_UAT_PROJECT_ID:"test-project",GATECEP_UAT_ENVIRONMENT_ID:"test-env"};
const localPool={options:{host:"::1",port:5432,database:"gatecep_trader"}};
const paths=[["POST","/user-brokers"],["PUT","/user-portfolio/authoritative-snapshot"],
  ["POST","/transactions/history/authority"],["POST","/transactions/history"]];

function gate({env=local,method="POST",path="/user-brokers",userId=owner,role="USER",status="ACTIVE",
  authenticated=true,grant=true,grantUserId=userId,grantSessionId=session,scope="REAL_INVESTOR",pool=localPool,
  sessionOwner=userId}={}){
  const a=source.indexOf("function localRealUatAuthorized() {");
  const b=source.indexOf("function enforceRealActivationHold() {",a);
  const c=source.indexOf("app.use((req, res, next) => {\n  const classification =");
  const d=source.indexOf('\napp.use("/user-portfolio", portfolioRoutes);',c);
  assert(a>=0&&b>a&&c>=0&&d>c);
  let middleware,result;const calls=[];
  vm.runInNewContext(source.slice(a,b)+"\n"+source.slice(c,d),{
    process:{env},pool,app:{use(fn){middleware=fn;}},classifyRealRequestPath(){return "REAL";},
    authRequired(req,res,next){
      calls.push("AUTH");
      if(!authenticated)return res.status(401).json({code:"MOCK_AUTH_REQUIRED"});
      req.user={id:userId,role,status};req.authSession={id:session,userId:sessionOwner};return next();
    },
    realProductionGrantRequired(req,res,next){
      calls.push("GRANT");
      if(!grant)return res.status(403).json({code:"MOCK_GRANT_REQUIRED"});
      req.realAccess={scope,userId:grantUserId,sessionId:grantSessionId};return next();
    }
  });
  const res={statusCode:200,status(code){this.statusCode=code;return this;},
    json(body){result={status:this.statusCode,code:body.code};return result;}};
  middleware({method,path},res,()=>{calls.push("ROUTE");result={status:200,code:"NEXT"};});
  assert(result);return {...result,calls};
}
test("local upload writes are held unless explicitly enabled for a valid owner",()=>{
  for(const [method,path] of paths)for(const env of [
    {...local,REAL_LOCAL_UPLOAD_ENABLED:"false"},{...local,REAL_LOCAL_UPLOAD_ENABLED:undefined},
    {...local,REAL_LOCAL_UPLOAD_OWNER_ID:undefined},{...local,REAL_LOCAL_UPLOAD_OWNER_ID:"not-a-uuid"}]){
    assert.deepEqual(gate({env,method,path}),{status:503,code:"REAL_LOCAL_UAT_ROUTE_HELD",calls:[]});
  }
});
test("only existing verified portfolio and optional history endpoints reach the writer for authenticated selected owner with grant",()=>{
  for(const [method,path] of paths){
    assert.deepEqual(gate({method,path}),{status:200,code:"NEXT",calls:["AUTH","GRANT","ROUTE"]});
    assert.deepEqual(gate({method,path,authenticated:false}),{status:401,code:"MOCK_AUTH_REQUIRED",calls:["AUTH"]});
    assert.deepEqual(gate({method,path,grant:false}),{status:403,code:"MOCK_GRANT_REQUIRED",calls:["AUTH","GRANT"]});
  }
});
test("wrong owner, role, status, scope or session never reaches any local writer",()=>{
  for(const [method,path] of paths)for(const opts of [
    {userId:foreign},{role:"ADMIN"},{status:"DISABLED"},{scope:"PRACTICE"},
    {grantUserId:foreign},{grantSessionId:foreign},{sessionOwner:foreign}]){
    assert.deepEqual(gate({method,path,...opts}),{status:403,code:"REAL_LOCAL_UPLOAD_OWNER_REQUIRED",calls:["AUTH","GRANT"]});
  }
});
test("local upload cannot activate for deployed or nonlocal database configuration",()=>{
  for(const env of [
    {...local,REAL_DEPLOYED_UAT_ENABLED:"true"},{...local,RAILWAY_ENVIRONMENT_ID:"remote"},
    {...local,RAILWAY_PROJECT_ID:"remote"},{...local,NODE_ENV:"production"},{...local,UAT_RELEASE:"AUTHORIZED"},
    {...local,CI:"true"},{...local,PGHOST:"example.test"},{...local,PGPORT:"5433"},
    {...local,PGDATABASE:"other"},{...local,PGSERVICE:"remote"},{...local,PGHOSTADDR:"1.2.3.4"},
    {...local,PGSERVICEFILE:"other"}]){
    const r=gate({env});assert.equal(r.status,503);assert.deepEqual(r.calls,[]);
  }
  for(const pool of [{options:{host:"example.test",port:5432,database:"gatecep_trader"}},
    {options:{...localPool.options,connectionString:"postgres://remote"}},{options:{...localPool.options,database:"other"}}]){
    assert.equal(gate({pool}).status,503);assert.deepEqual(gate({pool}).calls,[]);
  }
});
test("direct holdings and cash writers and unrelated transaction writes remain held",()=>{
  for(const [method,path] of [["POST","/user-portfolio"],["POST","/user-cash"],["PUT","/user-cash"],
    ["POST","/transactions"],["DELETE","/transactions/history"],
    ["PUT","/user-portfolio/authoritative-snapshot/extra"],["DELETE","/user-brokers"]]){
    assert.deepEqual(gate({method,path}),{status:503,code:"REAL_LOCAL_UAT_ROUTE_HELD",calls:[]});
  }
});
test("deployed upload policy and ordinary protected read remain unchanged",()=>{
  for(const [method,path] of paths){
    assert.deepEqual(gate({env:{...deployed,REAL_LOCAL_UPLOAD_ENABLED:"true",REAL_LOCAL_UPLOAD_OWNER_ID:foreign},method,path}),
      {status:200,code:"NEXT",calls:["AUTH","GRANT","ROUTE"]});
  }
  assert.deepEqual(gate({method:"GET",path:"/user-portfolio",userId:foreign}),
    {status:200,code:"NEXT",calls:["AUTH","GRANT","ROUTE"]});
});
