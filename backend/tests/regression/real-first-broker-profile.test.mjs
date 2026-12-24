import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { ensureLocalFirstRealBrokerProfile, localFirstRealBrokerProfileEnabled } from "../../src/modules/broker-links/localFirstRealBrokerProfile.js";
import { ensureDeployedFirstRealBrokerProfile } from "../../src/modules/broker-links/deployedFirstRealBrokerProfile.js";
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
  preexistingAssets=false,brokerConflict=false,brokerLinks=[],schema="local"}={}){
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
    if(sql.startsWith("SELECT id, broker, cds_number")){
      assert.match(sql,/client_number AS "clientNumber"/);
      assert.match(sql,/WHERE user_id = \$1 FOR UPDATE/);
      assert.equal(args[0],owner);
      return {rows:links.filter(row=>row.userId===owner).map(row=>({...row}))};
    }
    if(sql.startsWith("UPDATE public.investor_profiles")){
      assert.equal(args[0],owner);assert.match(sql,/cds_verification_status = 'UNVERIFIED'/);
      profile={cdsNumber:args[1],verificationStatus:"UNVERIFIED"};return {rows:[]};
    }
    if(sql.startsWith("UPDATE public.user_broker_links")){
      assert.match(sql,/WHERE id = \$1 AND user_id = \$2 AND broker = \$3 AND client_number = \$4 AND cds_number = \$5/);
      const [id,userId,broker,clientNumber,cdsNumber]=args;
      if(brokerConflict)return {rows:[]};
      const row=links.find(x=>x.id===id&&x.userId===userId&&x.broker===broker&&x.clientNumber===clientNumber&&x.cdsNumber===cdsNumber);
      if(!row)return {rows:[]};
      row.status="ACTIVE";
      return {rows:[{...row}]};
    }
    if(sql.startsWith("INSERT INTO public.user_broker_links")){
      assert.match(sql,/ON CONFLICT DO NOTHING RETURNING/);
      assert.doesNotMatch(sql,/ON CONFLICT \(|DO UPDATE/);
      assert.equal(args[1],owner);
      if(brokerConflict)return {rows:[]};
      const [id,userId,broker,clientNumber,cdsNumber]=args;
      if(links.some(x=>x.userId===userId&&x.broker===broker&&
        (schema==="deployed"||(x.clientNumber===clientNumber&&x.cdsNumber===cdsNumber))))
        return {rows:[]};
      const row={id,userId,broker,clientNumber,cdsNumber,status:"ACTIVE"};links.push(row);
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
function transaction(f,flags=env,ensureDeployed=async()=>false){
  // Exercise the actual patched transaction body, with injected test-only IO and
  // an existing CDS-policy stub; the existing regression suite covers that policy.
  const body=transactionSource.replace(/^import\s[\s\S]*?;\s*$/gm,"").replace("export async function registerInvestorBroker","async function registerInvestorBroker");
  return vm.runInNewContext(body+"\nregisterInvestorBroker",{
    pool:f.pool,uuid:()=>foreign,
    assertActiveInvestor:async()=>true,
    assertRealBrokerEligible:()=>true,isRealBrokerEligible:()=>true,
    normalizeBroker:x=>x==="AIB-AXYS"?"AIB":x,
    assertBrokerCdsConsistency:({requestedCds,investorCds,existingBrokerCds})=>{
      if([investorCds,...existingBrokerCds].some(value=>value&&value!==requestedCds))throw Object.assign(Error("CDS conflict"),{code:"BROKER_CDS_CONFLICT"});
      return {cdsNumber:requestedCds};
    },
    ensureDeployedFirstRealBrokerProfile:ensureDeployed,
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


test("production and local unique constraints accept a new broker and preserve exact existing UUID",async()=>{
  for(const schema of ["local","deployed"]){
    const f=fixture({schema,existing:verified,brokerLinks:[registered]});
    const same=await transaction(f)(broker);
    assert.equal(same.id,registered.id);
    const other=await transaction(f)({...broker,broker:"ABC",clientNumber:"ABC-CLIENT"});
    assert.equal(other.broker,"ABC");
    assert.equal(f.links.length,2);
    assert.equal(f.links[0].id,registered.id);
    assert.equal(f.calls.filter(c=>c.sql.startsWith("INSERT INTO public.user_broker_links")).length,1);
  }
});
test("AIB alias reuses the exact stored broker UUID and rejects changed account evidence",async()=>{
  const alias={...registered,broker:"AIB-AXYS"};
  const f=fixture({schema:"deployed",existing:verified,brokerLinks:[alias]});
  const result=await transaction(f)(broker);
  assert.equal(result.id,registered.id);
  assert.equal(result.broker,"AIB-AXYS");
  assert.equal(f.links.length,1);
  await assert.rejects(transaction(f)({...broker,clientNumber:"DIFFERENT"}),{code:"BROKER_LINK_IDENTITY_CONFLICT"});
  assert.equal(f.links.length,1);
});
test("unexpected unique conflict fails closed on both schemas without committing first profile",async()=>{
  for(const schema of ["local","deployed"]){
    const f=fixture({schema,brokerConflict:true});
    await assert.rejects(transaction(f)(broker),{code:"BROKER_LINK_IDENTITY_CONFLICT"});
    assert.equal(f.profile,null);
    assert.equal(f.committed,false);
    assert.equal(f.rolledBack,true);
  }
});

const deployedFlags={
  NODE_ENV:"production",UAT_RELEASE:"AUTHORIZED",REAL_ACCESS_ENABLED:"true",
  REAL_DEPLOYED_UAT_ENABLED:"true",REAL_LOCAL_UAT_ENABLED:"false",
  REAL_DEPLOYED_PLANNING_ENABLED:"true",REAL_DEPLOYED_FIRST_BROKER_PROFILE_ENABLED:"true",
  RAILWAY_PROJECT_ID:"mock-project",GATECEP_UAT_PROJECT_ID:"mock-project",
  RAILWAY_ENVIRONMENT_ID:"mock-env",GATECEP_UAT_ENVIRONMENT_ID:"mock-env",
  DATABASE_URL:"postgresql://mock:mock@postgres.railway.internal:5432/railway"
};
const sessionId="44444444-4444-4444-8444-444444444444";
const authority={userId:owner,scope:"REAL_INVESTOR",sessionId,token:"a".repeat(64)};
function deployedFixture(opts={}){
  const f=fixture({schema:"deployed",...opts});
  f.pool.options={connectionString:deployedFlags.DATABASE_URL};
  const now=Date.now(),date=ms=>new Date(ms).toISOString();
  const grant={
    user_id:owner,session_id:sessionId,product_scope:"REAL_INVESTOR",entitlement_version:1,
    password_reauthenticated:true,mfa_verified:false,issued_at:date(now-1000),expires_at:date(now+60000),revoked_at:null,
    session_issued_at:date(now-10000),session_expires_at:date(now+600000),session_revoked_at:null,
    current_version:1,entitlement_status:"ACTIVE",entitlement_starts_at:date(now-10000),
    entitlement_expires_at:date(now+600000),entitlement_revoked_at:null,
    user_role:"USER",user_status:"ACTIVE",email_verified_at:date(now-10000),phone_verified_at:date(now-10000)
  };
  const query=f.client.query;
  let verifies=0;
  f.client.query=async(sql,args=[])=>{
    if(sql.includes("AS database_name")){
      f.calls.push({sql,args});
      return {rows:[{database_name:opts.targetDb||"railway",server_address:"10.1.2.3",server_port:5432,read_only:"off"}]};
    }
    if(sql.includes("FROM public.auth_real_grants g")){
      f.calls.push({sql,args});
      assert.match(sql,/FOR SHARE OF g, s, e, u$/);
      assert.equal(args[1],owner);
      assert.equal(args[2],sessionId);
      verifies++;
      const row={...grant,...opts.grant,...(opts.failRecheck&&verifies>1?{session_revoked_at:date(now)}:{})};
      return {rows:[row],rowCount:1};
    }
    return query(sql,args);
  };
  const lookup=async host=>{
    assert.equal(host,"postgres.railway.internal");
    return opts.addresses||[{address:"10.1.2.3",family:4}];
  };
  return {...f,get verifies(){return verifies;},run:(request={...broker,realAuthority:authority},flags=deployedFlags)=>
    transaction(f,flags,args=>ensureDeployedFirstRealBrokerProfile({...args,env:flags,lookup}))(request),
    get profile(){return f.profile;},get links(){return f.links;},
    get committed(){return f.committed;},get rolledBack(){return f.rolledBack;}};
}

test("deployed first compatibility creation is disabled absent independent flag or trusted private target",async()=>{
  for(const flags of [
    {...deployedFlags,REAL_DEPLOYED_FIRST_BROKER_PROFILE_ENABLED:"false"},
    {...deployedFlags,REAL_DEPLOYED_PLANNING_ENABLED:"false"},
    {...deployedFlags,GATECEP_UAT_ENVIRONMENT_ID:"foreign"},
    {...deployedFlags,DATABASE_URL:"postgres://mock:mock@public.example:5432/railway"}
  ]){
    const f=deployedFixture();
    await assert.rejects(f.run(undefined,flags));
    assert.equal(f.inserted(),0);
    assert.equal(f.rolledBack,true);
  }
});
test("deployed grant must be bound to the authenticated owner and correct session before profile creation",async()=>{
  for(const realAuthority of [null,{...authority,userId:foreign},{...authority,scope:"PRACTICE"},
    {...authority,token:"bad"},{...authority,sessionId:null}]){
    const f=deployedFixture();
    await assert.rejects(f.run({...broker,realAuthority}),{code:"REAL_FIRST_PROFILE_STEP_UP_REQUIRED"});
    assert.equal(f.inserted(),0);
    assert.equal(f.verifies,0);
  }
});
test("deployed target, active entitlement, contact verification, password grant and role fail closed",async()=>{
  for(const opts of [{targetDb:"foreign"},{addresses:[{address:"8.8.8.8",family:4}]},
    {grant:{entitlement_status:"SUSPENDED"}},{grant:{phone_verified_at:null}},
    {grant:{password_reauthenticated:false}},{grant:{user_role:"ADMIN"}},
    {grant:{current_version:2}},{grant:{expires_at:new Date(0).toISOString()}}]){
    const f=deployedFixture(opts);
    await assert.rejects(f.run(),/REAL_FIRST_PROFILE_/);
    assert.equal(f.inserted(),0);
    assert.equal(f.rolledBack,true);
  }
});
test("deployed first profile creates only validated REAL DNA mapping, broker link and unverified CDS atomically",async()=>{
  const f=deployedFixture();
  const result=await f.run();
  assert.equal(result.userId,owner);
  assert.equal(f.inserted(),1);
  assert.equal(f.profile.verificationStatus,"UNVERIFIED");
  assert.equal(f.verifies,2);
  assert.equal(f.committed,true);
  assert.equal(f.links.length,1);
  const retry=await f.run();
  assert.equal(retry.id,result.id);
  assert.equal(f.inserted(),1);
  assert.equal(f.links.length,1);
});
test("deployed missing/Practice/foreign DNA or preexisting orphan portfolio cannot create a first profile",async()=>{
  for(const options of [{dna:null},{dna:{...dnaRow,product_scope:"PRACTICE"}},
    {dna:{...dnaRow,owner_id:foreign}},{preexistingAssets:true}]){
    const f=deployedFixture(options);
    await assert.rejects(f.run());
    assert.equal(f.profile,null);
    assert.equal(f.rolledBack,true);
    assert.equal(f.links.length,0);
  }
});
test("deployed final persisted grant recheck and unexpected broker conflict roll back compatibility row and link",async()=>{
  for(const opts of [{failRecheck:true},{brokerConflict:true}]){
    const f=deployedFixture(opts);
    await assert.rejects(f.run());
    assert.equal(f.profile,null);
    assert.equal(f.links.length,0);
    assert.equal(f.rolledBack,true);
    assert.equal(f.committed,false);
  }
});
test("route passes only authenticated session grant context to the existing broker transaction",()=>{
  const route=readFileSync(new URL("../../src/modules/broker-links/brokerLinks.routes.js",import.meta.url),"utf8");
  const service=readFileSync(new URL("../../src/modules/broker-links/brokerLinks.service.js",import.meta.url),"utf8");
  assert.match(route,/req\.realAccess/);
  assert.match(route,/req\.authSession/);
  assert.match(route,/session\?\.userId === req\.user\.id/);
  assert.match(route,/access\.sessionId === session\.id/);
  assert.match(route,/token: req\.get\("X-Real-Grant"\)/);
  assert.match(route,/addBrokerLink\(req\.user\.id, req\.body, realAuthority\)/);
  assert.match(service,/addBrokerLink\(userId, payload, realAuthority\)/);
  assert.match(service,/cdsNumber: payload\?\.cdsNumber,\s*realAuthority/);
  assert.doesNotMatch(service,/payload\?\.realAuthority/);
});
