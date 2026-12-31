import test from "node:test";
import assert from "node:assert/strict";
import {normalizeNseMarketBoardScreeningEvidence,readNseMarketBoardScreeningEvidence} from "../../src/modules/fundamental-evidence/nseMarketBoardScreeningEvidence.mjs";
const now=Date.parse("2026-12-26T12:00:00Z");
const fixture=()=>({fetchedAt:"2026-12-26T03:00:00Z",stocks:[
 {symbol:"EQTY",fundSrc:"axys",metricsAsOf:null,priceDate:"2026-12-25",stale:false,isEtf:false,eps:5,dps:0,bookValuePerShare:20,pe:6,pb:1,dy:0,price:30},
 {symbol:"SCOM",fundSrc:"vendor",metricsAsOf:"2026-10-01",priceDate:"2026-12-25",stale:false,isEtf:false,eps:-2,dps:null,bookValuePerShare:12,pe:null,pb:2,dy:null,price:20}
]});
test("board aliases and metrics imported as screening only, without inventing filing or period",()=>{
 const r=normalizeNseMarketBoardScreeningEvidence(fixture(),{now});assert.equal(r.status,"SCREENING_ONLY");
 const e=r.rows.find(x=>x.symbol==="EQT");assert.equal(e.sourceSymbol,"EQTY");assert.equal(e.metrics.dividendPerShare,0);
 assert.equal(e.metricsAsOf,null);assert.equal(e.inputDateStatus,"MISSING_OR_INVALID");assert.equal(e.financialPeriodEnd,null);
 assert.equal(e.ratingEligible,false);assert.equal(e.approvedFiling,false);assert.equal(e.price,undefined);
 assert.equal(r.safeguards.valuationEligible,false);assert.equal(r.safeguards.ratingEligible,false);
 const s=r.rows.find(x=>x.symbol==="SCOM");assert.equal(s.metrics.earningsPerShare,-2);assert.equal(s.metrics.dividendPerShare,null);assert.equal(s.inputDateStatus,"DATED");
});
test("duplicate canonical rows removed; unknown and ETF instruments not relabelled",()=>{
 const f=fixture();f.stocks.push({...f.stocks[0],symbol:"EQT"},{symbol:"UNKNOWN",eps:50},{symbol:"GLD",eps:1});
 const r=normalizeNseMarketBoardScreeningEvidence(f,{now});assert.deepEqual(r.rows.map(x=>x.symbol),["SCOM"]);assert.deepEqual(r.duplicateCanonicalSymbols,["EQT"]);assert.equal(r.unsupported,2);
});
test("stale snapshot and impossible future input dates never masquerade as current report periods",()=>{
 const f=fixture();f.fetchedAt="2026-12-01T03:00:00Z";assert.equal(normalizeNseMarketBoardScreeningEvidence(f,{now}).status,"UNAVAILABLE");
 const g=fixture();g.stocks[0].metricsAsOf="2027-01-01";const r=normalizeNseMarketBoardScreeningEvidence(g,{now});
 assert.equal(r.rows[0].metricsAsOf,null);assert.equal(r.rows[0].ratingEligible,false);
});
test("fixed public GET, no credentials, no redirect; invalid response fails",async()=>{
 let calls=0;
 const result=await readNseMarketBoardScreeningEvidence({now,enabled:true,fetchImpl:async(url,opts)=>{
  calls++;assert.equal(url,"https://nse.gatecep.com/snapshot.json");assert.equal(opts.method,"GET");assert.equal(opts.redirect,"error");assert.equal(opts.credentials,"omit");assert.equal(opts.headers.authorization,undefined);
  return new Response(JSON.stringify(fixture()),{headers:{"content-type":"application/json"}});
 }});
 assert.equal(calls,1);assert.equal(result.status,"SCREENING_ONLY");
 await assert.rejects(readNseMarketBoardScreeningEvidence({now,enabled:true,fetchImpl:async()=>new Response("HTML",{headers:{"content-type":"text/html"}})}),/BOARD_RESPONSE_INVALID/);
});

test("legacy screening disabled by default and unless explicitly boolean true; no request",async()=>{
 const prior=process.env.NSE_LEGACY_BOARD_SCREENING_ENABLED;
 try {
  delete process.env.NSE_LEGACY_BOARD_SCREENING_ENABLED;
  let calls=0;const fetchImpl=async()=>{calls++;throw Error("must not fetch");};
  for(const options of [{},{enabled:false},{enabled:"true"}]){
   const r=await readNseMarketBoardScreeningEvidence({now,fetchImpl,...options});
   assert.equal(r.status,"UNAVAILABLE");assert.equal(r.reason,"LEGACY_BOARD_SCREENING_DISABLED");assert.deepEqual(r.rows,[]);assert.equal(r.safeguards.ratingEligible,false);
  }
  assert.equal(calls,0);
 } finally {
  if(prior===undefined)delete process.env.NSE_LEGACY_BOARD_SCREENING_ENABLED;else process.env.NSE_LEGACY_BOARD_SCREENING_ENABLED=prior;
 }
});
