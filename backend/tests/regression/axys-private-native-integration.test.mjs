import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {makePrivateAxysEndpoint,privateAxysLocalAdmission,loadAcceptedPrivateAxysReport,PRIVATE_REPORT_SHA} from "../../src/modules/fundamental-evidence/axysPrivateResearch.mjs";
import {normalizePrivateAxysResearch,requestPrivateAxysResearch} from "../../../mobile/src/features/fundamentals/api/privateAxysResearchContract.js";
import {normalizeBoardScreeningResponse} from "../../../mobile/src/features/fundamentals/api/marketBoardScreeningContract.js";
import {resolveSecurityResearch} from "../../../mobile/src/features/fundamentals/api/securityResearchPresentation.js";
import {evaluateBrokerResearchScreen} from "../../../mobile/src/features/coach/coachSecurityDecisionService.js";
import {runCoachSecurityDecision} from "../../../mobile/src/features/coach/coachSecurityDecisionOrchestrator.js";
import {listRiskProfiles} from "../../../mobile/src/features/risk/riskProfiles.js";

const owner="11111111-1111-4111-8111-111111111111",session="test-session",grant="a".repeat(64);
const env={AXYS_PRIVATE_POC_ENABLED:"true",NODE_ENV:"development",UAT_RELEASE:"HOLD",REAL_LOCAL_UAT_ENABLED:"true",
  REAL_DEPLOYED_UAT_ENABLED:"false",REAL_ACCESS_ENABLED:"true",AXYS_PRIVATE_POC_OWNER_ID:owner,
  AXYS_PRIVATE_POC_PDF:"private-test-path",AXYS_PRIVATE_POC_BBOX:"private-test-path"};
const req=()=>({method:"GET",socket:{remoteAddress:"127.0.0.1"},headers:{host:"127.0.0.1:4000",origin:"http://localhost:8081"},
  user:{id:owner,role:"USER",status:"ACTIVE"},authSession:{id:session,userId:owner},
  realAccess:{scope:"REAL_INVESTOR",userId:owner,sessionId:session},params:{symbol:"EQT"}});
const row=()=>({symbol:"EQT",source:"AIB-AXYS",scope:"PRIVATE_POC",sourceNoteDate:"2026-12-29",reportPrice:100,
  reportPriceKind:"AXYS_CURRENT_PRICE",earningsBasis:"TRAILING_REPORTED",
  metrics:{earningsPerShare:10,bookValuePerShare:50,dividendPerShare:null,reportedPE:10,reportedPB:2,reportedDividendYield:null},
  flags:["DPS_NOT_REPORTED"],metricsAsOf:null,financialPeriodEnd:null,financialPeriodVerified:false,approvedFiling:false,ratingEligible:false,valuationEligible:false});
