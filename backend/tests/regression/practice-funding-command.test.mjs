import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import {createPracticeFundingCommand} from "../../src/modules/practice-state/practiceFundingCommand.js";
import {createPracticeFundingPostHandler,assertLocalFundingEnabled} from "../../src/modules/practice-state/localPracticeFunding.http.js";
import {practiceSnapshotDigest,validatePracticeSnapshot} from "../../src/modules/practice-state/practiceAccountState.repository.candidate.js";
import {createLocalPracticeStateTransaction} from "../../src/modules/practice-state/localPracticeStateTransaction.candidate.js";
import {classifyRealRequestPath} from "../../src/middleware/realRoutePolicy.j4b2r28b2i.js";

const owner="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
const env={NODE_ENV:"development",UAT_RELEASE:"HOLD",REAL_DEPLOYED_UAT_ENABLED:"false",PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"true"};
const at="2026-12-21T08:00:00.000Z";
const clock=()=>new Date(at);
const oldMarker={kind:"PRACTICE_FUNDING",fingerprint:"PRACTICE_DEPOSIT:10000",type:"PRACTICE_DEPOSIT",
  amount:100,previousAvailableCash:100,availableCashAfter:200,appliedAt:at};
const eventFrom=(id,marker)=>({id:"practice-funding-"+id,operationId:id,operationFingerprint:marker.fingerprint,
  type:marker.type,amount:marker.amount,previousAvailableCash:marker.previousAvailableCash,
  availableCashAfter:marker.availableCashAfter,source:"GATECEP_PRACTICE_FUNDS",isPractice:true,affectsRealCash:false,createdAt:marker.appliedAt});
const oldEvent=eventFrom("old",oldMarker);
const snapshot={
  practicePortfolio:JSON.stringify({ownerId:owner,productScope:"PRACTICE",
    type:"GATECEP_PRACTICE_PORTFOLIO",status:"ACTIVE",availableCash:200,
    practiceRevision:13,holdings:[{symbol:"TEST",quantity:2}],
    practiceOperations:{old:oldMarker},practiceSettlements:{closed:{quantity:2}}}),
  practiceFundingEvents:JSON.stringify([oldEvent]),
  practiceSimulatedTrades:'[{"id":"trade"}]',practiceExecutionHistory:'{"order":{"status":"COMPLETED"}}',
  practicePendingFundingIntent:null,practiceCorporateActionProjections:null
};
const initial={ownerId:owner,productScope:"PRACTICE",stateRevision:1,source:"LOCAL_UAT_LEGACY_BASELINE",
  snapshotVersion:1,snapshot,sha256:practiceSnapshotDigest(owner,snapshot)};
function error(code){const e=new Error(code);e.code=code;return e;}
const command=(state=initial,changes={})=>({operationId:"next",type:"PRACTICE_DEPOSIT",amount:25.25,
  expectedRevision:state.stateRevision,expectedSha256:state.sha256,...changes});

function fixture(state=initial){
  const f={state:structuredClone(state),writes:0,reads:0,mutations:0};
  const mutate=async(expected,calculate)=>{
    f.mutations++;
    if(expected.ownerId!==f.state.ownerId || expected.expectedRevision!==f.state.stateRevision ||
      expected.expectedSha256!==f.state.sha256)throw error("PRACTICE_STATE_STALE_REVISION");
    const next=validatePracticeSnapshot(owner,await calculate(f.state));
    const sha256=practiceSnapshotDigest(owner,next);
    const changed=sha256!==f.state.sha256;
    if(changed){
      f.state={...f.state,stateRevision:f.state.stateRevision+1,snapshot:next,sha256};f.writes++;
    }
    if(f.lostCommit && changed)throw error("PRACTICE_STATE_COMMIT_UNCONFIRMED");
    return {changed,state:f.state};
  };
  f.fund=createPracticeFundingCommand({mutate,read:async id=>{assert.equal(id,owner);f.reads++;return f.state;},
    assertEnabled:()=>assertLocalFundingEnabled(env),clock});
  return f;
}

