/* Unapplied P4D proof-of-contract. No production storage or imports. */
const KEY = 'practiceCorporateActionProjections';
const fail = code => { const e = new Error(code); e.code = code; throw e; };
const own = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);
export async function recoverCorporateActionProjection({owner,marker,withOwnerStorage}) {
  if (typeof owner !== 'string' || !/^[a-z0-9_-]+$/.test(owner) || ['guest','demo'].includes(owner)) fail('P4D_OWNER_REQUIRED');
  if (typeof withOwnerStorage !== 'function') fail('P4D_BOUNDARY_REQUIRED');
  if (!marker || typeof marker.reference !== 'string' || !/^CAEXEC-[A-Za-z0-9_-]+$/.test(marker.reference) || marker.reference !== `CAEXEC-${marker.actionId}` || marker.ownerId !== owner || !Number.isFinite(marker.quantityBefore) || !Number.isFinite(marker.quantityAfter)) fail('P4D_MARKER_INVALID');
  return withOwnerStorage(owner, async storage => {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') fail('P4D_STORAGE_REQUIRED');
    const raw = await storage.getItem(KEY);
    let projections;
    try { projections = raw === null ? {} : JSON.parse(raw); } catch { fail('P4D_PROJECTIONS_CORRUPT'); }
    if (!projections || Array.isArray(projections) || typeof projections !== 'object') fail('P4D_PROJECTIONS_CORRUPT');
    const ref = marker.reference;
    const expected = {reference:ref,ownerId:owner,actionId:marker.actionId,actionType:marker.actionType,symbol:marker.symbol,quantityBefore:marker.quantityBefore,quantityAfter:marker.quantityAfter,executedAt:marker.executedAt,event:{reference:ref,type:'CORPORATE_ACTION',isPractice:true},execution:{actionId:marker.actionId,status:'EXECUTED',isPractice:true}};
    if (own(projections,ref)) {
      if (JSON.stringify(projections[ref]) !== JSON.stringify(expected)) fail('P4D_PROJECTION_CONFLICT');
      return {status:'ALREADY_PROJECTED',reference:ref};
    }
    await storage.setItem(KEY,JSON.stringify({...projections,[ref]:expected}));
    return {status:'PROJECTED',reference:ref};
  });
}
export const PRACTICE_CA_PROJECTION_KEY = KEY;
