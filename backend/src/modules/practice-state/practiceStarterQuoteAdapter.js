// Read-only projection of the existing server's local verified EOD market cache.
import {deployedPractice,assertDeployedPracticeEnabled} from "../auth/deployedPracticePolicy.js";
import {starterRequire as check} from "./practiceStarterAllocation.candidate.js";
export function projectVerifiedPracticeStarterQuotes(cache,env=process.env,now=Date.now()){
  if(deployedPractice(env)){
    assertDeployedPracticeEnabled(env);
    const provider=env.PRACTICE_DEPLOYED_QUOTE_PROVIDER;
    check(typeof provider==="string"&&/^[A-Z][A-Z0-9_-]{1,63}$/.test(provider)&&
      // Production publishes verified NSE EOD prices under this historical cache name.
      // Permit that one LOCAL identifier only with its exact approved upstream provenance.
      (provider==="LOCAL_VERIFIED_EOD"
        ? cache?.upstreamSource==="APIFY_NSE_KENYA_MARKET_DATA"
        : !/(?:LOCAL|MOCK|DEMO|TEST|UNKNOWN|SYNTHETIC)/.test(provider))&&cache?.provider===provider&&
      cache.valuationEligible===true&&typeof cache.marketDate==="string"&&
      /^\d{4}-\d{2}-\d{2}$/.test(cache.marketDate)&&Number.isFinite(Date.parse(cache.marketDate))&&
      new Date(cache.marketDate).toISOString().slice(0,10)===cache.marketDate&&
      Date.parse(cache.marketDate)<=now&&now-Date.parse(cache.marketDate)<=7*86400000&&
      Array.isArray(cache.data)&&cache.data.length>0&&cache.count===cache.data.length&&cache.data.length<=5000,
      "PRACTICE_STARTER_QUOTES_UNAVAILABLE");
    return {source:"DEPLOYED_VERIFIED_MARKET",provider,asOf:cache.marketDate,
      rows:cache.data.map(row=>({symbol:row?.symbol,price:row?.price}))};
  }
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
