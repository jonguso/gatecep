// Shared pure response validation for authenticated screening reads.
export function normalizeBoardScreeningResponse(p,symbol){
 const r=p?.screening, s=p?.safeguards;
 if(p?.ok!==true||p.status!=="SCREENING_ONLY"||p.symbol!==symbol||r?.symbol!==symbol||
  r.approvedFiling!==false||r.ratingEligible!==false||r.financialPeriodEnd!==null||
  s?.scope!=="SCREENING_ONLY"||s.approvedFiling!==false||s.financialPeriodVerified!==false||s.valuationEligible!==false||s.ratingEligible!==false)return null;
 const metrics={};
 for(const k of ["earningsPerShare","dividendPerShare","bookValuePerShare","reportedPE","reportedPB","reportedDividendYield"]){
  const value=r.metrics?.[k];metrics[k]=typeof value==="number"&&Number.isFinite(value)?value:null;
 }
 if(!Object.values(metrics).some(v=>v!==null))return null;
 const date=typeof r.metricsAsOf==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(r.metricsAsOf)?r.metricsAsOf:null;
 const source=r.source==="axys"?"AIB-AXYS":r.source==="vendor"?"MARKET_BOARD_VENDOR":null;
 const sourceNoteDate=source==="AIB-AXYS"&&typeof r.sourceNoteDate==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(r.sourceNoteDate)?r.sourceNoteDate:null;
 return {symbol,scope:"SCREENING_ONLY",metrics,source,sourceNoteDate,metricsAsOf:date,inputDateStatus:r.inputDateStatus==="DATED"&&date?"DATED":"UNVERIFIED_OR_OUTDATED",ratingEligible:false,
  snapshotFetchedAt:typeof p.snapshotFetchedAt==="string"?p.snapshotFetchedAt:null,
  brokerResearch:source==="AIB-AXYS"?r.brokerResearch??null:null};
}