test("existing simulated deposit behavior and exact evidence commit together",async()=>{
  const f=fixture(),out=await f.fund(owner,command());
  const p=JSON.parse(out.state.snapshot.practicePortfolio);
  assert.equal(out.state.stateRevision,2);assert.equal(p.practiceRevision,14);
  assert.equal(p.availableCash,225.25);assert.equal(p.lastActivityType,"PRACTICE_DEPOSIT");
  assert.deepEqual(p.practiceOperations.old,oldMarker);
  assert.deepEqual(p.practiceSettlements,{closed:{quantity:2}});
  const marker=p.practiceOperations.next;
  assert.deepEqual(marker,{kind:"PRACTICE_FUNDING",fingerprint:"PRACTICE_DEPOSIT:2525",type:"PRACTICE_DEPOSIT",
    amount:25.25,previousAvailableCash:200,availableCashAfter:225.25,appliedAt:at});
  assert.deepEqual(out.result.event,eventFrom("next",marker));
  assert.deepEqual(JSON.parse(out.state.snapshot.practiceFundingEvents),[out.result.event,oldEvent]);
  assert.equal(out.result.verified,true);assert.equal(out.changed,true);assert.equal(f.writes,1);
  for(const key of ["practiceSimulatedTrades","practiceExecutionHistory","practiceCorporateActionProjections","practicePendingFundingIntent"])
    assert.equal(out.state.snapshot[key],snapshot[key]);
  assert.deepEqual(p.holdings,JSON.parse(snapshot.practicePortfolio).holdings);
});

test("withdrawal uses exact cent arithmetic, insufficient cash rejects without write",async()=>{
  const f=fixture();
  await assert.rejects(f.fund(owner,command(initial,{type:"PRACTICE_WITHDRAWAL",amount:200.01})),/INSUFFICIENT_PRACTICE_CASH/);
  assert.equal(f.writes,0);
  const out=await f.fund(owner,command(initial,{type:"PRACTICE_WITHDRAWAL",amount:200}));
  assert.equal(out.result.currentAvailableCash,0);
  assert.equal(JSON.parse(out.state.snapshot.practicePortfolio).availableCash,0);
  assert.equal(out.result.event.affectsRealCash,false);
});

test("same operation on stale or current revision never adds cash twice; distinct stale operation requires refresh",async()=>{
  const f=fixture();const first=await f.fund(owner,command());
  const retry=await f.fund(owner,command());
  assert.equal(retry.changed,false);assert.equal(retry.result.alreadyApplied,true);
  assert.equal(retry.state.sha256,first.state.sha256);assert.equal(f.writes,1);
  const sameCurrent=await f.fund(owner,command(first.state));
  assert.equal(sameCurrent.changed,false);assert.equal(f.writes,1);
  await assert.rejects(f.fund(owner,command(initial,{operationId:"different"})),/PRACTICE_STATE_STALE_REVISION/);
  await assert.rejects(f.fund(owner,command(initial,{amount:26})),/PRACTICE_OPERATION_CONFLICT/);
  assert.equal(f.writes,1);
});

test("lost confirmation requires retry of same operation; current balance stays authoritative",async()=>{
  const f=fixture();f.lostCommit=true;
  await assert.rejects(f.fund(owner,command()),/PRACTICE_STATE_COMMIT_UNCONFIRMED/);
  f.lostCommit=false;
  const another=await f.fund(owner,command(f.state,{operationId:"second",amount:10}));
  const replay=await f.fund(owner,command());
  assert.equal(replay.result.event.availableCashAfter,225.25);
  assert.equal(replay.result.currentAvailableCash,235.25);
  assert.equal(replay.state.sha256,another.state.sha256);
  assert.equal(f.writes,2);
});

test("proven missing historical evidence reconstructed without adding historic cash twice",async()=>{
  const raw={...snapshot,practiceFundingEvents:"[]"};
  const state={...initial,snapshot:raw,sha256:practiceSnapshotDigest(owner,raw)};
  const f=fixture(state);
  const out=await f.fund(owner,command(state,{operationId:"old",amount:100}));
  assert.equal(out.result.alreadyApplied,true);
  assert.equal(out.result.currentAvailableCash,200);
  assert.equal(out.state.snapshot.practicePortfolio,snapshot.practicePortfolio);
  assert.equal(JSON.parse(out.state.snapshot.practiceFundingEvents).length,1);
  assert.equal(out.state.stateRevision,2);
});

