// Local Practice starter calculation. No financial mutation, browser data, or REAL authority.
import {createHash} from "node:crypto";
const CAPITAL_CENTS=1_000_000;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const securities=Object.freeze({
  "Growth Stocks":[["SCOM","Safaricom","Telecommunication","Telecommunications and digital payment exposure."],
    ["KEGN","KenGen","Energy","Electricity generation and infrastructure exposure."],
    ["EQTY","Equity Group","Banking","Banking and regional financial services exposure."]],
  "Dividend Stocks":[["SCOM","Safaricom","Telecommunication","Potential growth and dividend income."],
    ["EABL","East African Breweries","Manufacturing","Consumer-business exposure."],
    ["COOP","Co-operative Bank","Banking","Banking and potential income exposure."]],
  "ETF / Diversifier":[["GLD","Gold ETF","ETF","Diversification beyond ordinary shares."],
    ["SMWF","Satrix MSCI World Feeder","ETF","Diversified global-market exposure."]]
});
export function starterRequire(condition,code){
  if(!condition){const err=new Error(code);err.code=code;throw err;}
}
const check=starterRequire;
const money=cents=>cents/100;
const sha=value=>createHash("sha256").update(JSON.stringify(value),"utf8").digest("hex");
function priceCents(value){
  if(typeof value!=="string"&&typeof value!=="number")return null;
  const match=/^(0|[1-9][0-9]{0,10})(?:\.([0-9]{1,2})0*)?$/.exec(String(value));
  if(!match)return null;
  const cents=Number(match[1])*100+Number((match[2]||"").padEnd(2,"0"));
  return Number.isSafeInteger(cents)&&cents>0?cents:null;
}

// quotes is supplied exclusively by the server's verified market-cache adapter.
// Missing prices and unaffordable whole shares remain as unallocated virtual cash.
export function buildPracticeStarterPreview(owner,record,quotes){
  const dna=record?.dna, blueprint=record?.wealthBlueprint;
  check(typeof owner==="string"&&UUID.test(owner)&&dna?.userId===owner&&
    dna.id==="DNA-"+owner&&dna.productScope==="PRACTICE"&&dna.version==="1.0.0"&&
    ["CONSERVATIVE","BALANCED","GROWTH","AGGRESSIVE"].includes(dna.riskProfile)&&
    typeof dna.investorType==="string"&&dna.investorType.length>0&&
    Number.isFinite(dna.amount)&&dna.amount>0&&typeof dna.updatedAt==="string",
    "PRACTICE_STARTER_DNA_REQUIRED");
  const equity=blueprint?.allocation?.equity,income=blueprint?.allocation?.income;
  check(blueprint?.riskProfile===dna.riskProfile&&Number.isInteger(equity)&&equity>=0&&equity<=100&&
    Number.isInteger(income)&&income>=0&&income<=100&&equity+income>0&&equity+income<=100,
    "PRACTICE_STARTER_BLUEPRINT_INVALID");
  check((quotes?.source==="LOCAL_VERIFIED_EOD"||
    (quotes?.source==="DEPLOYED_VERIFIED_MARKET"&&typeof quotes.provider==="string"&&/^[A-Z][A-Z0-9_-]{1,63}$/.test(quotes.provider)))&&typeof quotes.asOf==="string"&&
    /^\d{4}-\d{2}-\d{2}(?:T.*Z)?$/.test(quotes.asOf)&&Number.isFinite(Date.parse(quotes.asOf))&&
    Array.isArray(quotes.rows)&&quotes.rows.length>0&&quotes.rows.length<=5000,
    "PRACTICE_STARTER_QUOTES_UNAVAILABLE");
  const candidates=new Set(Object.values(securities).flat().map(row=>row[0]));
  const prices=new Map(),seen=new Set();
  for(const quote of quotes.rows){
    if(!candidates.has(quote?.symbol))continue;
    check(!seen.has(quote.symbol),"PRACTICE_STARTER_DUPLICATE_QUOTE");
    seen.add(quote.symbol);
    const cents=priceCents(quote.price);
    if(cents!==null)prices.set(quote.symbol,cents);
  }
  const equityName=["GROWTH","AGGRESSIVE"].includes(dna.riskProfile)?"Growth Stocks":"ETF / Diversifier";
  const weights=[[equityName,equity],["Dividend Stocks",income]];
  const holdings=new Map(),missing=new Set(),unaffordable=new Set();
  let investedCents=0;
  const allocations=[];
  for(const [name,weight] of weights){
    const list=securities[name];
    allocations.push({name,weight:100*weight/(equity+income),amount:money(Math.floor(CAPITAL_CENTS*weight/(equity+income)))});
    if(weight===0)continue;
    // Divide normalized category capital equally by the number of securities.
    // Whole-share quantity uses integer arithmetic (no rounding up).
    const budget=Math.floor(CAPITAL_CENTS*weight/((equity+income)*list.length));
    for(const [symbol,securityName,sector,reason] of list){
      const cents=prices.get(symbol);
      if(!cents){missing.add(symbol);continue;}
      const quantity=Math.floor(budget/cents);
      if(!quantity){unaffordable.add(symbol);continue;}
      const old=holdings.get(symbol);
      const totalQuantity=(old?.quantity||0)+quantity;
      investedCents+=quantity*cents;
      holdings.set(symbol,{symbol,name:securityName,sector,quantity:totalQuantity,
        averagePrice:money(cents).toFixed(2),marketPrice:money(cents).toFixed(2),
        marketValue:money(totalQuantity*cents),profitLoss:0,reason:old?.reason||reason,
        source:"GATECEP_PRACTICE_PORTFOLIO",isPractice:true});
    }
  }
  check(holdings.size>0&&investedCents>0&&investedCents<=CAPITAL_CENTS,"PRACTICE_STARTER_NO_HOLDINGS");
  const plan={ownerId:owner,productScope:"PRACTICE",brokerId:"GDB",planVersion:1,
    dnaId:dna.id,dnaUpdatedAt:dna.updatedAt,investorPlanningAmount:dna.amount,investorType:dna.investorType,
    riskProfile:dna.riskProfile,quoteSource:quotes.source,quoteAsOf:quotes.asOf,
    ...(quotes.source==="DEPLOYED_VERIFIED_MARKET"?{quoteProvider:quotes.provider}:{}),
    startingAmount:money(CAPITAL_CENTS),investedAmount:money(investedCents),
    availableCash:money(CAPITAL_CENTS-investedCents),allocations,
    holdings:[...holdings.values()],missingSymbols:[...missing],unaffordableSymbols:[...unaffordable]};
  return {...plan,planSha256:sha(plan)};
}
