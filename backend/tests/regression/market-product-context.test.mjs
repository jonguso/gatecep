import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readMarketContext, marketContextMatches, subscribeMarketContext, marketTradeParams } from "../../../mobile/src/features/auth/marketProductContext.js";
import { clearRealGrant, saveRealGrant, readRealGrant } from "../../../mobile/src/features/auth/realGrantSession.uat01j3.js";
import { clearProductMode, selectProductMode } from "../../../mobile/src/features/auth/realProductModeSession.uat01k1.js";
import { practiceMarketAnswer } from "../../../mobile/src/features/coach/practiceMarketCoach.js";
const reset=()=>{clearRealGrant();clearProductMode();};
const authorize=(token="owner-a",duration=120000,hex="a")=>{
  saveRealGrant({accessToken:token,grant:{scope:"REAL_INVESTOR",token:hex.repeat(64),expiresAt:new Date(Date.now()+duration).toISOString()}});
  selectProductMode("REAL",token);
};
test("signed out and Practice never imply REAL authorization; selecting REAL without grant stays locked",()=>{
  reset();assert.equal(readMarketContext(null).scope,"SIGNED_OUT");
  assert.equal(readMarketContext("owner-a").scope,"PRACTICE");
  selectProductMode("REAL","owner-a");
  assert.equal(readMarketContext("owner-a").scope,"REAL_LOCKED");
  assert.equal(readMarketContext("owner-b").scope,"PRACTICE");
  reset();
});
test("grant expiry notifies observers and locks selected REAL without switching product",async()=>{
  reset();let changes=0;const stop=subscribeMarketContext(()=>changes++);
  authorize("owner-a",100);
  const prior=readMarketContext("owner-a");assert.equal(prior.scope,"REAL");
  const before=changes;
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(readMarketContext("owner-a").scope,"REAL_LOCKED");
  assert.equal(readRealGrant("owner-a"),null);
  assert.equal(marketContextMatches(prior,"owner-a"),false);
  assert.ok(changes>before);stop();reset();
});
test("replaced grant or explicit Practice selection invalidates all older captures even A-B-A",()=>{
  reset();authorize();const first=readMarketContext("owner-a");
  authorize("owner-a",120000,"b");
  assert.equal(marketContextMatches(first,"owner-a"),false);
  const second=readMarketContext("owner-a");
  clearRealGrant();selectProductMode("PRACTICE");const practice=readMarketContext("owner-a");
  assert.equal(practice.scope,"PRACTICE");assert.equal(marketContextMatches(second,"owner-a"),false);
  assert.equal(marketContextMatches(practice,"owner-b"),false);
  authorize();assert.equal(marketContextMatches(first,"owner-a"),false);
  reset();
});
test("explicit route scopes: Practice no REAL average cost, REAL advisory, locked denied",()=>{
  assert.deepEqual(marketTradeParams("PRACTICE","EQT","BUY"),{symbol:"EQT",side:"BUY",productScope:"PRACTICE"});
  assert.deepEqual(marketTradeParams("REAL","EQT","SELL"),{symbol:"EQT",side:"SELL",productScope:"REAL",mode:"AVERAGE_COST"});
  assert.equal(marketTradeParams("REAL_LOCKED","EQT","BUY"),null);
  assert.equal(marketTradeParams("SIGNED_OUT","EQT","SELL"),null);
});
test("Practice Coach uses only supplied virtual holdings/cash and never fabricates confidence",()=>{
  const portfolio={holdings:[{symbol:"EQTY",quantity:3},{symbol:"EQT",shares:2}],availableCash:0};
  const response=practiceMarketAnswer({question:"Buy EQT",intent:{symbol:"EQT",action:"BUY",budget:300},portfolio});
  assert.equal(response.kind,"PRACTICE_MARKET_GUIDANCE");
  assert.match(response.answer,/5 EQT shares/);assert.match(response.answer,/KES 0.00/);
  assert.equal(response.confidence,null);assert.equal(response.recommendation,undefined);
  assert.match(practiceMarketAnswer({question:"cash",portfolio:{holdings:[],availableCash:null}}).answer,/unavailable/);
  assert.throws(()=>practiceMarketAnswer({question:"cash",portfolio:null}),/unavailable/);
});
const source=p=>readFileSync(new URL("../../../"+p,import.meta.url),"utf8");
test("Security and FIFO screens consume scope and never call the cached REAL wrapper",()=>{
 const s=source("mobile/app/security/[symbol].js"),h=source("mobile/app/security/[symbol]/holding-history.js");
 assert.match(s,/real \? getRealPortfolio\(/);assert.match(s,/loadMarketPracticeContext\(context.isCurrent\)/);
 assert.doesNotMatch(s,/loadUnifiedPortfolioRuntime/);assert.match(s,/real && ownsSecurity/);
 assert.match(s,/marketTradeParams\(context.scope, targetSymbol, "BUY"\)/);
 assert.match(s,/marketTradeParams\(context.scope, targetSymbol, "SELL"\)/);
 assert.match(h,/context.scope !== "REAL"/);assert.match(h,/!context.isCurrent\(\)/);
});
test("trade and Coach entry reject stale scope and retain existing REAL recommendation path",()=>{
 const t=source("mobile/app/trade.js"), c=source("mobile/src/components/coach/FloatingCoachG.js");
 assert.match(t,/productScope !== product/);assert.match(t,/!marketContext.isCurrent\(\)/);
 assert.match(t,/loadMarketPracticeContext\(context.marketContext.isCurrent\)/);
 assert.ok(c.indexOf("if (practice) {")<c.indexOf("await loadCoachSecurityDecision"));
 assert.match(c,/if \(!real \|\| !context.isCurrent\(\)\) return/);
 assert.match(c,/practiceMarketAnswer\(/);assert.match(c,/clearDecisionConversation\(\)/);
 assert.match(c,/loadCoachSecurityDecision\(\{intent,accessToken\}\)/);
});
