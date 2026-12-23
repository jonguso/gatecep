import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { ensureLocalFirstRealBrokerProfile, localFirstRealBrokerProfileEnabled } from "../../src/modules/broker-links/localFirstRealBrokerProfile.js";
import { buildInvestorDNARecord } from "../../src/modules/investor-dna/investorDNA.service.js";

const owner="11111111-1111-4111-8111-111111111111";
const foreign="22222222-2222-4222-8222-222222222222";
const env={
  REAL_LOCAL_UPLOAD_OWNER_ID:owner,REAL_LOCAL_FIRST_BROKER_PROFILE_ENABLED:"true",
  REAL_LOCAL_UPLOAD_ENABLED:"true",REAL_LOCAL_UAT_ENABLED:"true",REAL_ACCESS_ENABLED:"true",
  REAL_LOCAL_DNA_ENABLED:"true",REAL_DEPLOYED_UAT_ENABLED:"false",
  NODE_ENV:"development",UAT_RELEASE:"HOLD",CI:"false",
  PGHOST:"::1",PGPORT:"5432",PGDATABASE:"gatecep_trader"
};
const input={goal:"WEALTH_GROWTH",timeHorizon:"5_PLUS_YEARS",marketDrop:"WAIT",
  contribution:"MONTHLY",experience:"BEGINNER",amount:5000};
const payload={...buildInvestorDNARecord(input),startingCapital:25000,confirmationSource:"INVESTOR_QUESTIONNAIRE"};
const created="2026-12-23T12:00:00.000Z";
const dnaRow={owner_id:owner,product_scope:"REAL",dna_payload:payload,created_at:created,updated_at:created};

