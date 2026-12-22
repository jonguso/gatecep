import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import {legacyPracticeKeyHeld,assertLegacyPracticeWriteAllowed} from "../../../mobile/src/features/investor/practiceLegacyWriterBoundary.js";
const owner="11111111-1111-4111-8111-111111111111", prefix="gatecep:"+owner+":";
const keys=["practicePortfolio","practiceSimulatedTrades","practiceFundingEvents","practiceExecutionHistory","practicePendingFundingIntent","practiceCorporateActionProjections","practicePortfolioCreated","practiceActiveBasketExecution.uat14b2c1","practiceOmsAuthority","practiceOmsCacheSyncPending","practiceStateAuthority","practiceStateRecoveryStarted","practiceFundingCacheSyncPending","practiceServerFundingIntent","practiceDnaAuthority"];
const fixture=(enabled=false, entries=[])=>({enabled,origin:"http://localhost:8081",storage:{getItem:k=>new Map(entries).get(k)??null}});
test("combined local mode holds every protected legacy cache write, not REAL or shared context",()=>{
  for(const key of keys)assert.throws(()=>assertLegacyPracticeWriteAllowed(prefix+key,fixture(true)),{code:"PRACTICE_OMS_LEGACY_WRITER_HELD"});
  for(const key of ["realPortfolio","availableCash","investorProfile","investorDNA","wealthBlueprint","activeTradeBasket","activeBasketExecution"])assert.equal(legacyPracticeKeyHeld(prefix+key,fixture(true)),false);
});
test("existing funding-only cache and nonlocal applications retain their original write contract",()=>{
  const funding=fixture(false,[[prefix+"practiceStateAuthority","existing"],[prefix+"practiceFundingCacheSyncPending","existing"]]);
  for(const key of keys)assert.equal(legacyPracticeKeyHeld(prefix+key,funding),false);
  for(const origin of ["https://gatecep-mobile.vercel.app",undefined])for(const key of keys)
    assert.equal(legacyPracticeKeyHeld(prefix+key,{...fixture(true),origin}),false);
});
test("OMS authority or interrupted sync holds writes even after flag rollback; other owner is unaffected",()=>{
  for(const marker of ["practiceOmsAuthority","practiceOmsCacheSyncPending"]){
    const runtime=fixture(false,[[prefix+marker,""]]);
    for(const key of keys)assert.equal(legacyPracticeKeyHeld(prefix+key,runtime),true);
    assert.equal(legacyPracticeKeyHeld("gatecep:someone-else:practicePortfolio",runtime),false);
  }
});
test("inaccessible local storage fails closed for protected keys only",()=>{
  const runtime={...fixture(),storage:{getItem(){throw Error("STORAGE_UNAVAILABLE");}}};
  assert.equal(legacyPracticeKeyHeld(prefix+"practicePortfolio",runtime),true);
  assert.equal(legacyPracticeKeyHeld(prefix+"realPortfolio",runtime),false);
});
const source=path=>fs.readFileSync(new URL("../../../"+path,import.meta.url),"utf8");
test("legacy namespace migration, setters, merging, removal and namespace clear are guarded",()=>{
 const s=source("mobile/src/services/auth/userStorage.js");
 assert.match(s,/if \(legacyPracticeKeyHeld\(canonicalKey\)\) return null;/);
 assert.match(s,/assertLegacyPracticeWriteAllowed\(canonicalKey\);\s*await AsyncStorage.setItem/);
 for(const method of ["setItem","removeItem","mergeItem"])assert.ok(s.includes("assertLegacyPracticeWriteAllowed(exactKey);\n  return AsyncStorage."+method));
 assert.match(s,/userKeys\.forEach\(key => assertLegacyPracticeWriteAllowed\(key\)\);\s*await AsyncStorage.multiRemove/);
});
test("exact and transaction storage guard economic set and remove; reads remain intact",()=>{
 for(const f of ["practiceExactStorageAdapter.js","practiceTransactionStorage.js"]){
  const s=source("mobile/src/features/investor/"+f);
  assert.match(s,/readExactKey: key =>\s*AsyncStorage.getItem\(key\)/);
  assert.match(s,/assertLegacyPracticeWriteAllowed\(key\);\s*return AsyncStorage.setItem\(key, value\)/);
  assert.match(s,/assertLegacyPracticeWriteAllowed\(key\);\s*return AsyncStorage.removeItem\(key\)/);
 }
});
test("complete automatic handoff and explicit recovery remain in place; old manual entries redirect or hold",()=>{
 const review=source("mobile/app/orders-review.js");
 assert.match(review,/queueExecutionOrders\(execution\)/);
 assert.match(review,/runPracticeExecutionOrchestrator\(updated\?\.id\)/);
 assert.doesNotMatch(review,/Use Confirm Handoff to submit all reviewed Practice orders together/);
 assert.match(review,/queueSingleOrder\(order.id, execution\)/);
 assert.match(review,/preparedPracticeOrders/);
 assert.match(review,/showFunds: true/);
 assert.match(review,/returnTo=ORDERS_REVIEW/);
 const store=source("mobile/src/services/trade/basketExecutionStore.js");
 assert.match(store,/serverPracticeOms\.prepare\(orderId, approvedExecution\)/);
 assert.match(store,/serverPracticeOms\.confirmPrepared\(approvedExecution\)/);
 const queue=source("mobile/app/queue-manager.js");
 assert.match(queue,/resumePracticeExecutionOrchestrator\(execution\?\.id\)/);
 const trade=source("mobile/app/trade.js");
 assert.match(trade,/if \(executionOrder\) \{\s*if \(persistentPracticeOmsEnabled\(\)\)/);
 assert.match(trade,/createBasketExecution\(\{\s*forceNew: true/);
 assert.match(source("mobile/app/orders.js"),/if \(persistentPracticeOmsEnabled\(\)\) \{\s*router.push\("\/orders-review"\)/);
});
