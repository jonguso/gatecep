// Separate provenance. Never return this as SCREENING_ONLY or publication data.
const reportDate="2026-12-29";
const sourceSha256="7f3a0d3d9a70701eb9d97d594fb08fde37d00adaadf925719417b974dd7a654f";
const fields=["earningsPerShare","dividendPerShare","bookValuePerShare","reportedPE","reportedPB","reportedDividendYield"];
export function normalizePrivateAxysResearch(p,symbol){
  const r=p?.privateResearch,s=p?.safeguards;
  if(p?.ok!==true||p.status!=="PRIVATE_POC"||p.symbol!==symbol||p.reportDate!==reportDate||p.sourceSha256!==sourceSha256||
     r?.symbol!==symbol||r.scope!=="PRIVATE_POC"||r.source!=="AIB-AXYS"||r.sourceNoteDate!==reportDate||
     r.reportPriceKind!=="AXYS_CURRENT_PRICE"||typeof r.reportPrice!=="number"||!Number.isFinite(r.reportPrice)||r.reportPrice<=0||
     r.earningsBasis!=="TRAILING_REPORTED"||r.metricsAsOf!==null||r.financialPeriodEnd!==null||r.financialPeriodVerified!==false||
     r.approvedFiling!==false||r.ratingEligible!==false||r.valuationEligible!==false||
     s?.scope!=="PRIVATE_POC"||s.approvedFiling!==false||s.financialPeriodVerified!==false||s.valuationEligible!==false||
     s.ratingEligible!==false||s.publicationAuthorized!==false||s.mayWritePortfolio!==false||
     !Array.isArray(r.flags)||r.flags.length>20||r.flags.some(f=>typeof f!=="string"||! /^[A-Z0-9_]{1,60}$/.test(f)))return null;
  const metrics={};
  for(const k of fields){const v=r.metrics?.[k];if(v!==null&&(typeof v!=="number"||!Number.isFinite(v)))return null;metrics[k]=v;}
  if(metrics.earningsPerShare===null||metrics.bookValuePerShare===null||
     metrics.dividendPerShare!==null&&metrics.dividendPerShare<0)return null;
  return {symbol,scope:"PRIVATE_POC",source:"AIB-AXYS",sourceNoteDate:reportDate,sourceSha256,
    reportPrice:r.reportPrice,reportPriceKind:"AXYS_CURRENT_PRICE",metrics,flags:[...r.flags],earningsBasis:"TRAILING_REPORTED",
    metricsAsOf:null,financialPeriodEnd:null,financialPeriodVerified:false,approvedFiling:false,ratingEligible:false,valuationEligible:false};
}
export function privateAxysClientAllowed({enabled,apiUrl,webOrigin,scope,realGrant}={}){
  return enabled===true&&typeof apiUrl==="string"&&/^http:\/\/(?:localhost|127\.0\.0\.1):4000$/.test(apiUrl)&&
    typeof webOrigin==="string"&&/^http:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?$/.test(webOrigin)&&
    scope==="REAL"&&typeof realGrant==="string"&&/^[a-f0-9]{64}$/.test(realGrant);
}
export async function requestPrivateAxysResearch({enabled,apiUrl,webOrigin,scope,realGrant,accessToken,symbol,signal,fetchImpl}={}){
  if(!privateAxysClientAllowed({enabled,apiUrl,webOrigin,scope,realGrant})||typeof accessToken!=="string"||!accessToken||
     typeof symbol!=="string"||! /^[A-Z0-9.]{1,16}$/.test(symbol)||typeof fetchImpl!=="function"||signal?.aborted)return null;
  const response=await fetchImpl(apiUrl+"/fundamentals/private-axys/"+encodeURIComponent(symbol),{method:"GET",cache:"no-store",
    redirect:"error",signal,headers:{Authorization:"Bearer "+accessToken,"X-Real-Grant":realGrant}});
  if(!response.ok)return null;
  return normalizePrivateAxysResearch(await response.json(),symbol);
}