test("conflicting or duplicate historical evidence denies entire command without committing",async()=>{
  for(const events of [[oldEvent,oldEvent],[{...oldEvent,availableCashAfter:201}]]){
    const raw={...snapshot,practiceFundingEvents:JSON.stringify(events)};
    const state={...initial,snapshot:raw,sha256:practiceSnapshotDigest(owner,raw)};
    const f=fixture(state);
    await assert.rejects(f.fund(owner,command(state)),/DUPLICATE_PRACTICE_FUNDING_EVIDENCE|PRACTICE_EVIDENCE_CONFLICT/);
    assert.equal(f.writes,0);assert.equal(f.state.sha256,state.sha256);
  }
});

test("only strict command fields, safe correlation ID, valid cents and revision accepted before storage",async()=>{
  const f=fixture();
  for(const changes of [{amount:0},{amount:-1},{amount:1.001},{amount:"25"},{amount:null},{amount:Infinity},
      {operationId:"constructor"},{operationId:"a/b"},{type:"REAL_DEPOSIT"},
      {expectedRevision:0},{expectedSha256:"bad"},{ownerId:other},{snapshot},{availableCash:1}]){
    await assert.rejects(f.fund(owner,command(initial,changes)),/INVALID_PRACTICE_/);
  }
  assert.equal(f.mutations,0);assert.equal(f.reads,0);
});

function res(){
  return {headers:{},statusCode:200,body:null,set(k,v){this.headers[k]=v;return this;},
    status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}};
}
function req(changes={}){return {method:"POST",user:{id:owner,role:"USER"},params:{userId:owner},query:{},body:command(),...changes};}
async function call(handler,request=req()){const response=res();await handler(request,response);return response;}

test("authenticated endpoint returns verified state and no-store; wrong role/owner/method denied before calling fund",async()=>{
  const f=fixture(),handler=createPracticeFundingPostHandler({fund:f.fund,env});
  for(const [changes,status] of [
    [{method:"GET"},405],[{user:null},401],[{user:{id:owner,role:"ADMIN"}},403],
    [{params:{userId:other}},403],[{query:{ownerId:other}},400],[{body:{...command(),productScope:"REAL"}},400]
  ])assert.equal((await call(handler,req(changes))).statusCode,status);
  assert.equal(f.mutations,0);
  const result=await call(handler);
  assert.equal(result.statusCode,200);assert.equal(result.body.ok,true);
  assert.equal(result.body.result.verified,true);assert.equal(result.body.state.stateRevision,2);
  assert.match(result.headers["Cache-Control"],/no-store/);
});

test("default hold and deployed/CI contexts deny command before database; errors never disclose internals",async()=>{
  const f=fixture();
  for(const change of [{PRACTICE_LOCAL_STATE_MUTATION_ENABLED:"false"},{PRACTICE_LOCAL_STATE_MUTATION_ENABLED:undefined},
      {NODE_ENV:"production"},{UAT_RELEASE:"AUTHORIZED"},{RAILWAY_PROJECT_ID:"x"},{CI:"true"},{REAL_DEPLOYED_UAT_ENABLED:"true"}]){
    const result=await call(createPracticeFundingPostHandler({fund:f.fund,env:{...env,...change}}));
    assert.equal(result.statusCode,503);assert.equal(result.body.code,"PRACTICE_STATE_MUTATION_LOCAL_ONLY");
  }
  assert.equal(f.mutations,0);
  const secret=await call(createPracticeFundingPostHandler({env,fund:async()=>{throw Error("private database message");}}));
  assert.deepEqual(secret.body,{ok:false,code:"PRACTICE_FUNDING_UNAVAILABLE"});
});

