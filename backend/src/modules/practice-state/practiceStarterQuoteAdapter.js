// Read-only projection of the existing server's local verified EOD market cache.
import {starterRequire as check} from "./practiceStarterAllocation.candidate.js";
export function projectVerifiedPracticeStarterQuotes(cache){
  check(cache?.provider==="LOCAL_VERIFIED_EOD"&&cache.valuationEligible===true&&
    typeof cache.marketDate==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(cache.marketDate)&&
    Number.isFinite(Date.parse(cache.marketDate))&&new Date(cache.marketDate).toISOString().slice(0,10)===cache.marketDate&&
    Array.isArray(cache.data)&&cache.data.length>0&&cache.count===cache.data.length&&cache.data.length<=5000,
    "PRACTICE_STARTER_QUOTES_UNAVAILABLE");
  // marketCache.service canonicalizes EQT -> EQTY and removes .NR suffixes.
  // Use those canonical symbols; never synthesize a quote or request live prices.
  const rows=cache.data.map(row=>({symbol:row?.symbol,price:row?.price}));
  return {source:"LOCAL_VERIFIED_EOD",asOf:cache.marketDate,rows};
}
