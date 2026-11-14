/* R15S-P4G: UNAPPLIED read-only practice status reconciliation.
 * Authoritative: owner-bound portfolio marker; projection is nonauthoritative.
 * Never consult legacy action/event stores or mutate portfolio.
 */
const KEY = 'practiceCorporateActionProjections';
const fail = code => { const e = new Error(code); e.code = code; throw e; };
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
export async function readPracticeCorporateActionStatus({owner,actionId,withPortfolioTransaction,withOwnerStorage}) {
  if (typeof owner !== 'string' || !/^[a-z0-9_-]+$/.test(owner) || ['guest','demo'].includes(owner)) fail('P4G_OWNER_REQUIRED');
  if (typeof actionId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(actionId)) fail('P4G_ACTION_ID_INVALID');
  if (typeof withPortfolioTransaction !== 'function' || typeof withOwnerStorage !== 'function') fail('P4G_BOUNDARY_REQUIRED');
  const reference = `CAEXEC-${actionId}`;
  const marker = await withPortfolioTransaction(owner, async tx => {
    if (tx.owner !== owner) fail('P4G_OWNER_MISMATCH');
    const operations = tx.portfolio?.practiceOperations;
    if (!operations || !own(operations,reference)) return null;
    const found = operations[reference];
    if (found?.reference !== reference || found?.actionId !== actionId || found?.ownerId !== owner) fail('P4G_MARKER_CORRUPT');
    return JSON.parse(JSON.stringify(found));
  });
  if (!marker) return Object.freeze({status:'NOT_COMMITTED',reference,projectionStatus:'NOT_APPLICABLE'});
  // Do not nest admitted transactions: portfolio transaction is finished.
  const projection = await withOwnerStorage(owner, async storage => {
    const raw = await storage.getItem(KEY);
    if (raw === null) return null;
    let records;
    try { records = JSON.parse(raw); } catch { fail('P4G_PROJECTION_CORRUPT'); }
    if (!records || Array.isArray(records) || typeof records !== 'object') fail('P4G_PROJECTION_CORRUPT');
    return own(records,reference) ? records[reference] : null;
  });
  if (!projection) return Object.freeze({status:'EXECUTED',reference,projectionStatus:'PENDING',marker});
  if (projection.reference !== reference || projection.ownerId !== owner || projection.actionId !== actionId || projection.symbol !== marker.symbol || projection.quantityBefore !== marker.quantityBefore || projection.quantityAfter !== marker.quantityAfter || projection.executedAt !== marker.executedAt || projection.execution?.status !== 'EXECUTED' || projection.execution?.isPractice !== true || projection.event?.isPractice !== true) fail('P4G_PROJECTION_CONFLICT');
  return Object.freeze({status:'EXECUTED',reference,projectionStatus:'PROJECTED',marker});
}
