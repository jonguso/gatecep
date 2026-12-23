import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const src=f=>fs.readFileSync(new URL("../../../"+f,import.meta.url),"utf8").replace(/\r\n/g,"\n");
const sync=src("mobile/app/portfolio-sync-center.js");
const profile=src("mobile/app/broker-profile.js");
function segment(s,a,b){
 const i=s.indexOf(a),j=s.indexOf(b,i+1);
 assert.ok(i>=0&&j>i,"expected source boundary");
 return s.slice(i,j);
}
const handler=segment(sync,"  async function openInitialBrokerRegistration() {","  async function returnFromRealSyncCenter()");
const program=handler+"\nopenInitialBrokerRegistration;";
function fixture({enabled=true,pending=[true,true],cloud={ok:true,source:"CLOUD",brokers:[]},cloudError=false,busy=false}={}){
 const calls=[],errors=[],ref={current:busy};let n=0;
 const run=vm.runInNewContext(program,{
  initialRegistrationInFlight:ref,
  realOnboardingEnabled:()=>enabled,
  shouldResumeInitialRealSetup:async()=>{calls.push("session");return pending[n++]??false;},
  getUserBrokers:async opts=>{assert.equal(opts.requireCloud,true);calls.push("cloud");if(cloudError)throw Error("unavailable");return cloud;},
  router:{push:route=>calls.push([route.pathname,route.params.entry])},
  setState:update=>errors.push(update({}).error)
 });
 return {calls,errors,ref,run};
}
test("first broker registration requires the pending authenticated setup and an empty authoritative cloud catalog",async()=>{
 const f=fixture();await f.run();
 assert.deepEqual(f.calls,["session","cloud","session",["/broker-profile","REAL_SETUP"]]);
 assert.deepEqual(f.errors,[]);assert.equal(f.ref.current,false);
});
test("disabled, stale, changed, unavailable or nonempty catalog cannot enter first-broker registration",async()=>{
 for(const opts of [{enabled:false},{pending:[false]},{pending:[true,false]},
  {cloud:{ok:true,source:"LOCAL_PROFILE",brokers:[]}},{cloud:{ok:false,source:"CLOUD",brokers:[]}},
  {cloud:{ok:true,source:"CLOUD",brokers:[{id:"existing"}]}},{cloudError:true}]){
  const f=fixture(opts);await f.run();
  assert.ok(f.calls.every(x=>typeof x==="string"));assert.equal(f.errors.length,1);assert.equal(f.ref.current,false);
  if(opts.enabled===false||opts.pending?.[0]===false)assert.ok(!f.calls.includes("cloud"));
 }
 const busy=fixture({busy:true});await busy.run();assert.deepEqual(busy.calls,[]);
});
test("first REAL profile uses a fresh broker form, excludes demo and rechecks setup before the existing cloud registration and synchronization",()=>{
 assert.match(profile,/initialRealSetup = params\?\.entry === "REAL_SETUP"/);
 assert.match(profile,/broker: initialRealSetup \? "" : getDefaultBroker\(\).code/);
 assert.match(profile,/if \(initialRealSetup\) \{\s*confirmedRegistrationRef.current = null;\s*setForm\(\{ broker: "", clientNumber: "", cdsNumber: "", brokerEmail: "" \}\);\s*setStatus\(""\);\s*return;\s*\}\s*loadExistingProfile\(\)/);
 assert.match(profile,/if \(initialRealSetup && selectedBroker.type !== "broker"\) \{/);
 assert.match(profile,/BROKERS.filter\(broker => !initialRealSetup \|\| broker.type === "broker"\)/);
 assert.match(profile,/await requireInitialSetupSession\(\);\s*cloudBroker = await addUserBroker\(/);
 assert.match(profile,/const assertRegistrationUser = async \(\) => \{\s*await requireInitialSetupSession\(\)/);
 assert.match(profile,/if \(!isPractice && \(!clientNumber \|\| !cdsNumber\)\)/);
});
test("first REAL registration returns only to the verified upload journey; old profile flow stays intact",()=>{
 const p=segment(profile,"  async function saveAndContinue() {","  return (\n    <ScrollView");
 assert.match(p,/const ok = await saveProfile\(\);\s*if \(!ok\) return;/);
 assert.match(p,/if \(initialRealSetup\) \{[\s\S]*await requireInitialSetupSession\(\);\s*router.replace\("\/portfolio-sync-center"\);[\s\S]*return;\s*\}\s*router.push\("\/broker-upload"\)/);
 assert.match(profile,/initialRealSetup \? "\/real-entry-setup" : "\/\(tabs\)\/dashboard"/);
 assert.match(sync,/initialRealSetup && brokerAccounts.length === 0/);
 assert.match(sync,/label="Register REAL Broker" onPress=\{openInitialBrokerRegistration\}/);
 assert.match(sync,/label="Create Initial REAL Portfolio" onPress=\{openInitialBrokerRegistration\}/);
 assert.match(sync,/label="Set Initial REAL Cash" onPress=\{openInitialBrokerRegistration\}/);
});
test("valuation and matching cash remain required; optional history stays account-bound and cannot replace snapshot confirmation",()=>{
 for(const [a,b,route] of [["openValuationUpload","openCashUpload","/import-portfolio"],["openCashUpload","openTransactionUpload","/(tabs)/funds"],["openTransactionUpload","continueJourney","/transactions-upload"]]){
  const block=segment(sync,"  function "+a+"() {","  function "+b+"() {");
  assert.ok(block.includes('pathname: "'+route+'"'));
  assert.match(block,/mode: "RECONCILE",\s*brokerAccountKey: selectedBrokerAccountKey/);
 }
 const confirmation=segment(sync,"  function continueJourney() {","  async function applyReplacement()");
 assert.match(confirmation,/if \(!valuationReady\)/);
 assert.match(confirmation,/if \(!cashEvidenceReady\)/);
 assert.doesNotMatch(confirmation,/if \(!transactionHistoryReady\)/);
 assert.match(confirmation,/!valuationReady\s*\|\|\s*!cashEvidenceReady/);
 const apply=sync.slice(sync.indexOf("  async function applyReplacement()"));
 assert.match(apply,/if \(realOnboardingEnabled\(\) && await shouldResumeInitialRealSetup\(\)\) \{\s*router.replace\("\/real-entry-setup"\)/);
 assert.ok(apply.indexOf("await adoptVerifiedBrokerSnapshot")<apply.indexOf('router.replace("/real-entry-setup")'));
});
