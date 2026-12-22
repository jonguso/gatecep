import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import {createPracticeGoalDetailsClient} from "../../../mobile/src/features/wealth-journey/practiceGoalDetailsClient.js";
const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const context={authority:"SERVER_PRACTICE_OMS_CACHE",ownerId:owner,productScope:"PRACTICE",
  investorDNA:{goal:"WEALTH_GROWTH"}};
const current={ownerId:owner,role:"USER",productMode:"PRACTICE",token:"fixture-token"};
const input={name:"Growth",targetAmount:"1250000",targetDate:"2027-03-31"};
const now="2026-12-21T12:00:00.000Z";
const reply=(status,data)=>({status,ok:status>=200&&status<300,json:async()=>data});
function fixture(){
  const store=new Map(),calls=[];
  let sess={...current},enabled=true,override=null;
  const fetchImpl=async(url,opts)=>{
    calls.push({url,opts});
    assert.equal(url,"http://127.0.0.1:4000/investor-dna/"+owner+"/practice-goals");
    assert.equal(opts.headers.Authorization,"Bearer "+current.token);
    assert.equal(opts.redirect,"error"); assert.equal(opts.cache,"no-store");assert.equal(opts.credentials,"omit");
    if(override)return override(url,opts);
    if(opts.method==="GET")return reply(200,{ok:true,ownerId:owner,productScope:"PRACTICE",goals:[...store.values()]});
    const cmd=JSON.parse(opts.body);
    assert.deepEqual(Object.keys(cmd),["id","name","targetAmount","targetDate","expectedRevision"]);
    const old=store.get(cmd.id);
    if((old?.revision??0)!==cmd.expectedRevision)return reply(409,{ok:false,code:"PRACTICE_GOAL_REVISION_CONFLICT"});
    const g={id:cmd.id,name:cmd.name,targetAmount:cmd.targetAmount,targetDate:cmd.targetDate,currency:"KES",priority:"MEDIUM",
      revision:cmd.expectedRevision+1,source:"SERVER_PRACTICE_GOALS",updatedAt:now};
    store.set(g.id,g);return reply(200,{ok:true,ownerId:owner,productScope:"PRACTICE",goal:g});
  };
  const client=(options={})=>createPracticeGoalDetailsClient({enabled:()=>enabled,readSession:async()=>sess,
    apiUrl:"http://127.0.0.1:4000",fetchImpl,...options});
  return {client,store,calls,setSession:x=>sess=x,setEnabled:x=>enabled=x,setOverride:x=>override=x};
}
test("new browser restores saved scoped goal by stable id without a local cache, including after a rename",async()=>{
  const f=fixture(),a=f.client(),b=f.client();
  const draft=await a.open(context,{name:"WEALTH_GROWTH"});
  assert.equal(draft.id,"GOAL_WEALTH_GROWTH");assert.equal(draft.targetAmount,null);
  assert.equal(draft.revision,0);assert.equal(draft.productScope,"PRACTICE");
  assert.deepEqual(Object.keys(draft.editAuthority),[]);
  const saved=await a.save(context,draft.editAuthority,{...input,goalId:draft.id});
  assert.equal(saved.revision,1);
  const restored=await b.open(context,{goalId:draft.id,name:"WEALTH_GROWTH"});
  assert.equal(restored.name,"Growth");assert.equal(restored.targetAmount,1250000);assert.equal(restored.targetDate,"2027-03-31");
  assert.equal((await b.open(context,{})).revision,1);
  assert.deepEqual(await f.client().list(context),[saved]);
  assert.equal(f.calls.filter(x=>x.opts.method==="POST").length,1);
});
test("stale editor carries original revision and cannot overwrite or blindly retry",async()=>{
  const f=fixture(),a=f.client(),b=f.client();
  const one=await a.open(context,{}),two=await b.open(context,{});
  await a.save(context,one.editAuthority,input);
  await assert.rejects(b.save(context,two.editAuthority,{...input,targetAmount:"1"}),{code:"PRACTICE_GOAL_REVISION_CONFLICT"});
  await assert.rejects(b.save(context,two.editAuthority,input),{code:"PRACTICE_GOAL_RELOAD_REQUIRED"});
  const fresh=await b.open(context,{goalId:one.id});
  const saved=await b.save(context,fresh.editAuthority,{...input,targetAmount:"1300000"});
  assert.equal(saved.revision,2);assert.equal(saved.targetAmount,1300000);
});
test("user, token, role and product transition between opening and saving never issue a POST",async()=>{
  for(const change of [{ownerId:other},{token:"new-token"},{role:"ADMIN"},{productMode:"REAL"}]){
    const f=fixture(),c=f.client(),open=await c.open(context,{});
    f.setSession({...current,...change});
    await assert.rejects(c.save(context,open.editAuthority,input),{code:"PRACTICE_GOAL_SESSION_CHANGED"});
    assert.equal(f.calls.filter(x=>x.opts.method==="POST").length,0);
  }
});
test("scope or owner mismatch rejects before fetch; no forged edit authority or cross-client ticket accepted",async()=>{
  const f=fixture(),c=f.client();
  for(const ctx of [{...context,productScope:"REAL"},{...context,authority:"LEGACY"},{...context,ownerId:other}])
    await assert.rejects(c.list(ctx),{code:"PRACTICE_GOAL_SESSION_CHANGED"});
  assert.equal(f.calls.length,0);
  const open=await c.open(context,{});
  await assert.rejects(c.save(context,{},input),{code:"PRACTICE_GOAL_SESSION_CHANGED"});
  await assert.rejects(f.client().save(context,open.editAuthority,input),{code:"PRACTICE_GOAL_SESSION_CHANGED"});
});
test("invalid goal fields reject before POST; valid UTC date and fractional amount accepted",async()=>{
  const f=fixture(),c=f.client(),open=await c.open(context,{});
  for(const invalid of [{targetDate:"2027-02-30"},{targetAmount:"1e3"},{targetAmount:"0"},{targetAmount:"0.001"},
    {name:" "},{targetAmount:"1000000000000"},{targetDate:"0000-01-01"}])
    await assert.rejects(c.save(context,open.editAuthority,{...input,...invalid}),{code:"PRACTICE_GOAL_INPUT_INVALID"});
  assert.equal(f.calls.filter(x=>x.opts.method==="POST").length,0);
  const saved=await c.save(context,open.editAuthority,{...input,targetAmount:"1250.50",targetDate:"2028-02-29"});
  assert.equal(saved.targetAmount,1250.5);
});
test("nonlocal API origins, path, credentials or disabled activation never send credentials",async()=>{
  const f=fixture();
  for(const apiUrl of ["https://example.org","http://127.0.0.1:4000/not-api","http://user:pass@localhost:4000",
    "http://localhost:4000?x=1",undefined]){
    await assert.rejects(f.client({apiUrl}).list(context),{code:"PRACTICE_GOALS_LOCAL_ONLY"});
  }
  f.setEnabled(false);await assert.rejects(f.client().list(context),{code:"PRACTICE_GOALS_LOCAL_ONLY"});
  assert.equal(f.calls.length,0);
});
test("foreign, malformed, unavailable or unauthorized server reads are not confused with an empty goal list",async()=>{
  const f=fixture(),c=f.client();
  for(const response of [
    reply(200,{ok:true,ownerId:other,productScope:"PRACTICE",goals:[]}),
    reply(200,{ok:true,ownerId:owner,productScope:"REAL",goals:[]}),
    reply(200,{ok:true,ownerId:owner,productScope:"PRACTICE",goals:[{id:"GOAL_1"}]}),
    reply(503,{ok:false,code:"PRACTICE_GOALS_UNAVAILABLE"})
  ]){f.setOverride(()=>response);await assert.rejects(c.list(context),{code:"PRACTICE_GOALS_UNAVAILABLE"});}
  f.setOverride(()=>reply(401,{ok:false}));await assert.rejects(c.list(context),{code:"PRACTICE_GOAL_SESSION_CHANGED"});
});
test("uncertain save requires a fresh read and never sends an automatic second POST",async()=>{
  const f=fixture(),c=f.client(),open=await c.open(context,{});
  f.setOverride(()=>{throw Error("socket disconnected");});
  await assert.rejects(c.save(context,open.editAuthority,input),{code:"PRACTICE_GOAL_COMMIT_UNCONFIRMED"});
  await assert.rejects(c.save(context,open.editAuthority,input),{code:"PRACTICE_GOAL_RELOAD_REQUIRED"});
  assert.equal(f.calls.filter(x=>x.opts.method==="POST").length,1);
});
test("session change while reading response prevents old owner data from being displayed",async()=>{
  const f=fixture(),c=f.client();
  f.setOverride(()=>({status:200,ok:true,json:async()=>{
    f.setSession({...current,ownerId:other});
    return {ok:true,ownerId:owner,productScope:"PRACTICE",goals:[]};
  }}));
  await assert.rejects(c.open(context,{}),{code:"PRACTICE_GOAL_SESSION_CHANGED"});
});
test("only scoped editor integration is enabled, without changing existing REAL goal writer or investor context",()=>{
  const read=p=>fs.readFileSync(new URL("../../../"+p,import.meta.url),"utf8");
  const service=read("mobile/src/features/wealth-journey/goalDetailsService.js");
  const runtime=read("mobile/src/features/wealth-journey/practiceGoalDetailsRuntime.js");
  const editor=read("mobile/app/goal-details-edit.js");
  assert.match(service,/authority === "SERVER_PRACTICE_OMS_CACHE" && persistentPracticeGoalsEnabled\(\)/);
  assert.match(service,/return saveServerPracticeGoal\(context, editAuthority,/);
  assert.match(service,/PRACTICE_GOAL_PERSISTENCE_HELD/);
  assert.match(service,/userSetItem\("investorProfile", JSON.stringify\(updatedProfile\)\)/);
  assert.match(runtime,/verifyScopedPracticeSession\(\)/);
  assert.match(runtime,/EXPO_PUBLIC_PRACTICE_LOCAL_GOALS_ENABLED/);
  assert.match(editor,/editAuthority: loadedGoal.editAuthority/);
  assert.match(editor,/loadedRequestKey !== requestKey/);
  assert.match(editor,/Reload Goal Details/);
});
