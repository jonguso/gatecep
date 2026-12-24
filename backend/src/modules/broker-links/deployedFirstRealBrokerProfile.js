// Default-off first REAL profile creation on the existing broker POST route.
// The global request grant is mandatory; this adapter revalidates it in the
// same transaction, including the persisted session, contacts and entitlement.
import { lookup as resolveHost } from "node:dns/promises";
import { assertDeployedPlanningEnabled, assertDeployedPlanningAddresses,
  assertDeployedPlanningTarget } from "../auth/deployedInvestorPlanningPolicy.js";
import { createRealPasswordOnlyVerifier } from "../auth/realPasswordOnlyVerifier.uat01j2.js";
import { createFirstRealCompatibilityProfile } from "./localFirstRealBrokerProfile.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function fail(code){
  throw Object.assign(new Error(code),{code});
}

export async function ensureDeployedFirstRealBrokerProfile({
  client,pool,userId,realAuthority,env=process.env,lookup=resolveHost
}={}){
  if(env.REAL_DEPLOYED_FIRST_BROKER_PROFILE_ENABLED!=="true")return false;
  try{
    // Explicitly separate this permission from ordinary deployed upload and
    // require the already authorized planning scope and private Railway pool.
    const host=assertDeployedPlanningEnabled(env,pool);
    if(typeof host!=="string")fail("REAL_FIRST_PROFILE_DEPLOYED_TARGET_REQUIRED");
    if(typeof userId!=="string"||!uuid.test(userId)||
      realAuthority?.userId!==userId||realAuthority.scope!=="REAL_INVESTOR"||
      typeof realAuthority.sessionId!=="string"||!uuid.test(realAuthority.sessionId)||
      typeof realAuthority.token!=="string"||! /^[a-f0-9]{64}$/.test(realAuthority.token))
      fail("REAL_FIRST_PROFILE_STEP_UP_REQUIRED");
    const addresses=await lookup(host,{all:true});
    assertDeployedPlanningAddresses(addresses);
    const target=(await client.query(`SELECT current_database() AS database_name,
      host(inet_server_addr()) AS server_address, inet_server_port() AS server_port,
      current_setting('transaction_read_only') AS read_only`)).rows;
    assertDeployedPlanningTarget(target,addresses,true);
    const verifier=createRealPasswordOnlyVerifier({pool:{query:(sql,args)=>
      client.query(sql+" FOR SHARE OF g, s, e, u",args)}});
    const verify=async()=>{
      if(env.REAL_DEPLOYED_FIRST_BROKER_PROFILE_ENABLED!=="true"||
        assertDeployedPlanningEnabled(env,pool)!==host)fail("REAL_FIRST_PROFILE_DEPLOYED_TARGET_REQUIRED");
      if(!await verifier.verify({token:realAuthority.token,userId,sessionId:realAuthority.sessionId}))
        fail("REAL_FIRST_PROFILE_STEP_UP_REQUIRED");
    };
    await verify();
    await createFirstRealCompatibilityProfile({client,userId});
    // Caller retains the locked authority and verifies again immediately before
    // committing the same atomic broker registration. No new route or separate write.
    return verify;
  }catch(error){
    if(typeof error?.code==="string"&&/^REAL_FIRST_PROFILE_[A-Z_]+$/.test(error.code))throw error;
    fail("REAL_FIRST_PROFILE_UNAVAILABLE");
  }
}
