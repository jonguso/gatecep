// H25D private UAT bridge. Never a publication, canonical quote, or public board row.
const hash="7f3a0d3d9a70701eb9d97d594fb08fde37d00adaadf925719417b974dd7a654f";
const date="2026-12-29";
export const PRIVATE_AXYS_METHOD="PRIVATE_AXYS_EARNINGS_YIELD_SCREEN";
export const PRIVATE_AXYS_BASIS="PRIVATE_AXYS_SCREEN";
export const PRIVATE_AXYS_DISCLOSURE="PRIVATE POC — hypothetical AXYS screening; limited research confidence; reporting period unverified; not an approved filing or trade instruction.";
// Exact previously accepted H22 dated reference, not a live yield or a value from AXYS.
const benchmark=Object.freeze({ifb:12.45,asOf:"2026-10-22",origin:"H22_DATED_REFERENCE",equityRiskPremium:5.5});
const admitted=new WeakSet();
const finite=v=>typeof v==="number"&&Number.isFinite(v);
export function privateAxysScreeningAllowed({enabled,pocEnabled,apiUrl,webOrigin}={}){
 return enabled===true&&pocEnabled===true&&apiUrl==="http://127.0.0.1:4000"&&webOrigin==="http://127.0.0.1:8081";
}
// Input comes exclusively from the authenticated, owner-gated H24F API normalizer.
export function createNativeAxysPrivateScreen(r,{enabled=false,symbol}={}){
 if(!enabled||!r||r.symbol!==symbol||typeof symbol!=="string"||!/^[A-Z0-9.]{1,16}$/.test(symbol)||
 r.scope!=="PRIVATE_POC"||r.source!=="AIB-AXYS"||r.sourceSha256!==hash||r.sourceNoteDate!==date||
 r.earningsBasis!=="TRAILING_REPORTED"||r.metricsAsOf!==null||r.financialPeriodEnd!==null||
 r.financialPeriodVerified!==false||r.approvedFiling!==false||r.ratingEligible!==false||r.valuationEligible!==false||
 !finite(r.metrics?.earningsPerShare)||!finite(r.metrics?.bookValuePerShare)||
 !(r.metrics?.dividendPerShare===null||(finite(r.metrics?.dividendPerShare)&&r.metrics.dividendPerShare>=0)))return null;
 const screen=Object.freeze({symbol,scope:"PRIVATE_POC_SCREENING",source:"AIB-AXYS",sourceNoteDate:date,sourceSha256:hash,
  ratingEligible:false,valuationEligible:false,approvedFiling:false,financialPeriodVerified:false,metricsAsOf:null,inputDateStatus:"UNDATED",
  metrics:Object.freeze({earningsPerShare:r.metrics.earningsPerShare,bookValuePerShare:r.metrics.bookValuePerShare,dividendPerShare:r.metrics.dividendPerShare}),
  brokerResearch:Object.freeze({inputDateState:"ABSENT",benchmark})});
 admitted.add(screen);return screen;
}
export const isNativeAxysPrivateScreen=s=>!!s&&typeof s==="object"&&admitted.has(s);
