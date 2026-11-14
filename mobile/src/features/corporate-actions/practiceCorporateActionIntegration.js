/* R15S-P4E unapplied integration coordinator.
 * Inject GateCEP's actual withPracticePortfolioTransaction and
 * withPracticeTransactionStorage at the application wiring boundary.
 * Never nest admitted transactions. Projection is practice-only.
 */
import { commitPracticeCorporateAction } from './practiceCorporateActionAtomicKernel.js';
import { recoverCorporateActionProjection } from './practiceCorporateActionProjectionRecovery.js';

const fail = code => { const e = new Error(code); e.code = code; throw e; };
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);

export async function executePracticeCorporateAction({owner,action,expectedQuantity,withPortfolioTransaction,withOwnerStorage}) {
  if (typeof withPortfolioTransaction !== 'function' || typeof withOwnerStorage !== 'function') fail('P4E_DEPENDENCIES_REQUIRED');
  // Commit is authoritative. The portfolio adapter handles serialization,
  // admission, immutable owner identity, and durable marker preservation.
  const committed = await withPortfolioTransaction(owner, tx => commitPracticeCorporateAction(tx,action,expectedQuantity));
  if (!committed?.marker || committed.marker.ownerId !== owner) fail('P4E_MARKER_OWNER_MISMATCH');
  // Projection runs AFTER the portfolio transaction is fully released.
  // Verify marker against the durable portfolio again, not a caller-supplied object.
  const marker = await withPortfolioTransaction(owner, async tx => {
    const saved = tx.portfolio?.practiceOperations;
    if (!saved || !own(saved,committed.marker.reference)) fail('P4E_DURABLE_MARKER_MISSING');
    const durable = saved[committed.marker.reference];
    if (JSON.stringify(durable) !== JSON.stringify(committed.marker)) fail('P4E_DURABLE_MARKER_MISMATCH');
    return durable;
  });
  try {
    const projection = await recoverCorporateActionProjection({owner,marker,withOwnerStorage});
    return {status:committed.status,marker,projectionStatus:projection.status};
  } catch (error) {
    // A committed adjustment must never be presented as a failed adjustment.
    return {status:committed.status,marker,projectionStatus:'PENDING',projectionError:error?.code || 'P4E_PROJECTION_FAILED'};
  }
}

export async function recoverPracticeCorporateAction({owner,actionId,withPortfolioTransaction,withOwnerStorage}) {
  if (typeof actionId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(actionId)) fail('P4E_ACTION_ID_INVALID');
  if (typeof withPortfolioTransaction !== 'function' || typeof withOwnerStorage !== 'function') fail('P4E_DEPENDENCIES_REQUIRED');
  const marker = await withPortfolioTransaction(owner, async tx => {
    const reference = `CAEXEC-${actionId}`;
    const saved = tx.portfolio?.practiceOperations;
    if (!saved || !own(saved,reference)) fail('P4E_NOT_COMMITTED');
    const marker = saved[reference];
    if (marker?.ownerId !== owner || marker?.actionId !== actionId || marker?.reference !== reference) fail('P4E_DURABLE_MARKER_INVALID');
    return marker;
  });
  return recoverCorporateActionProjection({owner,marker,withOwnerStorage});
}
