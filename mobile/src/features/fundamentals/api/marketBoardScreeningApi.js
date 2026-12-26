// Public market research, read through the authenticated existing fundamentals router.
import { API_URL } from "../../../config/apiConfig";
export async function loadBoardScreening({accessToken,symbol,signal}={}){
 const token=String(accessToken??"").trim();
 if(!token||typeof symbol!=="string"||! /^[A-Z0-9.]{1,16}$/.test(symbol))throw Error("Screening requires authentication and a canonical symbol.");
 const response=await fetch(`${API_URL}/fundamentals/screening/${encodeURIComponent(symbol)}`,{method:"GET",signal,cache:"no-store",headers:{Authorization:`Bearer ${token}`}});
 if([401,403].includes(response.status)){const error=Error("Research authorization expired.");error.status=response.status;throw error;}
 if(!response.ok)return null;
 const p=await response.json(), r=p?.screening, s=p?.safeguards;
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
 return {symbol,scope:"SCREENING_ONLY",metrics,source,sourceNoteDate,metricsAsOf:date,inputDateStatus:r.inputDateStatus==="DATED"&&date?"DATED":"UNVERIFIED_OR_OUTDATED",ratingEligible:false};
}