test("real transaction adapter and funding command compose cash and evidence in one UPDATE and COMMIT",async()=>{
  const queries=[]; let updated;
  const row={owner_id:owner,product_scope:"PRACTICE",state_revision:"1",state_origin:initial.source,
    snapshot_version:1,snapshot_payload:snapshot,snapshot_sha256:initial.sha256};
  const pool={options:{host:"::1",port:5432,database:"gatecep_trader"},connect:async()=>({
    async query(sql,args){
      queries.push(sql);
      if(sql.startsWith("BEGIN")||sql.startsWith("SET LOCAL")||sql==="COMMIT"||sql==="ROLLBACK")return {rows:[]};
      if(sql.includes("current_database()"))return {rows:[{database_name:"gatecep_trader",server_address:"::1",server_port:5432,read_only:"off"}]};
      if(sql.includes("FROM public.auth_users"))return {rows:[{owner_id:owner,role:"USER",status:"ACTIVE"}]};
      if(sql.includes("FROM public.investor_dna_profiles"))return {rows:[{owner_id:owner,product_scope:"PRACTICE",payload_type:"object"}]};
      if(sql.startsWith("SELECT") && sql.endsWith("FOR UPDATE"))return {rows:[row]};
      if(sql.startsWith("UPDATE public.practice_account_states")){
        assert.deepEqual(args.slice(0,3),[owner,1,initial.sha256]);
        updated={...row,state_revision:"2",snapshot_payload:JSON.parse(args[3]),snapshot_sha256:args[4]};
        return {rows:[updated]};
      }
      throw Error("unexpected SQL");
    }, release:()=>{}
  })};
  const mutate=createLocalPracticeStateTransaction({pool,env,lookup:async()=>[{address:"::1"}]});
  const fund=createPracticeFundingCommand({mutate,read:async()=>assert.fail("unnecessary replay read"),
    assertEnabled:()=>assertLocalFundingEnabled(env),clock});
  const out=await fund(owner,command());
  assert.equal(queries.filter(sql=>sql.startsWith("UPDATE")).length,1);
  assert.equal(queries.at(-1),"COMMIT");
  assert.deepEqual(updated.snapshot_payload,out.state.snapshot);
  assert.equal(JSON.parse(updated.snapshot_payload.practicePortfolio).availableCash,225.25);
  assert.equal(JSON.parse(updated.snapshot_payload.practiceFundingEvents).length,2);
});

test("funding kernel is mechanically derived from established service; actual route is scoped USER only",()=>{
  const source=fs.readFileSync(new URL("../../../mobile/src/features/investor/practiceFundingTransactionService.js",import.meta.url),"utf8")
    .replace(/\r\n/g,"\n").trimEnd()+"\n";
  const derived=source.replace('import {\n  withPracticePortfolioTransaction\n} from "./practicePortfolioTransactionAdapter";',
    '// Dependency-injected copy of the existing simulation funding rules.\nexport function createPracticeFundingKernel(withPracticePortfolioTransaction, clock = () => new Date()) {')
    .replace("export async function inspectAndRecoverPracticeFunding","async function inspectAndRecoverPracticeFunding")
    .replace("export async function applyPracticeFunding","async function applyPracticeFunding")
    .replace("new Date().toISOString()","clock().toISOString()")+
    "\nreturn Object.freeze({ inspectAndRecoverPracticeFunding, applyPracticeFunding });\n}\n";
  assert.equal(fs.readFileSync(new URL("../../src/modules/practice-state/practiceFundingKernel.js",import.meta.url),"utf8"),derived);
  const route=fs.readFileSync(new URL("../../src/modules/investor-dna/investorDNA.routes.js",import.meta.url),"utf8");
  const ctrl=fs.readFileSync(new URL("../../src/modules/practice-state/practiceFunding.controller.js",import.meta.url),"utf8");
  assert.ok(route.indexOf('router.use(authRequired, requireRole("USER"));')<route.indexOf('router.post("/:userId/practice-state/funding", postPracticeFunding);'));
  assert.match(ctrl,/mutate:createLocalPracticeStateTransaction\(\{pool\}\)/);
  assert.match(ctrl,/read:createLocalPracticeAccountStateReader\(\{pool\}\)/);
  assert.equal(classifyRealRequestPath("/investor-dna/"+owner+"/practice-state/funding"),"OTHER");
  assert.equal(classifyRealRequestPath("/user-portfolio"),"REAL");
});