const doc=()=>({scope:"PRIVATE_POC",rows:[row()]});
const res=()=>({statusCode:200,headers:{},set(k,v){this.headers[k]=v;return this;},status(n){this.statusCode=n;return this;},json(p){this.payload=p;return this;}});
function response(){
  const e=makePrivateAxysEndpoint({env,readReport:doc}),r=res();e.gate(req(),r,()=>e.read(req(),r));assert.equal(r.statusCode,200);return r.payload;
}
test("private route disabled by default, production/cloud, external network, non-GET and proxy denied before any read",()=>{
  const blocked=[{...env,AXYS_PRIVATE_POC_ENABLED:"false"},{...env,NODE_ENV:"production"},{...env,REAL_ACCESS_ENABLED:"false"},
    {...env,UAT_RELEASE:"AUTHORIZED"},{...env,REAL_DEPLOYED_UAT_ENABLED:"true"},{...env,RAILWAY_PROJECT_ID:"any"},
    {...env,AXYS_PRIVATE_POC_OWNER_ID:"bad"},{...env,VERCEL:"1"}];
  for(const v of blocked)assert(!privateAxysLocalAdmission(req(),v));
  for(const change of [r=>r.socket.remoteAddress="192.168.1.1",r=>r.headers.host="external.test:4000",
    r=>r.headers.origin="https://outside.test",r=>r.headers["x-forwarded-for"]="127.0.0.1",r=>r.method="HEAD",
    r=>r.method="POST"]){const q=req();change(q);assert(!privateAxysLocalAdmission(q,env));}
  let reads=0,next=0;const e=makePrivateAxysEndpoint({env:{...env,AXYS_PRIVATE_POC_ENABLED:"false"},readReport:()=>{reads++;return doc();}});
  const r=res();e.gate(req(),r,()=>{next++;e.read(req(),r);});
  assert.equal(r.statusCode,404);assert.equal(reads,0);assert.equal(next,0);assert.match(r.headers["Cache-Control"],/no-store/);
});
test("actual handler requires configured owner and session-bound existing REAL grant before any file read",()=>{
  let reads=0;const e=makePrivateAxysEndpoint({env,readReport:()=>{reads++;return doc();}});
  for(const mutate of [r=>delete r.user,r=>delete r.realAccess,r=>r.realAccess.sessionId="other",
    r=>r.user.id="other",r=>r.user.role="ADMIN",r=>r.authSession.userId="other",r=>r.realAccess.scope="PRACTICE"]){
    const q=req(),r=res();mutate(q);e.read(q,r);assert.equal(r.statusCode,403);
  }
  assert.equal(reads,0);const r=res();e.gate(req(),r,()=>e.read(req(),r));assert.equal(reads,1);
  assert.equal(r.payload.status,"PRIVATE_POC");assert.equal(r.payload.sourceSha256,PRIVATE_REPORT_SHA);
  assert.equal(r.payload.privateResearch.reportPriceKind,"AXYS_CURRENT_PRICE");
  assert.equal(r.payload.safeguards.ratingEligible,false);assert.equal(r.payload.safeguards.publicationAuthorized,false);
  assert.equal(r.payload.privateResearch.metrics.dividendPerShare,null);assert(!JSON.stringify(r.payload).includes("private-test-path"));
});
test("unmapped symbol, file error and scope/promotion laundering fail closed",()=>{
  const q=req();q.params.symbol="ZZZZ";const r=res();makePrivateAxysEndpoint({env,readReport:doc}).read(q,r);assert.equal(r.statusCode,404);
  for(const readReport of [()=>{throw Error("secret path");},()=>({scope:"PRIVATE_POC",rows:[{...row(),ratingEligible:true}]})]){
    const r=res();makePrivateAxysEndpoint({env,readReport}).read(req(),r);assert.equal(r.statusCode,503);assert(!JSON.stringify(r.payload).includes("secret path"));
  }
  assert.throws(()=>loadAcceptedPrivateAxysReport({pdfPath:"relative.pdf",bboxPath:"relative.html"}));
});
test("mobile private contract quarantines report from existing board, publication and rating engines",()=>{
  const p=response(),r=normalizePrivateAxysResearch(p,"EQT");
  assert.equal(r.scope,"PRIVATE_POC");assert.equal(r.metrics.dividendPerShare,null);
  assert.equal(normalizeBoardScreeningResponse(p,"EQT"),null);
  assert.equal(resolveSecurityResearch("EQT",{status:"fulfilled",value:null},{status:"fulfilled",value:r}).screening,null);
  assert.equal(evaluateBrokerResearchScreen({screening:r,security:{symbol:"EQT",sector:"Banking"},price:100,marketDate:"2026-12-29",now:Date.parse("2026-12-30")}),null);
  for(const mutate of [p=>p.status="SCREENING_ONLY",p=>p.privateResearch.valuationEligible=true,p=>p.privateResearch.financialPeriodEnd="2025-12-31",
    p=>p.safeguards.publicationAuthorized=true,p=>p.privateResearch.metrics.earningsPerShare="10",p=>p.privateResearch.sourceNoteDate="2026-12-30"]){
    const q=structuredClone(p);mutate(q);assert.equal(normalizePrivateAxysResearch(q,"EQT"),null);
  }
});
test("client sends no request outside explicit loopback REAL context, uses existing grant and no-store",async()=>{
  let calls=0;const base={enabled:true,apiUrl:"http://127.0.0.1:4000",webOrigin:"http://localhost:8081",scope:"REAL",realGrant:grant,accessToken:"token",symbol:"EQT",
    fetchImpl:async(url,opts)=>{calls++;assert.equal(url,"http://127.0.0.1:4000/fundamentals/private-axys/EQT");
      assert.equal(opts.headers["X-Real-Grant"],grant);assert.equal(opts.headers.Authorization,"Bearer token");assert.equal(opts.cache,"no-store");assert.equal(opts.redirect,"error");
      return {ok:true,json:async()=>response()};}};
  for(const bad of [{enabled:false},{scope:"PRACTICE"},{scope:"REAL_LOCKED"},{realGrant:null},{apiUrl:"https://gatecep.test"},{webOrigin:"https://gatecep.test"}])
    assert.equal(await requestPrivateAxysResearch({...base,...bad}),null);
  assert.equal(calls,0);
  assert.equal((await requestPrivateAxysResearch(base)).scope,"PRIVATE_POC");assert.equal(calls,1);
});
function coachDeps({withQuote=true,withBoard=true}={}){
  const now=Date.now(),date=new Date(now).toISOString().slice(0,10),timestamp=new Date(now).toISOString();
  const admission={token:"token",grant,ownerId:owner};
  const values=[["EQT",1000,10,"Banking"],["SCOM",2000,20,"Telecom"],["BAT",2000,20,"Manufacturing & Allied"],["KPLC",2000,20,"Energy"],["CIC",1000,10,"Insurance"],["NMG",2000,20,"Commercial & Services"]];
  const wealth={active:true,sourceId:"ALL",safeguards:{practiceIncluded:false},reconciliation:{balanced:true},holdingsValue:10000,availableCash:1000,netWorth:11000,
    holdings:values.map(([symbol,marketValue,quantity,sector])=>({symbol,marketValue,quantity,sector}))};
  const dna={authority:"SERVER_REAL_DNA",ownerId:owner,productScope:"REAL",realDNAStatus:"READY",investorDNA:{riskProfile:"BALANCED"}};
  const config={productMode:"REAL",profileCode:"BALANCED",limits:{...listRiskProfiles().find(p=>p.code==="BALANCED").limits}};
  const board={symbol:"EQT",scope:"SCREENING_ONLY",source:"AIB-AXYS",sourceNoteDate:date,metricsAsOf:null,
    inputDateStatus:"UNVERIFIED_OR_OUTDATED",snapshotFetchedAt:timestamp,ratingEligible:false,
    metrics:{earningsPerShare:20,bookValuePerShare:50,dividendPerShare:5},
    brokerResearch:{inputDateState:"ABSENT",benchmark:{ifb:12.45,asOf:date,origin:"BOARD_DATED_REFERENCE",equityRiskPremium:5.5}}};
  return {requireRealAdvisoryContext:async()=>admission,loadCanonicalRealWealthMetrics:async()=>wealth,loadServerRealInvestorContext:async()=>dna,
    readRealRiskConfiguration:async()=>config,loadCanonicalNseQuotes:async()=>({valuationEligible:withQuote,status:"EOD",source:"VERIFIED",marketDate:date,quotes:withQuote?[{symbol:"EQT",price:100,quotedAt:timestamp}]:[]}),
    loadPublishedFundamental:async()=>null,loadBoardScreening:async()=>withBoard?board:null,
    buildResearchReadyFundamentals:()=>{throw Error("unexpected");},buildStockResearchReport:()=>{throw Error("unexpected");}};
}
const intent={symbol:"EQT",action:"BUY",shares:null,budget:515};
test("private note cannot change existing verified-quote rating, confidence, share math or portfolio impacts",async()=>{
  const deps=coachDeps(),input={intent,accessToken:"token"};
  const baseline=await runCoachSecurityDecision(input,deps);
  assert.equal(baseline.result.recommendation,"STRONG BUY");
  const privateResearch=normalizePrivateAxysResearch(response(),"EQT");
  const result=await runCoachSecurityDecision(input,{...deps,loadPrivateAxysResearch:async()=>privateResearch});
  assert.equal(result.result.privateResearchAvailable,true);assert.match(result.result.evidence.at(-1),/Not used for this rating/);
  const expected=structuredClone(result.result);delete expected.privateResearchAvailable;expected.evidence.pop();
  assert.deepEqual(expected,baseline.result);
  for(const options of [{withQuote:false},{withBoard:false}]){
    const result=await runCoachSecurityDecision(input,{...coachDeps(options),loadPrivateAxysResearch:async()=>privateResearch});
    assert.equal(result.result.recommendation,"NOT RATED");assert.equal(result.result.confidence,null);
    if(options.withQuote===false)assert.equal(result.result.context?.quantity,undefined);
  }
});
test("revoked grant during private read suppresses the entire Coach result",async()=>{
  const deps=coachDeps();let revoked=false;
  const orig=deps.requireRealAdvisoryContext;deps.requireRealAdvisoryContext=async()=>{if(revoked)throw Error("REAL_STEP_UP_REQUIRED");return orig();};
  deps.loadPrivateAxysResearch=async()=>{revoked=true;return normalizePrivateAxysResearch(response(),"EQT");};
  await assert.rejects(runCoachSecurityDecision({intent,accessToken:"token"},deps),/REAL_STEP_UP_REQUIRED/);
});
test("actual application wiring uses existing auth/grant and shared company/security research screens, never basket input",()=>{
  const root=new URL("../../../",import.meta.url),read=p=>readFileSync(new URL(p,root),"utf8");
  assert.match(read("backend/src/modules/fundamental-evidence/fundamentalRead.routes.js"),/router\.get\("\/private-axys\/:symbol",privateAxys\.gate,authRequired,realProductionGrantRequired,privateAxys\.read\)/);
  for(const p of ["mobile/app/company/[symbol].js","mobile/app/security/[symbol].js"])assert.match(read(p),/privateResearch=\{privateResearch\}/);
  assert.match(read("mobile/src/features/fundamentals/api/useSecurityResearch.js"),/context\.scope==="REAL"\?\[loadPrivateAxysResearch/);
  const runtime=read("mobile/src/features/coach/coachSecurityDecisionRuntime.js");
  assert.match(runtime,/runCoachSecurityDecision\(input,\{[\s\S]*?loadPrivateAxysResearch/);
  assert.doesNotMatch(runtime.split("export const loadCoachPortfolioOpportunity")[1],/loadPrivateAxysResearch/);
  assert.match(read("mobile/src/components/markets/SecurityResearchEvidence.js"),/not an approved annual filing, canonical valuation price, Coach G rating input or opportunity basket candidate/);
});
