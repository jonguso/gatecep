import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assessBoardPriceCoverage,assessBoardNewsCoverage,readPublicBoardFeed,createBoardFeedReader} from "../../src/modules/market-cache/nseMarketBoardFeed.mjs";
import {normalizeNseMarketBoardScreeningEvidence} from "../../src/modules/fundamental-evidence/nseMarketBoardScreeningEvidence.mjs";
import {NSE_SECURITIES} from "../../src/data/nseSecurityMaster.js";
const now=Date.parse("2026-12-26T12:00:00Z"), date="2026-12-25";
const market=()=>({fetchedAt:"2026-12-26T05:00:00Z",stocks:NSE_SECURITIES.map(s=>({symbol:s.symbol==="EQT"?"EQTY":s.symbol,price:100,priceDate:date,stale:false})),
 sources:{bookValue:"AXYS Weekly Equities Note (27 Sep 2026)",fundamentals:"AXYS Weekly Equities Note (27 Sep 2026): trailing EPS and dividends per share, divided by the live price"}});
const news=()=>({mirroredAt:"2026-12-26T05:00:00Z",checkedAt:"2026-12-26T04:59:00Z",stale:false,articles:[{id:"1",title:"Fixture report",source:"Fixture",url:"https://example.com/a",publishedAt:"2026-12-25T12:00:00Z",symbols:["EQTY"]}],sources:[{status:"connected"}],events:[{}],verifiedCalendarConnected:false});
test("complete canonical price coverage is never itself verified EOD authority",()=>{
 const r=assessBoardPriceCoverage(market(),{now,marketDate:date});
 assert.equal(r.fullSameDayCoverage,true);assert.equal(r.usableRows,NSE_SECURITIES.length);assert.equal(r.valuationEligible,false);
 assert.equal(r.rows.find(x=>x.symbol==="EQT")?.price,100);
});
test("reject missing stale mixed-date unknown and duplicate prices; never infer a market date",()=>{
 const f=market();f.stocks=f.stocks.filter(x=>x.symbol!=="SCOM");f.stocks.find(x=>x.symbol==="KCB").stale=true;f.stocks.find(x=>x.symbol==="BAT").priceDate="2026-12-24";
 f.stocks.find(x=>x.symbol==="COOP").price=0;f.stocks.push({symbol:"EQT",price:100,priceDate:date,stale:false},{symbol:"UNKNOWN",price:100,priceDate:date,stale:false});
 const r=assessBoardPriceCoverage(f,{now,marketDate:date});assert.equal(r.fullSameDayCoverage,false);
 assert.deepEqual(r.missingSymbols,["SCOM"]);assert.deepEqual(r.flaggedSymbols,["KCB"]);assert.deepEqual(r.otherDateSymbols,["BAT"]);assert.deepEqual(r.invalidPriceSymbols,["COOP"]);assert.deepEqual(r.duplicateSymbols,["EQT"]);assert.equal(r.unsupportedRows,1);
 assert.equal(assessBoardPriceCoverage(f,{now}).status,"REVIEW_REQUIRED");
 assert.equal(assessBoardPriceCoverage(f,{now,marketDate:"2027-01-01"}).status,"REVIEW_REQUIRED");
});
test("AXYS declared note date is retained separately; missing financial input and period remain missing",()=>{
 const f=market();const eq=f.stocks.find(x=>x.symbol==="EQTY");Object.assign(eq,{fundSrc:"axys",eps:5,dps:0,metricsAsOf:null});
 const r=normalizeNseMarketBoardScreeningEvidence(f,{now}).rows.find(x=>x.symbol==="EQT");
 assert.equal(r.sourceNoteDate,"2026-09-27");assert.equal(r.metricsAsOf,null);assert.equal(r.financialPeriodEnd,null);assert.equal(r.ratingEligible,false);
 eq.fundSrc="vendor";assert.equal(normalizeNseMarketBoardScreeningEvidence(f,{now}).rows.find(x=>x.symbol==="EQT").sourceNoteDate,null);
});
test("news dates and links checked; duplicate or future articles never counted; calendar not promoted",()=>{
 const n=news();n.articles.push({...n.articles[0]},{...n.articles[0],id:"2",url:"javascript:alert(1)"},{...n.articles[0],id:"3",publishedAt:"2027-01-01T00:00:00Z"});
 const r=assessBoardNewsCoverage(n,{now});assert.equal(r.datedUniqueArticles,1);assert.equal(r.duplicateArticleIds,1);assert.equal(r.invalidArticles,2);assert.equal(r.matchedCanonicalSymbols,1);assert.equal(r.newsEligible,false);assert.equal(r.calendarEligible,false);
 n.mirroredAt="2026-12-20T00:00:00Z";assert.equal(assessBoardNewsCoverage(n,{now}).status,"REVIEW_REQUIRED");
});
test("public news request has fixed endpoint and no auth, redirects or implicit feed",async()=>{
 const f=await readPublicBoardFeed("news",{fetchImpl:async(url,opts)=>{assert.equal(url,"https://nse.gatecep.com/news-snapshot.json");assert.equal(opts.credentials,"omit");assert.equal(opts.redirect,"error");assert.equal(opts.headers.authorization,undefined);return new Response(JSON.stringify(news()),{headers:{"content-type":"application/json"}});}});
 assert.equal(f.articles.length,1);await assert.rejects(readPublicBoardFeed("unknown"),/BOARD_FEED_UNKNOWN/);
});
test("shared reader coalesces calls, expires success, backs off failure",async()=>{
 let clock=0,calls=0,fail=false;const read=createBoardFeedReader({clock:()=>clock,load:async()=>{calls++;if(fail)throw Error("fixture");return {ok:true};}});
 await Promise.all([read("market"),read("market")]);assert.equal(calls,1);await read("market");assert.equal(calls,1);
 clock=300001;fail=true;await assert.rejects(read("market"));await assert.rejects(read("market"));assert.equal(calls,2);
 clock+=60001;fail=false;assert.deepEqual(await read("market"),{ok:true});assert.equal(calls,3);
});
test("screening API separately authenticated and never replaces approved filing lookup",()=>{
 const source=readFileSync(new URL("../../src/modules/fundamental-evidence/fundamentalRead.routes.js",import.meta.url),"utf8");
 assert.match(source,/router\.get\("\/screening\/:symbol"[^]*?authRequired/);assert.match(source,/Cache-Control","no-store"/);
 assert.match(source,/router\.get\(\s*"\/:symbol",\s*authRequired/);assert.match(source,/await findFundamentalRecordBySymbol/);
 assert.match(source,/fundamentals:\s*record\.fundamentalPayload/);
});

test("Security Analysis displays separate AXYS screening metrics and delegates the rating to the existing Coach G",()=>{
 const src=readFileSync(new URL("../../../mobile/app/security/[symbol].js",import.meta.url),"utf8");
 assert.doesNotMatch(src,/buildWatchlistScores|generateWatchlistSignals|scored\.confidence|Coach G Rating/);
 assert.match(src,/loadPublishedFundamental\(\{ accessToken, symbol: researchSymbol, signal: controller.signal \}\)/);
 assert.match(src,/loadBoardScreening\(\{ accessToken, symbol: researchSymbol, signal: controller.signal \}\)/);
 assert.match(src,/research\?\.accessToken === accessToken && research\?\.symbol === researchSymbol/);
 assert.match(src,/active = false; clearTimeout\(timer\); controller.abort\(\)/);
 assert.match(src,/AIB-AXYS broker research/);assert.match(src,/Screening metrics are not an approved filing or a Coach G rating/);
 assert.match(src,/requestFloatingCoachGOpen\(\{\s*source: "SECURITY_ANALYSIS",\s*question: `Should I buy \$\{researchSymbol\}\?\`/);
 assert.match(src,/function screeningMetric\(value, suffix = ""\)/);
 assert.match(src,/buildSecurityEducationModel\(security \|\| \{\}, fundamentals\)/);
 assert.doesNotMatch(src,/buildSecurityEducationModel\([^)]*screening/);
});
