// R5F isolated candidate: no imports of live pool, no route or session authority.
// Requires R3 delivery_state schema and approved contact normalization.
import { verifyOtpCode } from './otpChallenge.core.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX = /^[0-9a-f]{64}$/;
const PURPOSES = new Set(['REGISTRATION', 'REAL_STEP_UP']);
const CHANNELS = new Set(['EMAIL', 'SMS']);
export function createOtpPostgresVerification({ pool, secret, fingerprintContact, clock = () => new Date() } = {}) {
  if (!pool || typeof pool.connect !== 'function' || typeof fingerprintContact !== 'function' ||
      typeof secret !== 'string' || Buffer.byteLength(secret) < 32 || typeof clock !== 'function')
    throw new Error('OTP_VERIFICATION_DEPENDENCIES_REQUIRED');
  async function verify({ userId, challengeId, purpose, channel, code } = {}) {
    if (!UUID.test(userId || '') || !UUID.test(challengeId || '') ||
        !PURPOSES.has(purpose) || !CHANNELS.has(channel)) throw new Error('OTP_VERIFICATION_SCOPE_INVALID');
    const client = await pool.connect();
    let begun = false;
    try {
      await client.query('BEGIN'); begun = true;
      // Global lock order: owner first, challenge second. No external calls in transaction.
      const ownerResult = await client.query(
        `SELECT id, role, status, email, phone_number FROM public.auth_users WHERE id=$1 FOR UPDATE`, [userId]);
      const owner = ownerResult.rows[0];
      if (!owner || owner.role !== 'USER' || owner.status !== 'ACTIVE') {
        await client.query('COMMIT'); begun = false;
        return { ok: false, reason: 'INVALID' };
      }
      const challengeResult = await client.query(
        `SELECT id, user_id AS "userId", purpose, channel, code_hash AS "codeHash",
                destination_fingerprint AS "destinationFingerprint", expires_at AS "expiresAt",
                consumed_at AS "consumedAt", attempts, max_attempts AS "maxAttempts",
                delivery_state AS "deliveryState"
           FROM public.auth_otp_challenges WHERE id=$1 AND user_id=$2 FOR UPDATE`, [challengeId,userId]);
      const challenge = challengeResult.rows[0];
      const destination = channel === 'EMAIL' ? owner.email : owner.phone_number;
      const currentFingerprint = typeof destination === 'string' && destination.trim()
        ? fingerprintContact(channel, destination) : null;
      if (currentFingerprint !== null && !HEX.test(currentFingerprint)) throw new Error('OTP_FINGERPRINT_INVALID');
      if (!challenge || challenge.userId !== userId || challenge.purpose !== purpose ||
          challenge.channel !== channel || challenge.deliveryState !== 'ACTIVE' ||
          !currentFingerprint || challenge.destinationFingerprint !== currentFingerprint) {
        await client.query('COMMIT'); begun = false;
        return { ok: false, reason: 'INVALID' };
      }
      const now = clock();
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('OTP_CLOCK_INVALID');
      const result = verifyOtpCode({ challenge, code, secret, now });
      if (!result.ok) {
        if (result.reason === 'MISMATCH') await client.query(
          `UPDATE public.auth_otp_challenges SET attempts=attempts+1
             WHERE id=$1 AND user_id=$2 AND delivery_state='ACTIVE'
               AND consumed_at IS NULL AND attempts<max_attempts`, [challengeId,userId]);
        await client.query('COMMIT'); begun = false;
        return result;
      }
      const consumed = await client.query(
        `UPDATE public.auth_otp_challenges SET consumed_at=$3
           WHERE id=$1 AND user_id=$2 AND delivery_state='ACTIVE'
             AND consumed_at IS NULL AND expires_at>$3 AND attempts<max_attempts
           RETURNING id`, [challengeId,userId,now.toISOString()]);
      if (consumed.rowCount !== 1) throw new Error('OTP_CONSUMPTION_CONFLICT');
      if (purpose === 'REGISTRATION') {
        const column = channel === 'EMAIL' ? 'email_verified_at' : 'phone_verified_at';
        // Owner remains locked: contact cannot change between fingerprint comparison and update.
        const updated = await client.query(
          `UPDATE public.auth_users SET ${column}=COALESCE(${column},$2), updated_at=NOW()
             WHERE id=$1 AND role='USER' AND status='ACTIVE' RETURNING id`, [userId,now.toISOString()]);
        if (updated.rowCount !== 1) throw new Error('OTP_CONTACT_UPDATE_FAILED');
      }
      await client.query('COMMIT'); begun = false;
      return { ok: true, reason: 'VERIFIED' }; // Never returns tokens or session grants.
    } catch (error) {
      if (begun) { try { await client.query('ROLLBACK'); } catch { /* preserve original */ } }
      throw error;
    } finally { client.release(); }
  }
  return { verify };
}
