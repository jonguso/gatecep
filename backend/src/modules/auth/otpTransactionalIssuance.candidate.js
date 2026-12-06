// MFA-02B3B6-R4 candidate ONLY. No production imports or database connections.
// The injected transaction MUST lock the auth_users owner row before callbacks.
// No provider network calls may run while holding a database transaction.
import { evaluateIssuance } from './otpIssuance.policy.js';

export function createTransactionalOtpIssuance({ store, deliver, clock = () => new Date() }) {
  if (!store || typeof store.withOwnerLock !== 'function' ||
      typeof deliver !== 'function' || typeof clock !== 'function') {
    throw new Error('OTP_ISSUANCE_DEPENDENCIES_REQUIRED');
  }
  async function issue({ userId, purpose, channel, destinationFingerprint, pending }) {
    if (typeof userId !== 'string' || !userId.trim() ||
        !['REGISTRATION', 'REAL_STEP_UP'].includes(purpose) ||
        !['EMAIL', 'SMS'].includes(channel) ||
        !/^[a-f0-9]{64}$/.test(destinationFingerprint || '') ||
        !pending || typeof pending.id !== 'string' || !pending.id.trim()) {
      throw new Error('OTP_ISSUANCE_SCOPE_INVALID');
    }
    const scope = { userId, purpose, channel };
    const reserved = await store.withOwnerLock(userId, async tx => {
      const owner = await tx.getOwner();
      if (!owner || owner.role !== 'USER' || owner.status !== 'ACTIVE' ||
          owner.fingerprints?.[channel] !== destinationFingerprint) {
        return { ok: false, reason: 'INVALID_OWNER_OR_CONTACT' };
      }
      const now = clock();
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
        throw new Error('OTP_CLOCK_INVALID');
      }
      const issuedAt = await tx.listIssuedAt(scope, now);
      const decision = evaluateIssuance({ now, issuedAt });
      if (!decision.allowed) return { ok: false, reason: decision.reason, retryAfterMs: decision.retryAfterMs };
      await tx.reservePending({ ...scope, ...pending, destinationFingerprint, createdAt: now.toISOString() });
      return { ok: true };
    });
    if (!reserved.ok) return reserved;
    let accepted = false;
    try {
      accepted = (await deliver(pending)) === true;
    } catch { /* Provider error: fail closed. */ }
    return store.withOwnerLock(userId, async tx => {
      const challenge = await tx.getPending(pending.id);
      if (!challenge || challenge.userId !== userId ||
          challenge.purpose !== purpose || challenge.channel !== channel ||
          challenge.destinationFingerprint !== destinationFingerprint ||
          challenge.deliveryState !== 'PENDING') {
        return { ok: false, reason: 'RESERVATION_CHANGED' };
      }
      const owner = await tx.getOwner();
      if (!accepted || !owner || owner.role !== 'USER' || owner.status !== 'ACTIVE' ||
          owner.fingerprints?.[channel] !== destinationFingerprint ||
          !(await tx.isLatestPending(scope, pending.id))) {
        await tx.markFailed(pending.id);
        return { ok: false, reason: 'DELIVERY_OR_CONTACT_CHANGED' };
      }
      // Must execute supersede + activate in the SAME database transaction.
      await tx.supersedeActive(scope);
      await tx.activate(pending.id, clock().toISOString());
      return { ok: true, challengeId: pending.id };
    });
  }
  return { issue };
}
