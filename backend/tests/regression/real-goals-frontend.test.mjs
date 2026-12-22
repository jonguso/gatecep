import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createRealGoalDetailsClient} from "../../../mobile/src/features/wealth-journey/realGoalDetailsClient.js";
const owner="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
const grant="a".repeat(64);
const goal={id:"GOAL_GROWTH",name:"Growth",targetAmount:1250000,targetDate:"2027-03-31",
  currency:"KES",priority:"MEDIUM",source:"SERVER_REAL_GOALS",revision:2,updatedAt:"2026-12-22T00:00:00Z"};
const input={goalId:goal.id,name:goal.name,targetAmount:"1300000.25",targetDate:goal.targetDate};
const reply=(data,status=200)=>({ok:status===200,status,json:async()=>data});
const envelope=(g=[goal])=>({ok:true,ownerId:owner,productScope:"REAL",goals:g});
function fixture({goals=[goal],url="http://127.0.0.1:4000",enabled=true}={}){
  let session={ownerId:owner,role:"USER",productMode:"REAL",token:"token",grant,expiry:5000};
  let now=1000, response=null, active=enabled, calls=[];
  const client=createRealGoalDetailsClient({readSession:async()=>({...session}),enabled:()=>active,apiUrl:url,now:()=>now,
    fetchImpl:async(url,opts)=>{
      calls.push({url,opts});
      if(response)return response(url,opts);
      if(opts.method==="GET")return reply(envelope(goals));
      const cmd=JSON.parse(opts.body);
      return reply({ok:true,ownerId:owner,productScope:"REAL",goal:{...goal,id:cmd.id,name:cmd.name,
        targetAmount:cmd.targetAmount,targetDate:cmd.targetDate,revision:cmd.expectedRevision+1}});
    }});
  return {client,calls,setSession:p=>Object.assign(session,p),setTime:t=>{now=t;},setResponse:r=>{response=r;},
    setEnabled:v=>{active=v;}};
}
test("REAL editor reads server, uses bearer and REAL grant, and updates exact revision",async()=>{
  const {client,calls}=fixture();
  const loaded=await client.open({goalId:goal.id});
  assert.equal(loaded.productScope,"REAL");assert.equal(loaded.targetAmount,1250000);assert.equal(loaded.revision,2);
  assert.equal(loaded.grantExpiresAt,5000);
  assert.deepEqual(loaded.editAuthority,{});
  assert.equal((await client.save(loaded.editAuthority,input)).revision,3);
  assert.equal(calls.length,2);
  for(const {url,opts} of calls){
    assert.equal(url,"http://127.0.0.1:4000/real-goals");assert.equal(opts.headers.Authorization,"Bearer token");
    assert.equal(opts.headers["X-Real-Grant"],grant);assert.equal(opts.redirect,"error");
    assert.equal(opts.credentials,"omit");assert.equal(opts.cache,"no-store");
  }
  assert.deepEqual(JSON.parse(calls[1].opts.body),{id:goal.id,name:goal.name,targetAmount:1300000.25,targetDate:goal.targetDate,expectedRevision:2});
  await assert.rejects(client.save(loaded.editAuthority,input),{code:"REAL_GOAL_RELOAD_REQUIRED"});
});
test("fresh browser reads existing data; empty server begins an unsized explicit new goal only",async()=>{
  const second=fixture().client;assert.deepEqual(await second.list(),[goal]);
  const {client,calls}=fixture({goals:[]});const fresh=await client.open({name:"Growth"});
  assert.equal(fresh.id,goal.id);assert.equal(fresh.targetAmount,null);assert.equal(fresh.targetDate,null);
  assert.equal(fresh.revision,0);assert.equal(calls.length,1);
  assert.equal((await client.save(fresh.editAuthority,input)).revision,1);
  assert.equal(JSON.parse(calls[1].opts.body).expectedRevision,0);
});
test("REAL requests fail closed for disabled flag, nonlocal URL, Practice or ADMIN, missing and expired grant",async()=>{
  for(const f of [fixture({enabled:false}),fixture({url:"https://example.test"}),fixture({url:"http://localhost:4000/other"})]){
    await assert.rejects(f.client.list(),{code:"REAL_GOALS_LOCAL_ONLY"});assert.equal(f.calls.length,0);
  }
  for(const change of [{role:"ADMIN"},{productMode:"PRACTICE"},{ownerId:null},{token:""}]){
    const f=fixture();f.setSession(change);
    await assert.rejects(f.client.list(),{code:"REAL_GOAL_SESSION_CHANGED"});assert.equal(f.calls.length,0);
  }
  for(const change of [{grant:null},{grant:"invalid"},{expiry:1000}]){
    const f=fixture();f.setSession(change);
    await assert.rejects(f.client.list(),{code:"REAL_STEP_UP_REQUIRED"});assert.equal(f.calls.length,0);
  }
});
test("mode, owner, token, grant or expiry changes invalidate REAL edit authority before any POST",async()=>{
  for(const change of [{productMode:"PRACTICE"},{ownerId:other},{token:"different"},{grant:"b".repeat(64)},{expiry:6000}]){
    const f=fixture();const g=await f.client.open({goalId:goal.id});f.setSession(change);
    await assert.rejects(f.client.verifyEdit(g.editAuthority),{code:"REAL_GOAL_SESSION_CHANGED"});
    await assert.rejects(f.client.save(g.editAuthority,input),{code:"REAL_GOAL_SESSION_CHANGED"});assert.equal(f.calls.length,1);
  }
  const f=fixture();const g=await f.client.open();f.setTime(5000);
  await assert.rejects(f.client.save(g.editAuthority,input),{code:"REAL_STEP_UP_REQUIRED"});
  assert.equal(f.calls.length,1);
  await assert.rejects(fixture().client.save({},input),{code:"REAL_GOAL_SESSION_CHANGED"});
});
test("changed or expired session during fetch or body parsing never releases a REAL response",async()=>{
  for(const phase of [0,1]){
    const f=fixture();
    f.setResponse(()=>{if(phase===0)f.setSession({ownerId:other});
      return {ok:true,status:200,json:async()=>{if(phase===1)f.setTime(5000);return envelope();}};});
    await assert.rejects(f.client.list(),{code:phase===0?"REAL_GOAL_SESSION_CHANGED":"REAL_STEP_UP_REQUIRED"});
  }
});
test("wrong owner/scope, duplicates, malformed goal and unavailable reads are not empty goals",async()=>{
  for(const data of [{...envelope(),ownerId:other},{...envelope(),productScope:"PRACTICE"},envelope([goal,goal]),
    envelope([{...goal,source:"INVESTOR_PROFILE"}]),envelope([{...goal,targetAmount:0}]),envelope([{...goal,targetDate:"2027-02-31"}])]){
    const f=fixture();f.setResponse(()=>reply(data));await assert.rejects(f.client.list(),{code:"REAL_GOALS_UNAVAILABLE"});
  }
  const f=fixture();f.setResponse(()=>reply({ok:false},503));await assert.rejects(f.client.open(),{code:"REAL_GOALS_UNAVAILABLE"});
});
test("unknown or ambiguous selection cannot silently overwrite another saved goal",async()=>{
  const f=fixture();
  await assert.rejects(f.client.open({goalId:"UNKNOWN",name:"Growth"}),{code:"REAL_GOAL_NOT_FOUND"});
  const m=fixture({goals:[goal,{...goal,id:"OTHER"}]});
  await assert.rejects(m.client.open({name:"Growth"}),{code:"REAL_GOAL_MATCH_AMBIGUOUS"});
  await assert.rejects(m.client.open(),{code:"REAL_GOAL_NOT_FOUND"});
  assert.equal((await m.client.open({goalId:"OTHER"})).id,"OTHER");
});
test("invalid input never sends a write; revision conflicts consume the ticket",async()=>{
  const f=fixture();const g=await f.client.open();
  for(const invalid of [{targetAmount:"12.001"},{targetAmount:0},{targetDate:"2027-02-30"},{name:""}]){
    await assert.rejects(f.client.save(g.editAuthority,{...input,...invalid}),{code:"REAL_GOAL_INPUT_INVALID"});
  }
  assert.equal(f.calls.length,1);
  f.setResponse(()=>reply({ok:false,code:"REAL_GOAL_REVISION_CONFLICT"},409));
  await assert.rejects(f.client.save(g.editAuthority,input),{code:"REAL_GOAL_REVISION_CONFLICT"});
  await assert.rejects(f.client.save(g.editAuthority,input),{code:"REAL_GOAL_RELOAD_REQUIRED"});assert.equal(f.calls.length,2);
});
test("uncertain save or invalid write response cannot be replayed without reload",async()=>{
  for(const response of [()=>{throw Error("offline");},()=>reply({ok:false},503),
    ()=>reply({ok:true,ownerId:other,productScope:"REAL",goal}),
    ()=>reply({ok:true,ownerId:owner,productScope:"REAL",goal})]){
    const f=fixture();const g=await f.client.open();f.setResponse(response);
    await assert.rejects(f.client.save(g.editAuthority,input),{code:"REAL_GOAL_COMMIT_UNCONFIRMED"});
    await assert.rejects(f.client.save(g.editAuthority,input),{code:"REAL_GOAL_RELOAD_REQUIRED"});assert.equal(f.calls.length,2);
  }
});
test("concurrent save attempts are blocked and an auth rejection never retries",async()=>{
  const f=fixture();const g=await f.client.open();
  let finish;f.setResponse(()=>new Promise(r=>{finish=r;}));
  const pending=f.client.save(g.editAuthority,input);
  await assert.rejects(f.client.save(g.editAuthority,input),{code:"REAL_GOAL_RELOAD_REQUIRED"});
  while(!finish)await new Promise(r=>setImmediate(r));
  finish(reply({ok:false,code:"REAL_STEP_UP_REQUIRED"},403));
  await assert.rejects(pending,{code:"REAL_STEP_UP_REQUIRED"});assert.equal(f.calls.length,2);
});
test("active editor and canonical REAL/provider paths use authority before any legacy goal fallback",()=>{
  const read=p=>fs.readFileSync(new URL("../../../"+p,import.meta.url),"utf8").replace(/\r\n/g,"\n");
  const root="mobile/src/features/wealth-journey/";
  const service=read(root+"goalDetailsService.js"),canonical=read(root+"canonicalRealWealthContextService.js");
  const provider=read(root+"realGatecepWealthJourneyProviders.js"),runtime=read(root+"realWealthJourneyRuntime.js");
  const adapter=read(root+"realGoalDetailsRuntime.js"),editor=read("mobile/app/goal-details-edit.js");
  assert.ok(service.indexOf('return openServerRealGoal(')<service.indexOf('const profile = context?.storedProfile'));
  assert.ok(service.indexOf('return saveServerRealGoal(')<service.indexOf('await userSetItem("investorProfile"'));
  assert.match(service,/mode === "REAL" \|\| productScope === "REAL" \|\| isRealGoalEditAuthority/);
  assert.match(canonical,/realSession \? loadServerRealGoals\(realSession\)/);
  assert.match(canonical,/serverGoals.map\(goal => \(\{ ...normalizeTrackableGoal\(goal\), source: "SERVER_REAL_GOALS" \}\)\)/);
  assert.match(canonical,/bindCanonicalRealGoals\(investor, realSession, trackableGoals\)/);
  assert.match(provider,/if \(await readRealGoalMode\(\) === "REAL"\) return loadRealGoalsForProvider\(seedContext\);/);
  assert.match(runtime,/await verify\(\);\s*return reconcileWealthJourneyRuntimeResult\(raw\)/);
  assert.match(adapter,/const canonicalGoals=new WeakMap\(\)/);
  assert.match(adapter,/await captureRealGoalSession\(bound.session\)/);
  assert.match(adapter,/EXPO_PUBLIC_REAL_LOCAL_GOALS_ENABLED==="true"/);
  assert.match(editor,/boundRealRequest.current === requestKey/);
  assert.match(editor,/verifyRealGoalEditAuthority\(loadedGoal.editAuthority\)/);
  assert.match(editor,/setTimeout\(invalidate, Math.max\(0, loadedGoal.grantExpiresAt - Date.now\(\)\)\)/);
});
