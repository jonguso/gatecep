import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {classifyRealPortfolioPresence,resolveRealEntrySetup} from "../../../mobile/src/features/investor-dna/realEntrySetupPolicy.js";
const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const all={broker:"ALL",label:"All Accounts",type:"ALL"};
const account=(broker="AIB|TEST",holdingsCount=1,availableCash=0)=>({broker,type:"BROKER",holdingsCount,availableCash});
const holding=(broker="AIB|TEST",symbol="TST")=>({broker,symbol,userId:owner,quantity:"1",source:"BROKER_EVIDENCE"});
const balance=(broker="AIB|TEST",cashBalance="0.00")=>({broker,cashBalance,userId:owner});
const portfolio=(holdings=[],cashBalances=[])=>({ok:true,holdings,cashBalances,availableCash:cashBalances.reduce((n,r)=>n+Number(r.cashBalance),0),
 summary:{totalHoldings:holdings.length}});
const catalog=(...accounts)=>({ok:true,accounts:[all,...accounts]});
const verdict=(p,c)=>classifyRealPortfolioPresence(p,c,owner);
test("synthetic ALL and a genuine empty server response require initial upload",()=>{
 assert.equal(verdict(portfolio(),catalog()),"MISSING");
 assert.throws(()=>verdict(portfolio(),{ok:true,accounts:[]}));
 assert.throws(()=>verdict({...portfolio(),availableCash:100},catalog()));
});
test("same canonical account holdings and explicit zero cash are existing; both brokers supported",()=>{
 assert.equal(verdict(portfolio([holding()],[balance()]),catalog(account())),"EXISTING");
 assert.equal(verdict(portfolio([holding(),holding("ABC|TEST2")],[balance(),balance("ABC|TEST2","5.00")]),
 catalog(account(),account("ABC|TEST2",1,5))),"EXISTING");
});
test("cash-only, holdings-only, mismatched accounts and imported legacy rows are review, never empty",()=>{
 assert.equal(verdict(portfolio([holding()],[]),catalog(account())),"REVIEW_REQUIRED");
 assert.equal(verdict(portfolio([],[balance()]),catalog(account("AIB|TEST",0))),"REVIEW_REQUIRED");
 assert.equal(verdict(portfolio([holding()],[balance("ABC|OTHER")]),catalog(account(),account("ABC|OTHER",0))),"REVIEW_REQUIRED");
 const h=holding("IMPORT_REVIEW"),c=balance("IMPORT_REVIEW");
 assert.equal(verdict(portfolio([h],[c]),catalog({...account("IMPORT_REVIEW"),type:"IMPORTED"})),"REVIEW_REQUIRED");
});
test("foreign owner, Practice records or malformed money cannot establish portfolio readiness",()=>{
 for(const h of [{...holding(),userId:other},holding("GDB|TEST"),{...holding(),source:"PRACTICE"},{...holding(),productScope:"PRACTICE"},{...holding(),quantity:0}]){
  assert.throws(()=>verdict(portfolio([h],[balance()]),catalog(account())));
 }
 for(const c of [{...balance(),userId:other},{...balance(),user_id:other},{...balance(),product_scope:"PRACTICE"},balance("GDB|TEST"),balance("AIB|TEST",null),balance("AIB|TEST","")] ){
  assert.throws(()=>verdict(portfolio([holding()],[c]),catalog(account())));
 }
});
test("inconsistent concurrent reads, duplicate rows and malformed responses hold the flow",()=>{
 const p=portfolio([holding()],[balance()]),a=catalog(account());
 for(const bad of [catalog(),catalog(account("AIB|TEST",2)),catalog(account("AIB|TEST",1,2)),catalog(account(),account())])
  assert.throws(()=>verdict(p,bad));
 assert.throws(()=>verdict({...p,ok:false},a));assert.throws(()=>verdict(null,a));
 assert.throws(()=>verdict(portfolio([holding(),holding()],[balance()]),a));
});
const session=Object.freeze({ownerId:owner,token:"test",grant:"test-grant",expiry:9999});
const ready={authority:"SERVER_REAL_DNA",ownerId:owner,productScope:"REAL",realDNAStatus:"READY",
 investorDNA:{userId:owner,productScope:"REAL",source:"SERVER_REAL_DNA",startingCapital:0}};
