// Deliberately read-only Practice coaching. No REAL transport or model rating.
import { canonicalSecuritySymbol } from "../trading/securityIdentityService.js";
const number = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
export function practiceMarketAnswer({ question, intent, portfolio }) {
  const rows = portfolio?.holdings;
  if (!Array.isArray(rows)) throw Error("Practice portfolio unavailable.");
  const cash = number(portfolio.availableCash);
  const evidence = ["PRACTICE only • GateCEP Demo Broker (GDB)", "Virtual funds and simulated holdings; not a REAL recommendation."];
  const base = {kind:"PRACTICE_MARKET_GUIDANCE", confidence:null, evidence};
  const money = n => n.toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
  const cashText = cash !== null && cash>=0 ? "Virtual purchasing power: KES "+money(cash)+"." : "Virtual purchasing power unavailable.";
  if (intent) {
    const matching = rows.filter(row => canonicalSecuritySymbol(row?.symbol) === intent.symbol);
    const quantities = matching.map(row=>number(row.quantity ?? row.shares));
    const owned = quantities.every(q=>q!==null && q>=0) ? quantities.reduce((a,b)=>a+b,0) : null;
    return {...base, symbol:intent.symbol, action:intent.action, budget:intent.budget, shares:intent.shares,
      answer:(owned===null?"Virtual position unavailable.":"Virtual position: "+owned+" "+intent.symbol+" shares.")+" "+cashText+
        " Review the hypothetical action in Practice to check price, fees and portfolio impact. Enter any requested whole-share quantity in the ticket. A personalized market rating is not available in this Practice review."};
  }
  if (/cash|purchasing power|available funds/i.test(question)) return {...base,answer:cashText};
  if (/risk|diversif|portfolio/i.test(question)) {
    const count = new Set(rows.filter(row=>number(row.quantity ?? row.shares)>0).map(row=>canonicalSecuritySymbol(row.symbol)).filter(Boolean)).size;
    return {...base,answer:"Your Practice portfolio contains "+count+" virtual securities. "+cashText+" Open the Practice Coach for portfolio review."};
  }
  return {...base,answer:"Use Practice Coach to explore your virtual portfolio, or ask about a specific buy, hold or sell scenario. "+cashText};
}
