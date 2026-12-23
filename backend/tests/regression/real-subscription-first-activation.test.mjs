import test from "node:test";
import assert from "node:assert/strict";
import { createRealSubscriptionAdmin } from "../../src/modules/auth/realSubscriptionAdmin.p9h29f.candidate.js";
import { createRealSubscriptionPostgresCandidate } from "../../src/modules/auth/realSubscriptionAdmin.postgres.p9h29f.candidate.js";
const now="2026-12-23T12:00:00.000Z";
const actor={id:"11111111-1111-4111-8111-111111111111",role:"ADMIN",status:"ACTIVE"};
const target={id:"22222222-2222-4222-8222-222222222222",role:"USER",status:"ACTIVE"};
const input={actor,targetUserId:target.id,reason:"Dedicated local UAT"};
function fixture(failAudit=false){
 const events=[];
 let audit, values;
 const client={
  async query(sql,args=[]){
   const q=sql.replace(/\s+/g," ").trim();
   if(q.startsWith("SELECT id, role, status")) {
    assert([actor.id,target.id].includes(args[0]));
    return {rows:[args[0]===actor.id?actor:target]};
   }
   if(q.startsWith("SELECT user_id, product_scope"))return {rows:[]};
   if(q.startsWith("INSERT INTO public.real_subscription_entitlements")){
    events.push("SAVE");values=args;return {rowCount:1,rows:[{user_id:target.id}]};
   }
   if(q.startsWith("UPDATE public.auth_real_grants")){events.push("REVOKE");return {rowCount:0};}
   if(q==="COMMIT"||q==="ROLLBACK"){events.push(q);return {rows:[]};}
   if(q==="BEGIN"||q.startsWith("SET LOCAL "))return {rows:[]};
   assert.fail("unexpected query: "+q);
  },
  release(){events.push("RELEASE");}
 };
 const adapter=createRealSubscriptionPostgresCandidate({
  pool:{async connect(){return client;}},
  appendAudit:async(event,db)=>{
   assert.equal(db,client);audit=event;events.push("AUDIT");
   if(failAudit)throw Error("test audit failure");
   return {id:"33333333-3333-4333-8333-333333333333",...event};
  },
  clock:()=>Date.parse(now)
 });
 return {service:createRealSubscriptionAdmin({adapter,clock:()=>new Date(now)}),events,
    get audit(){return audit;},get values(){return values;}};
}
test("new REAL entitlement commits exactly version one, with absent before-state and atomic audit",async()=>{
 const f=fixture();
 const expiry="2027-01-22T12:00:00.000Z";
 const result=await f.service.activate({...input,expiresAt:expiry});
 assert.equal(result.version,1);assert.equal(result.status,"ACTIVE");
 assert.deepEqual(f.events,["SAVE","REVOKE","AUDIT","COMMIT","RELEASE"]);
 assert.equal(f.values[0],target.id);assert.equal(f.values[1],"REAL_INVESTOR");
 assert.equal(f.values[2],"ACTIVE");assert.equal(f.values[3],"ADMIN_UAT");
 assert.equal(f.values[4],1);assert.equal(f.values[5].toISOString(),now);
 assert.equal(f.values[6].toISOString(),expiry);assert.equal(f.values[7],null);
 assert.equal(f.audit.beforeState,null);assert.equal(f.audit.targetId,target.id);
 assert.equal(f.audit.action,"REAL_ENTITLEMENT_ACTIVATE");
});
test("first activation beyond 30 days returns explicit validation and never saves",async()=>{
 const f=fixture();
 await assert.rejects(f.service.activate({...input,expiresAt:"2027-01-22T12:00:00.001Z"}),
   {code:"REAL_ADMIN_EXPIRY_WINDOW_EXCEEDED"});
 assert.deepEqual(f.events,["ROLLBACK","RELEASE"]);
});
test("first activation audit failure rolls back entire entitlement transaction",async()=>{
 const f=fixture(true);
 await assert.rejects(f.service.activate({...input,expiresAt:"2027-01-06T12:00:00.000Z"}),/test audit failure/);
 assert.deepEqual(f.events,["SAVE","REVOKE","AUDIT","ROLLBACK","RELEASE"]);
});
