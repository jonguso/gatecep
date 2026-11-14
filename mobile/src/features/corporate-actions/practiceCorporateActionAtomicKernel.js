/* R15S-P4B unapplied kernel. Caller must provide an already-admitted,
   owner-bound withPracticePortfolioTransaction capability. No storage imports. */
const fail = code => { const e = new Error(code); e.code = code; throw e; };
const money = n => Number(n.toFixed(2));
const qty = n => Number(n.toFixed(6));
const positive = n => typeof n === 'number' && Number.isFinite(n) && n > 0;
const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const symbolOf = v => String(v ?? '').trim().toUpperCase();
const supported = new Set(['BONUS_SHARE','STOCK_SPLIT','REVERSE_SPLIT']);
const treatments = new Set(['ROUND_DOWN','ROUND_UP','ROUND_NEAREST','ALLOW_FRACTIONAL']);
const own = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);
function numericHolding(h, field, fallback) {
  const value = h[field] ?? h[fallback];
  if (!valid(value)) fail('PRACTICE_CA_HOLDING_VALUE_INVALID');
  return value;
}
export async function commitPracticeCorporateAction(tx, action, expectedQuantity) {
  if (!tx || !tx.portfolio || typeof tx.savePortfolio !== 'function' || !tx.owner) fail('PRACTICE_CA_TX_REQUIRED');
  if (!action || typeof action.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(action.id)) fail('PRACTICE_CA_ID_INVALID');
  const reference = `CAEXEC-${action.id}`;
  const current = tx.portfolio;
  const markers = current.practiceOperations ?? {};
  if (own(markers, reference)) {
    const marker = markers[reference];
    if (marker?.reference !== reference || marker?.actionId !== action.id) fail('PRACTICE_CA_MARKER_INVALID');
    return {status:'ALREADY_APPLIED', marker, portfolio:current, projectionStatus:'PENDING'};
  }
  if (action.status !== 'APPROVED') fail('PRACTICE_CA_NOT_APPROVED');
  if (!supported.has(action.actionType)) fail('PRACTICE_CA_UNSUPPORTED');
  if (!positive(action.ratioNumerator) || !positive(action.ratioDenominator)) fail('PRACTICE_CA_RATIO_INVALID');
  if (!valid(expectedQuantity)) fail('PRACTICE_CA_EXPECTED_QUANTITY_REQUIRED');
  const symbol = symbolOf(action.symbol);
  if (!symbol) fail('PRACTICE_CA_SYMBOL_REQUIRED');
  const holdings = current.holdings;
  if (!Array.isArray(holdings)) fail('PRACTICE_CA_HOLDINGS_INVALID');
  const matches = holdings.map((h,i) => symbolOf(h?.symbol) === symbol ? i : -1).filter(i=>i>=0);
  if (matches.length !== 1) fail('PRACTICE_CA_HOLDING_NOT_UNIQUE');
  const index = matches[0]; const holding = holdings[index];
  const before = numericHolding(holding,'quantity','qty');
  if (Math.abs(before-expectedQuantity)>0.000001) fail('PRACTICE_CA_STALE_PREVIEW');
  const raw = action.actionType === 'BONUS_SHARE' ? before*(1+action.ratioNumerator/action.ratioDenominator) : before*(action.ratioNumerator/action.ratioDenominator);
  if (!valid(raw)) fail('PRACTICE_CA_QUANTITY_INVALID');
  const treatment = String(action.fractionalShareTreatment || 'ROUND_DOWN').toUpperCase();
  if (!treatments.has(treatment)) fail('PRACTICE_CA_TREATMENT_UNSUPPORTED');
  const after = treatment==='ROUND_UP'?Math.ceil(raw):treatment==='ROUND_NEAREST'?Math.round(raw):treatment==='ALLOW_FRACTIONAL'?qty(raw):Math.floor(raw);
  if (!valid(after)) fail('PRACTICE_CA_QUANTITY_INVALID');
  const cost = holding.costValue ?? holding.investedValue ?? before*(holding.averagePrice ?? holding.averageCost ?? 0);
  const market = holding.marketValue ?? holding.value ?? before*(holding.marketPrice ?? holding.price ?? 0);
  if (!valid(cost) || !valid(market)) fail('PRACTICE_CA_VALUATION_INVALID');
  const average = after ? money(cost/after) : 0;
  const price = after ? money(market/after) : 0;
  const timestamp = new Date().toISOString();
  const nextHolding = {...holding, quantity:after, ...(own(holding,'qty')?{qty:after}:{}), averagePrice:average,averageCost:average,marketPrice:price,price,lastPrice:price,costValue:money(cost),investedValue:money(cost),marketValue:money(market),value:money(market),profitLoss:money(market-cost),profitLossPct:cost?money((market-cost)/cost*100):0,updatedAt:timestamp,metadata:{...(holding.metadata??{}),lastCorporateActionId:action.id,lastCorporateActionType:action.actionType,lastCorporateActionReference:reference}};
  const nextHoldings = holdings.map((h,i)=>i===index?nextHolding:h);
  const holdingValue = h => h.marketValue ?? h.value ?? (h.quantity ?? h.qty ?? 0)*(h.marketPrice ?? h.price ?? 0);
  const holdingsValue = money(nextHoldings.reduce((sum,h)=>sum+holdingValue(h),0));
  if (!valid(holdingsValue) || !valid(current.availableCash)) fail('PRACTICE_CA_PORTFOLIO_INVALID');
  const revision = current.practiceRevision ?? 0;
  if (!Number.isSafeInteger(revision) || revision<0 || !Number.isSafeInteger(revision+1)) fail('PRACTICE_CA_REVISION_INVALID');
  const marker = {reference,actionId:action.id,actionType:action.actionType,symbol,quantityBefore:before,quantityAfter:after,quantityChange:qty(after-before),ratioNumerator:action.ratioNumerator,ratioDenominator:action.ratioDenominator,fractionalShareTreatment:treatment,executedAt:timestamp,ownerId:tx.owner};
  const next = {...current,holdings:nextHoldings,investedAmount:money(nextHoldings.reduce((sum,h)=>sum+(h.costValue??h.investedValue??0),0)),holdingsValue,totalValue:money(holdingsValue+current.availableCash),updatedAt:timestamp,practiceRevision:revision+1,practiceOperations:{...markers,[reference]:marker}};
  const saved = await tx.savePortfolio(next);
  return {status:'APPLIED',marker,portfolio:saved,projectionStatus:'PENDING'};
}
