// Navigation decisions only. Financial records are read through existing authenticated APIs.
const require=(ok,code="REAL_ENTRY_PORTFOLIO_RESPONSE_INVALID")=>{if(!ok)throw Error(code);};
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const number=value=>{
 if(typeof value!=="number"&&!(typeof value==="string"&&/^-?\d+(?:\.\d+)?$/.test(value)))return null;
 const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;
};
// Matches the currently supported canonical broker account keys in the verified snapshot writer.
const key=value=>typeof value==="string"&&/^(AIB|ABC)\|[^|\s][^|]*$/.test(value)&&value===value.trim()&&value===value.toUpperCase();
const simulated=value=>typeof value==="string"&&/PRACTICE|DEMO|SIMULAT|^SIM(?:\||$)|^GDB(?:\||$)|^GATECEP/i.test(value);
const scopeAllowed=row=>(!Object.hasOwn(row,"productScope")||row.productScope==="REAL")&&
 (!Object.hasOwn(row,"product_scope")||row.product_scope==="REAL");
function countsEqual(a,b){return a.size===b.size&&[...a].every(k=>b.has(k));}
export function classifyRealPortfolioPresence(portfolio,catalog,ownerId){
 require(object(portfolio)&&portfolio.ok===true&&Array.isArray(portfolio.holdings)&&Array.isArray(portfolio.cashBalances)&&
  object(catalog)&&catalog.ok===true&&Array.isArray(catalog.accounts));
 const cash=number(portfolio.availableCash);
 require(cash!==null&&object(portfolio.summary)&&number(portfolio.summary.totalHoldings)===portfolio.holdings.length);
 require(catalog.accounts.length>=1&&catalog.accounts[0]?.broker==="ALL"&&catalog.accounts[0]?.type==="ALL");
 const accounts=catalog.accounts.slice(1);
 require(accounts.every(object));
 require(!accounts.some(a=>a.broker==="ALL"||simulated(a.broker)||!scopeAllowed(a)||a.type==="PRACTICE"||a.type==="DEMO"),"REAL_ENTRY_PORTFOLIO_SCOPE_INVALID");
 const holdings=new Map(),balances=new Map(),accountKeys=new Set();
 for(const h of portfolio.holdings){
  require(object(h)&&h.userId===ownerId&&typeof h.broker==="string"&&h.broker.trim()&&typeof h.symbol==="string"&&h.symbol.trim());
  require(scopeAllowed(h)&&!simulated(h.broker)&&!simulated(h.source),"REAL_ENTRY_PORTFOLIO_SCOPE_INVALID");
  require(number(h.quantity)!==null&&number(h.quantity)>0);
  if(!holdings.has(h.broker))holdings.set(h.broker,new Set());
  require(!holdings.get(h.broker).has(h.symbol),"REAL_ENTRY_PORTFOLIO_RESPONSE_INVALID");
  holdings.get(h.broker).add(h.symbol);
 }
 for(const c of portfolio.cashBalances){
  require(object(c)&&typeof c.broker==="string"&&c.broker.trim()&&number(c.cashBalance)!==null);
  require((!Object.hasOwn(c,"userId")||c.userId===ownerId)&&(!Object.hasOwn(c,"user_id")||c.user_id===ownerId),"REAL_ENTRY_PORTFOLIO_SCOPE_INVALID");
  require(scopeAllowed(c)&&!simulated(c.broker)&&!simulated(c.source),"REAL_ENTRY_PORTFOLIO_SCOPE_INVALID");
  require(!balances.has(c.broker));balances.set(c.broker,number(c.cashBalance));
 }
 for(const a of accounts){
  require(typeof a.broker==="string"&&a.broker.trim()&&["BROKER","IMPORTED"].includes(a.type));
  require(!accountKeys.has(a.broker));accountKeys.add(a.broker);
  const count=number(a.holdingsCount),available=number(a.availableCash);
  require(count!==null&&Number.isInteger(count)&&available!==null);
  require(count===(holdings.get(a.broker)?.size??0)&&Math.abs(available-(balances.get(a.broker)??0))<=0.005,
   "REAL_ENTRY_PORTFOLIO_READ_CHANGED");
 }
 const union=new Set([...holdings.keys(),...balances.keys()]);
 require(countsEqual(union,accountKeys),"REAL_ENTRY_PORTFOLIO_READ_CHANGED");
 require(Math.abs([...balances.values()].reduce((a,b)=>a+b,0)-cash)<=0.005,"REAL_ENTRY_PORTFOLIO_READ_CHANGED");
 if(!union.size)return "MISSING";
 // Existing paired canonical records are presence evidence, not a second document verification.
 // Never classify a partial account, legacy key or noncanonical record as a new empty portfolio.
 if([...union].every(k=>key(k)&&holdings.has(k)&&balances.has(k))&&accounts.every(a=>a.type==="BROKER"))
  return "EXISTING";
 return "REVIEW_REQUIRED";
}
export async function resolveRealEntrySetup({capture,loadDNA,readPortfolio,readAccounts,isCurrent=()=>true}){
 const check=()=>require(isCurrent(),"REAL_ENTRY_CANCELLED");
 check();const session=await capture();check();
 const ctx=await loadDNA(session);check();await capture(session);check();
 require(ctx?.authority==="SERVER_REAL_DNA"&&ctx.ownerId===session.ownerId&&ctx.productScope==="REAL"&&
  ["MISSING","READY"].includes(ctx.realDNAStatus),"REAL_ENTRY_DNA_UNVERIFIED");
 if(ctx.realDNAStatus==="MISSING"){
  require(ctx.investorDNA===null,"REAL_ENTRY_DNA_UNVERIFIED");return {status:"DNA_REQUIRED"};
 }
 const dna=ctx.investorDNA;
 require(dna?.userId===session.ownerId&&dna.productScope==="REAL"&&dna.source==="SERVER_REAL_DNA","REAL_ENTRY_DNA_UNVERIFIED");
 if(!Object.hasOwn(dna,"startingCapital"))return {status:"DNA_REVIEW_REQUIRED"};
 require(typeof dna.startingCapital==="number"&&number(dna.startingCapital)!==null,"REAL_ENTRY_DNA_UNVERIFIED");
 const portfolio=await readPortfolio();check();await capture(session);check();
 const accounts=await readAccounts();check();await capture(session);check();
 const status=classifyRealPortfolioPresence(portfolio,accounts,session.ownerId);
 return {status:status==="EXISTING"?"READY":status==="MISSING"?"PORTFOLIO_REQUIRED":"PORTFOLIO_REVIEW_REQUIRED"};
}