function fixture({dna=dnaRow,authorized=true,db="gatecep_trader",existing=null,
  preexistingAssets=false,brokerConflict=false,brokerLinks=[]}={}){
  let profile=existing&&{...existing},before,committed=false,rolledBack=false,released=false;
  let links=brokerLinks.map(row=>({...row})),beforeLinks;
  const calls=[];
  const query=async(sql,args=[])=>{
    sql=sql.trim().replace(/\s+/g," ");calls.push({sql,args});
    if(sql==="BEGIN"){before=profile&&{...profile};beforeLinks=links.map(row=>({...row}));return {rows:[]};}
    if(sql==="COMMIT"){committed=true;return {rows:[]};}
    if(sql==="ROLLBACK"){rolledBack=true;profile=before;links=beforeLinks;return {rows:[]};}
    if(sql.startsWith("SELECT current_database()"))return {rows:[{db,addr:"::1",port:5432,ro:"off"}]};
    if(sql.startsWith("SELECT u.id::text"))return {rows:authorized?[{owner_id:owner}]:[]};
    if(sql.includes("FROM public.investor_dna_profiles")){
      assert.match(sql,/product_scope='REAL'/);assert.equal(args[0],owner);
      return {rows:dna?[dna]:[]};
    }
    if(sql.startsWith("SELECT cds_number")&&sql.includes("FROM public.investor_profiles"))
      return {rows:profile?[profile]:[]};
    if(sql.startsWith("INSERT INTO public.investor_profiles")){
      assert.match(sql,/ON CONFLICT \(user_id\) DO NOTHING/);
      assert.match(sql,/NULL,'UNVERIFIED',NULL/);
      assert.match(sql,/NOT EXISTS \(SELECT 1 FROM public.user_broker_links/);
      assert.match(sql,/NOT EXISTS \(SELECT 1 FROM public.user_portfolios/);
      assert.match(sql,/NOT EXISTS \(SELECT 1 FROM public.user_cash_balances/);
      assert.equal(args[1],owner);
      assert.deepEqual(args.slice(2),[input.goal,payload.riskProfile,input.experience,input.timeHorizon,input.contribution,payload.investorType]);
      if(!profile&&!preexistingAssets&&links.length===0)profile={cdsNumber:null,verificationStatus:"UNVERIFIED"};
      return {rows:[]};
    }
    if(sql.startsWith("SELECT broker, cds_number")){
      assert.match(sql,/client_number AS "clientNumber"/);
      assert.match(sql,/WHERE user_id = \$1 FOR UPDATE/);
      assert.equal(args[0],owner);
      return {rows:links.filter(row=>row.userId===owner).map(row=>({...row}))};
    }
    if(sql.startsWith("UPDATE public.investor_profiles")){
      assert.equal(args[0],owner);assert.match(sql,/cds_verification_status = 'UNVERIFIED'/);
      profile={cdsNumber:args[1],verificationStatus:"UNVERIFIED"};return {rows:[]};
    }
    if(sql.startsWith("INSERT INTO public.user_broker_links")){
      assert.match(sql,/ON CONFLICT \(user_id, broker, client_number, cds_number\)/);
      assert.match(sql,/DO UPDATE SET status = 'ACTIVE', updated_at = NOW\(\)/);
      assert.equal(args[1],owner);
      if(brokerConflict)return {rows:[]};
      const [id,userId,broker,clientNumber,cdsNumber]=args;
      let row=links.find(x=>x.userId===userId&&x.broker===broker&&x.clientNumber===clientNumber&&x.cdsNumber===cdsNumber);
      if(row)row.status="ACTIVE";
      else {row={id,userId,broker,clientNumber,cdsNumber,status:"ACTIVE"};links.push(row);}
      return {rows:[{...row}]};
    }
    throw Error("UNEXPECTED_QUERY");
  };
  const client={query,release(){released=true;}};
  const pool={options:{host:"::1",port:5432,database:"gatecep_trader"},connect:async()=>client};
  return {client,pool,calls,inserted:()=>calls.filter(c=>c.sql.startsWith("INSERT INTO public.investor_profiles")).length,
    get profile(){return profile;},get links(){return links.map(row=>({...row}));},get committed(){return committed;},get rolledBack(){return rolledBack;},get released(){return released;}};
}

const transactionSource=readFileSync(new URL("../../src/modules/broker-links/brokerRegistration.transaction.js",import.meta.url),"utf8");
function transaction(f,flags=env){
  // Exercise the actual patched transaction body, with injected test-only IO and
  // an existing CDS-policy stub; the existing regression suite covers that policy.
  const body=transactionSource.replace(/^import\s[\s\S]*?;\s*$/gm,"").replace("export async function registerInvestorBroker","async function registerInvestorBroker");
  return vm.runInNewContext(body+"\nregisterInvestorBroker",{
    pool:f.pool,uuid:()=>foreign,
    assertActiveInvestor:async()=>true,
    assertRealBrokerEligible:()=>true,isRealBrokerEligible:()=>true,
    normalizeBroker:x=>x,
    assertBrokerCdsConsistency:({requestedCds,investorCds,existingBrokerCds})=>{
      if([investorCds,...existingBrokerCds].some(value=>value&&value!==requestedCds))throw Object.assign(Error("CDS conflict"),{code:"BROKER_CDS_CONFLICT"});
      return {cdsNumber:requestedCds};
    },
    ensureLocalFirstRealBrokerProfile:args=>ensureLocalFirstRealBrokerProfile({...args,env:flags})
  });
}
const broker={userId:owner,broker:"AIB",clientNumber:"UAT-CLIENT",cdsNumber:"UAT-CDS"};

test("local first profile adapter is denied before querying on foreign owner or held/nonlocal runtime",async()=>{
  const f=fixture();
  for(const flags of [{...env,REAL_LOCAL_FIRST_BROKER_PROFILE_ENABLED:"false"},{...env,REAL_LOCAL_UPLOAD_ENABLED:"false"},
    {...env,REAL_DEPLOYED_UAT_ENABLED:"true"},{...env,PGHOST:"remote"},{...env,RAILWAY_ENVIRONMENT_ID:"prod"}]){
    assert.equal(await ensureLocalFirstRealBrokerProfile({...f,userId:owner,env:flags}),false);
  }
  assert.equal(await ensureLocalFirstRealBrokerProfile({...f,userId:foreign,env}),false);
  assert.equal(localFirstRealBrokerProfileEnabled(owner,env,{options:{...f.pool.options,connectionString:"remote"}}),false);
  assert.equal(f.calls.length,0);
});
test("actual connected identity, verified account and entitlement must be valid before any profile insert",async()=>{
  for(const opts of [{db:"another_database"},{authorized:false}]){
    const f=fixture(opts);
    await assert.rejects(ensureLocalFirstRealBrokerProfile({...f,userId:owner,env}),/REAL_FIRST_PROFILE_/);
    assert.equal(f.inserted(),0);
  }
});
test("missing, Practice, wrong owner and corrupt REAL DNA cannot create a profile",async()=>{
  for(const dna of [null,{...dnaRow,product_scope:"PRACTICE"},{...dnaRow,owner_id:foreign},
    {...dnaRow,dna_payload:{...payload,riskProfile:"AGGRESSIVE"}},
    {...dnaRow,dna_payload:Object.fromEntries(Object.entries(payload).filter(([k])=>k!=="startingCapital"))}]){
    const f=fixture({dna});
    await assert.rejects(ensureLocalFirstRealBrokerProfile({...f,userId:owner,env}),/REAL_FIRST_PROFILE_/);
    assert.equal(f.inserted(),0);
  }
});
test("first broker creates one REAL-derived profile and uses original unverified CDS registration transaction",async()=>{
  const f=fixture();
  const result=await transaction(f)(broker);
  assert.equal(result.userId,owner);assert.equal(f.inserted(),1);assert.equal(f.committed,true);
  assert.equal(f.profile.cdsNumber,broker.cdsNumber);assert.equal(f.profile.verificationStatus,"UNVERIFIED");
  assert.equal(f.released,true);
});
test("existing profile is preserved and existing CDS conflict remains authoritative",async()=>{
  const f=fixture({existing:{cdsNumber:"EXISTING",verificationStatus:"VERIFIED"}});
  await assert.rejects(transaction(f)(broker),{code:"BROKER_CDS_CONFLICT"});
  assert.equal(f.inserted(),0);assert.equal(f.profile.verificationStatus,"VERIFIED");assert.equal(f.rolledBack,true);
  assert.equal(f.calls.some(c=>c.sql.includes("investor_dna_profiles")),false);
});
test("no first creation when an older financial relationship exists without a profile",async()=>{
  const f=fixture({preexistingAssets:true});
  await assert.rejects(transaction(f)(broker),{code:"INVESTOR_PROFILE_REQUIRED"});
  assert.equal(f.profile,null);assert.equal(f.committed,false);assert.equal(f.rolledBack,true);
});
test("failed broker write rolls back new profile and CDS together; existing row retry does not recreate",async()=>{
  const f=fixture({brokerConflict:true});
  await assert.rejects(transaction(f)(broker),{code:"BROKER_LINK_IDENTITY_CONFLICT"});
  assert.equal(f.inserted(),1);assert.equal(f.profile,null);assert.equal(f.rolledBack,true);assert.equal(f.committed,false);
  const g=fixture({existing:{cdsNumber:broker.cdsNumber,verificationStatus:"UNVERIFIED"}});
  await transaction(g)(broker);
  assert.equal(g.inserted(),0);assert.equal(g.committed,true);
});

const registered={
  id:"33333333-3333-4333-8333-333333333333",userId:owner,broker:"AIB",
  clientNumber:"UAT-CLIENT",cdsNumber:"UAT-CDS",status:"INACTIVE"
};
const verified={cdsNumber:"UAT-CDS",verificationStatus:"VERIFIED"};
test("exact registered identity retry retains the broker UUID and reactivates only the existing row",async()=>{
  const f=fixture({existing:verified,brokerLinks:[registered]});
  const result=await transaction(f)(broker);
  assert.equal(result.id,registered.id);
  assert.equal(f.links.length,1);
  assert.deepEqual(f.links[0],{...registered,status:"ACTIVE"});
  assert.deepEqual(f.profile,verified);
  assert.equal(f.inserted(),0);
  assert.equal(f.committed,true);
});
test("same canonical broker with changed or missing client identity is denied before any broker write",async()=>{
  for(const row of [{...registered,clientNumber:"OTHER-CLIENT"},{...registered,clientNumber:null}]){
    const f=fixture({existing:verified,brokerLinks:[row]});
    await assert.rejects(transaction(f)(broker),{code:"BROKER_LINK_IDENTITY_CONFLICT"});
    assert.deepEqual(f.links,[row]);
    assert.deepEqual(f.profile,verified);
    assert.equal(f.calls.some(c=>c.sql.startsWith("INSERT INTO public.user_broker_links")),false);
    assert.equal(f.rolledBack,true);
  }
});
test("another eligible broker may be registered with the same CDS without replacing an existing broker",async()=>{
  const f=fixture({existing:verified,brokerLinks:[registered]});
  const result=await transaction(f)({...broker,broker:"ABC",clientNumber:"ABC-CLIENT"});
  assert.equal(result.broker,"ABC");
  assert.equal(f.links.length,2);
  assert.deepEqual(f.links[0],registered);
  assert.deepEqual(f.profile,verified);
  assert.equal(f.committed,true);
});
test("ambiguous same-broker records or missing/mismatched CDS fail without reassigning identity",async()=>{
  const cases=[
    {links:[registered,{...registered,id:foreign,clientNumber:"OTHER-CLIENT"}],code:"BROKER_LINK_IDENTITY_CONFLICT"},
    {links:[{...registered,cdsNumber:null}],code:"BROKER_LINK_IDENTITY_CONFLICT"},
    {links:[{...registered,cdsNumber:"OTHER-CDS"}],code:"BROKER_CDS_CONFLICT"}
  ];
  for(const {links,code} of cases){
    const f=fixture({existing:verified,brokerLinks:links});
    await assert.rejects(transaction(f)(broker),{code});
    assert.deepEqual(f.links,links);
    assert.deepEqual(f.profile,verified);
    assert.equal(f.calls.some(c=>c.sql.startsWith("INSERT INTO public.user_broker_links")),false);
    assert.equal(f.rolledBack,true);
  }
});
