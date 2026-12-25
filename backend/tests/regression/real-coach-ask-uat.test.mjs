import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRealCoachAskTransport } from "../../../mobile/src/features/coach/api/realCoachAskTransport.js";
import { buildDecisionRecommendationRequest, buildRecommendationPrompt } from "../../../mobile/src/features/trading/coachGDecisionConversationSession.js";
import { readCoachDecisionContext, buildCoachDecisionAdvisory } from "../../src/modules/coach/coachDecisionAdvisory.js";
const ok = { ok: true, readOnly: true, source: "AUTHENTICATED_REAL_CONTEXT", answer: "Read-only advice" };
const response = (status, body) => ({ status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body) });
function mock(opts = {}) {
  const state = { accessToken: "fixture-user-session", mode: "REAL", grant: "fixture-real-grant", calls: [], clears: 0, ...opts };
  const request = createRealCoachAskTransport({ apiUrl: "https://fixture.invalid", fetchImpl: async (...args) => { state.calls.push(args); return state.reply ? await state.reply() : response(200, ok); }, getStoredAccessToken: async () => state.accessToken, readProductMode: () => state.mode, readRealGrant: () => state.grant, clearRealGrant: () => { state.clears++; state.grant = null; } });
  const ask = (question = "Review my risk", accessToken = "fixture-user-session") => request({ accessToken, question });
  return { state, ask };
}