const missing={...ready,realDNAStatus:"MISSING",investorDNA:null};
function fixture({dna=ready,p=portfolio([holding()],[balance()]),a=catalog(account())}={}){
 let active=true,s=session;const calls=[];
 const deps={isCurrent:()=>active,capture:async expected=>{
  calls.push("capture");if(expected&&expected!==s)throw Error("REAL_DNA_SESSION_CHANGED");return s;
 },loadDNA:async()=>{calls.push("dna");return dna;},readPortfolio:async()=>{calls.push("portfolio");return p;},
 readAccounts:async()=>{calls.push("accounts");return a;}};
 return {deps,calls,cancel(){active=false;},switchSession(){s={...session,ownerId:other};}};
}
test("first REAL entry reads DNA first and never queries portfolio until DNA confirmed",async()=>{
 const f=fixture({dna:missing});
 assert.deepEqual(await resolveRealEntrySetup(f.deps),{status:"DNA_REQUIRED"});
 assert.ok(!f.calls.includes("portfolio")&&!f.calls.includes("accounts"));
 const a=fixture({dna:{...ready,investorDNA:{userId:owner,productScope:"REAL",source:"SERVER_REAL_DNA"}}});
 assert.deepEqual(await resolveRealEntrySetup(a.deps),{status:"DNA_REVIEW_REQUIRED"});
 assert.ok(!a.calls.includes("portfolio"));
});
test("confirmed DNA routes existing account to dashboard and genuine missing portfolio to setup",async()=>{
 for(const [f,status] of [[fixture(),"READY"],[fixture({p:portfolio(),a:catalog()}),"PORTFOLIO_REQUIRED"],
  [fixture({p:portfolio([holding()],[]),a:catalog(account())}),"PORTFOLIO_REVIEW_REQUIRED"]]){
  assert.deepEqual(await resolveRealEntrySetup(f.deps),{status});
  assert.ok(f.calls.indexOf("dna")<f.calls.indexOf("portfolio"));
  assert.ok(f.calls.indexOf("portfolio")<f.calls.indexOf("accounts"));
 }
});
test("DNA or portfolio service unavailability is not missing setup",async()=>{
 for(const name of ["loadDNA","readPortfolio","readAccounts"]){
  const f=fixture();f.deps[name]=async()=>{throw Error("unavailable");};
  await assert.rejects(resolveRealEntrySetup(f.deps),/unavailable/);
 }
 const f=fixture({dna:{...ready,ownerId:other}});
 await assert.rejects(resolveRealEntrySetup(f.deps),/DNA_UNVERIFIED/);
});
test("focus cancellation or session change after any await prevents further reads and navigation",async()=>{
 for(const name of ["loadDNA","readPortfolio","readAccounts"]){
  for(const change of ["cancel","switchSession"]){
   const f=fixture(),original=f.deps[name];
   f.deps[name]=async(...args)=>{const value=await original(...args);f[change]();return value;};
   await assert.rejects(resolveRealEntrySetup(f.deps),/CANCELLED|SESSION_CHANGED/);
   if(name==="loadDNA")assert.ok(!f.calls.includes("portfolio"));
   if(name==="readPortfolio")assert.ok(!f.calls.includes("accounts"));
  }
 }
});
const src=f=>fs.readFileSync(new URL("../../../"+f,import.meta.url),"utf8").replace(/\r\n/g,"\n");
test("actual route wiring preserves final authorization cancellation boundary and rechecks confirmed setup",()=>{
 const entry=src("mobile/app/real-password-reauth.js"),dna=src("mobile/app/real-investor-dna.js"),setup=src("mobile/app/real-entry-setup.js");
 const runtime=src("mobile/src/features/investor-dna/realEntrySetupRuntime.js");
 assert.match(entry,/saveRealGrant\(authorization\);\s*selectProductMode\("REAL", authorization.accessToken\);\s*lifecycle.complete\(ticket\);/);
 assert.match(entry,/router.replace\(realEntryRoute\(\)\)/);
 assert.match(runtime,/realOnboardingEnabled\(\)\?"\/real-entry-setup":"\/\(tabs\)\/dashboard"/);
 assert.match(runtime,/EXPO_PUBLIC_REAL_LOCAL_ONBOARDING_ENABLED==="true"/);
 assert.match(runtime,/captureRealDNASession\(session\)/);
 assert.match(dna,/verifyRealDNAConfirmation\(authority\);if\(current\(n\)\)router.replace\("\/real-entry-setup"\)/);
 assert.match(setup,/result.status==="READY"\)\{router.replace\("\/\(tabs\)\/dashboard"\)/);
 assert.match(setup,/result.status==="DNA_REQUIRED"/);
 assert.match(setup,/router.push\("\/portfolio-sync-center"\)/);
 assert.match(setup,/\+\+generation.current;exitRealEntrySetup\(\)/);
 assert.doesNotMatch(runtime,/localStorage|AsyncStorage|userSetItem|fetch\(/);
});
test("Sync Center only resumes initial setup after confirmed commit, successful refresh and existing evidence cleanup",()=>{
 const source=src("mobile/app/portfolio-sync-center.js");
 const start=source.indexOf("async function applyReplacement()");
 assert.ok(start>=0);
 const block=source.slice(start);
 const positions=["await adoptVerifiedBrokerSnapshot", "committed = result?.committed === true", "if (!committed)", "replacementBlockedRef.current = true", "if (!result.refreshed)", "await userRemoveItem", "await shouldResumeInitialRealSetup()", 'router.replace("/real-entry-setup")', '"/portfolio-hub?brokerSnapshot=ADOPTED"'].map(x=>block.indexOf(x));
 assert.ok(positions.every((n,i)=>n>=0&&(i===0||n>positions[i-1])));
 assert.match(block,/if \(realOnboardingEnabled\(\) && await shouldResumeInitialRealSetup\(\)\)/);
});
