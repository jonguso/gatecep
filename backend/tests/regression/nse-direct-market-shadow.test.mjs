import test from "node:test";
import assert from "node:assert/strict";
import {parseMansaMarketHTML,parseMarketLensHTML,assessDirectMarketShadow,fetchDirectMarketSource} from "../../src/services/marketData/NseDirectMarketShadow.mjs";
const date="2026-12-30";
const row=(symbol,price)=>`<tr class="q"><td>1</td><td><span>${symbol}</span></td><td>${price}</td><td>0</td><td>0</td><td>10</td><td>20</td><td>30</td></tr>`;
const mansa=(rows,market="on Wednesday, 30 December 2026",update="Updated 30 Dec 2026, 18:01 GMT+3")=>`<html><p>${market}</p><p>${update}</p><table><tbody>${rows}</tbody></table></html>`;
const lens=records=>{
 const p=[null,null,{"securities-list":3},{data:4},[]];
 for(const r of records){let ref=p.length;const o={};p.push(o);p[4].push(ref);for(const [k,v] of Object.entries(r)){o[k]=p.length;p.push(v);}}
 return `<script id="__NUXT_DATA__" type="application/json">${JSON.stringify(p)}</script>`;
};
const record=(symbol,price,extra={})=>({symbol,current_price:price,price_date:date,is_active:true,is_price_stale:false,...extra});
test("Mansa source preserves canonical aliases, source date and reported update separately",()=>{
 const x=parseMansaMarketHTML(mansa(row("EQTY","100.25")+row("SCOM","33.35")));
 assert.equal(x.rows[0].symbol,"EQT");assert.equal(x.rows[0].vendorSymbol,"EQTY");assert.equal(x.rows[0].reportedPrice,100.25);
 assert.equal(x.rows[0].rowStale,null);assert.equal(x.metadata.marketDate,date);assert.equal(x.metadata.sessionUpdatedAt,date+"T18:01:00+03:00");assert.equal(x.valuationEligible,false);
});
test("missing Mansa date is never borrowed from header timestamp or other vendor",()=>{
 const x=parseMansaMarketHTML(mansa(row("EQTY","100.25"),"No reported market date"));
 assert.equal(x.rows[0].marketDate,null);assert.equal(x.rows[0].dateBasis,"UNKNOWN");
 const y=parseMarketLensHTML(lens([record("EQTY",100.25)]));
 assert.equal(assessDirectMarketShadow({mansa:x,marketLens:y,expectedMarketDate:date}).rows.find(r=>r.symbol==="EQT").comparison,"NOT_COMPARABLE");
});
test("distinct dates in Mansa header are flagged",()=>{
 const x=parseMansaMarketHTML(mansa(row("EQT","100.25"),"on Tuesday, 29 December 2026"));assert.equal(x.metadata.dateDisagreement,true);
});
test("MarketLens Nuxt shape decodes without executing script and keeps own status",()=>{
 const x=parseMarketLensHTML(lens([record("EQTY",100.25),record("SCOM",33.35,{is_price_stale:true}),record("KCB",88,{is_active:false}),record("BAT",497,{price_date:null,is_price_stale:null})]));
 assert.equal(x.rows[0].symbol,"EQT");assert.equal(x.rows[1].rowStale,true);assert.equal(x.rows[2].active,false);assert.equal(x.rows[3].marketDate,null);assert.equal(x.rows[3].rowStale,null);
});
test("duplicates, unknown symbols, malformed prices and nonmatching sessions remain unpromoted",()=>{
 const x=parseMansaMarketHTML(mansa(row("EQTY","100.25")+row("EQT","100.25")+row("UNKNOWN","10")+row("SCOM","bad 33.35")+row("KCB","88")));
 assert.deepEqual(x.duplicateSymbols,["EQT"]);assert.equal(x.unsupportedRows,1);assert.equal(x.rows.find(r=>r.symbol==="SCOM").reportedPrice,null);
 const y=parseMarketLensHTML(lens([record("KCB",88,{price_date:"2026-12-29"})]));
 const s=assessDirectMarketShadow({mansa:x,marketLens:y,expectedMarketDate:date});
 assert.equal(s.rows.find(r=>r.symbol==="KCB").comparison,"NOT_COMPARABLE");
});
test("exact and different reported prices are only shadow observations",()=>{
 const m=parseMansaMarketHTML(mansa(row("EQTY","100.25")+row("SCOM","33.35")));
 const l=parseMarketLensHTML(lens([record("EQTY",100.25),record("SCOM",33)]));
 const s=assessDirectMarketShadow({mansa:m,marketLens:l,expectedMarketDate:date});
 assert.equal(s.counts.EXACT_REPORTED_PRICE,1);assert.equal(s.counts.DIFFERENT_REPORTED_PRICE,1);
 assert.equal(s.valuationEligible,false);assert.equal(s.publicationAuthorized,false);assert.equal(s.sourceUsageAuthorized,false);
});
test("stale evidence is source-specific and does not become an authoritative price",()=>{
 const m=parseMansaMarketHTML(mansa(row("CABL","1.71")));
 const l=parseMarketLensHTML(lens([record("CABL",1.71,{is_price_stale:true})]));
 const r=assessDirectMarketShadow({mansa:m,marketLens:l,expectedMarketDate:date}).rows.find(x=>x.symbol==="CABL");
 assert.equal(r.mansa.rowStale,null);assert.equal(r.marketLens.rowStale,true);assert.equal(r.comparison,"NOT_COMPARABLE");
});
test("source requests require explicit approval; fixed HTTPS GET with no credentials or redirects",async()=>{
 let calls=0;const f=async(url,opts)=>{calls++;assert.equal(url,"https://www.mansamarkets.com/kenya");assert.equal(opts.method,"GET");assert.equal(opts.credentials,"omit");assert.equal(opts.redirect,"error");return new Response(mansa(row("SCOM","33.35")),{headers:{"content-type":"text/html"}});};
 await assert.rejects(fetchDirectMarketSource("MANSA_MARKETS",{fetchImpl:f}),/SOURCE_ACCESS_REVIEW_REQUIRED/);assert.equal(calls,0);
 const x=await fetchDirectMarketSource("MANSA_MARKETS",{sourceAccessApproved:true,fetchImpl:f});assert.equal(calls,1);assert.equal(x.valuationEligible,false);
 await assert.rejects(fetchDirectMarketSource("UNKNOWN",{sourceAccessApproved:true,fetchImpl:f}),/UNKNOWN_DIRECT_SOURCE/);assert.equal(calls,1);
});
test("unexpected payloads fail closed",()=>{
 assert.throws(()=>parseMansaMarketHTML("<html>not a stock table</html>"),/MANSA_STOCK_TABLE_NOT_RECOGNIZED/);
 assert.throws(()=>parseMarketLensHTML("<html>no Nuxt</html>"),/MARKETLENS_NUXT_PAYLOAD_NOT_RECOGNIZED/);
});