test("exact deployed REAL text ask only passes the existing route allowlist", () => {
  const server = fs.readFileSync(new URL("../../src/server.js", import.meta.url), "utf8");
  const match = server.match(/const deployedRealCoachAskAllowed =\s*([^;]+);/);
  assert.ok(match); assert.match(server, /const allowed =\s*deployedRealCoachAskAllowed \|\|/);
  assert.match(server, /return authRequired\(req, res, error => \{/);
  assert.match(server, /return realProductionGrantRequired\(/);
  assert.match(server, /process\.env\.REAL_ACCESS_ENABLED !== "true"/);
  for (const [deployed, method, path, expected] of [[true,"POST","/coach/ask",true],[false,"POST","/coach/ask",false],[true,"GET","/coach/ask",false],[true,"POST","/coach/dashboard",false],[true,"POST","/coach/voice/transcribe",false],[true,"POST","/coach/ask/",false],[true,"POST","/coach/ask/other",false]]) {
    assert.equal(vm.runInNewContext(match[1], { req: { method, path }, deployedRealUatAuthorized: () => deployed }), expected);
  }
});
test("current REAL session sends bearer plus session-bound grant with no-store", async () => {
  const {state,ask}=mock(); assert.equal((await ask()).answer,ok.answer); assert.equal(state.calls.length,1);
  const [url,options]=state.calls[0]; assert.equal(url,"https://fixture.invalid/coach/ask");
  assert.equal(options.headers.Authorization,"Bearer fixture-user-session"); assert.equal(options.headers["X-Real-Grant"],"fixture-real-grant"); assert.equal(options.cache,"no-store");
});
test("Practice, no grant, or wrong login cannot dispatch REAL Coach", async () => {
  for (const state of [{mode:"PRACTICE"},{grant:null},{accessToken:"different-login"}]) {
    const f=mock(state); await assert.rejects(f.ask(),{code:"REAL_STEP_UP_REQUIRED"}); assert.equal(f.state.calls.length,0);
  }
});
test("ordinary text limit remains 500 characters", async () => {
  const f=mock(); await assert.rejects(f.ask("x".repeat(501)),{code:"COACH_QUESTION_TOO_LONG"}); assert.equal(f.state.calls.length,0);
});
test("late reply after Practice selection or grant rotation cannot expose REAL data", async () => {
  for (const change of [{mode:"PRACTICE"},{grant:"new-grant"},{accessToken:"new-login"}]) {
    const f=mock();f.state.reply=async()=>{Object.assign(f.state,change);return response(200,ok);};
    await assert.rejects(f.ask(),{code:"REAL_STEP_UP_REQUIRED"});assert.equal(f.state.clears,0);
  }
});
test("expired authorization clears only the matching current grant", async () => {
  const f=mock({reply:async()=>response(403,{ok:false,code:"REAL_STEP_UP_REQUIRED"})});
  await assert.rejects(f.ask(),{code:"REAL_STEP_UP_REQUIRED"});assert.equal(f.state.clears,1);
  const stale=mock();stale.state.reply=async()=>{stale.state.grant="new-grant";return response(403,{ok:false});};
  await assert.rejects(stale.ask(),{code:"REAL_STEP_UP_REQUIRED"});assert.equal(stale.state.clears,0);assert.equal(stale.state.grant,"new-grant");
});
test("held route error is surfaced, non-authoritative success is rejected", async () => {
  const held=mock({reply:async()=>response(503,{ok:false,code:"REAL_LOCAL_UAT_ROUTE_HELD"})});await assert.rejects(held.ask(),{code:"REAL_LOCAL_UAT_ROUTE_HELD"});
  for(const body of [{ok:true,answer:"unsafe"},{...ok,source:"PRACTICE"},{...ok,readOnly:false}]){
    const f=mock({reply:async()=>response(200,body)});await assert.rejects(f.ask(),{code:"COACH_RESPONSE_UNAVAILABLE"});
  }
});
const session={summaryConfirmed:true,scenario:{source:"COACH_G_RECOVERY",action:"EXPLORE",decisionPriority:"GOAL_RECOVERY",investorReason:"MONTHLY recovery for Financial Goal.",recommendationContext:{recoveryOption:"MONTHLY"}},facts:{desiredOutcome:"Compare goal contributions while preserving date.",tradeOff:"Liquidity matters."}};
test("confirmed recovery conversation uses bounded structured intent rather than overlong prompt", () => {
  assert.ok(buildRecommendationPrompt(session).length>500);
  const {question,decisionContext}=buildDecisionRecommendationRequest(session);
  assert.ok(question.length<=500);assert.equal(decisionContext.recoveryOption,"MONTHLY");assert.equal(decisionContext.priority,"GOAL_RECOVERY");assert.equal(readCoachDecisionContext(decisionContext).valid,true);
  assert.throws(()=>buildDecisionRecommendationRequest({...session,summaryConfirmed:false}));
  const long=buildDecisionRecommendationRequest({...session,facts:{tradeOff:"x".repeat(400)}}).decisionContext;assert.equal(long.tradeOff.length,160);assert.equal(long.contextTruncated,true);
});
test("structured advisory does not confuse monthly recovery with generic cash or risk keywords", () => {
  const { decisionContext }=buildDecisionRecommendationRequest(session);
  const result=buildCoachDecisionAdvisory({context:decisionContext,holdings:[{}],cashData:{summary:{totalCash:396.15}},largestSector:{name:"Banking"}});
  assert.equal(result.recommendation,"REVIEW GOAL SCENARIO");assert.match(result.answer,/revised monthly contribution/);assert.match(result.answer,/remaining projected gap/);assert.match(result.answer,/read-only/);
  assert.ok(result.evidence.some(x=>x.includes("396.15")));assert.equal(result.confidence,null);
});
test("missing evidence is not represented as zero and forged context fields are rejected", () => {
  const {decisionContext}=buildDecisionRecommendationRequest(session);
  const missing=buildCoachDecisionAdvisory({context:decisionContext});assert.ok(!missing.evidence.some(x=>x.includes("Broker cash")));
  assert.equal(readCoachDecisionContext({...decisionContext,actualCash:100000}).valid,false);assert.equal(readCoachDecisionContext({...decisionContext,tradeOff:"x".repeat(161)}).valid,false);
  assert.equal(readCoachDecisionContext(undefined).context,null);
});
