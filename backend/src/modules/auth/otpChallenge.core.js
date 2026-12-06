import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

const PURPOSES = new Set(['REGISTRATION', 'REAL_STEP_UP']);
const CHANNELS = new Set(['EMAIL', 'SMS']);
const CODE_PATTERN = /^\d{6}$/;

function assertSecret(secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('OTP_PEPPER_CONFIGURATION_INVALID');
  }
}
function assertScope({ challengeId, userId, purpose, channel, destinationFingerprint }) {
  if (![challengeId, userId, destinationFingerprint].every(v => typeof v === 'string' && v.length > 0) ||
      !PURPOSES.has(purpose) || !CHANNELS.has(channel)) {
    throw new Error('OTP_SCOPE_INVALID');
  }
}
export function generateOtpCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}
export function hashOtpCode({ secret, challengeId, userId, purpose, channel, destinationFingerprint, code }) {
  assertSecret(secret);
  assertScope({ challengeId, userId, purpose, channel, destinationFingerprint });
  if (typeof code !== 'string' || !CODE_PATTERN.test(code)) throw new Error('OTP_CODE_INVALID');
  const parts = [challengeId, userId, purpose, channel, destinationFingerprint, code];
  return createHmac('sha256', secret)
    .update(JSON.stringify(parts), 'utf8')
    .digest('hex');
}
export function verifyOtpCode({ challenge, code, secret, now = new Date() }) {
  if (!challenge || typeof challenge !== 'object') return { ok: false, reason: 'INVALID' };
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('OTP_CLOCK_INVALID');
  if (challenge.consumedAt != null) return { ok: false, reason: 'CONSUMED' };
  if (!Number.isInteger(challenge.attempts) || !Number.isInteger(challenge.maxAttempts) ||
      challenge.attempts < 0 || challenge.maxAttempts < 1 || challenge.maxAttempts > 10) {
    return { ok: false, reason: 'INVALID' };
  }
  if (challenge.attempts >= challenge.maxAttempts) return { ok: false, reason: 'LOCKED' };
  const expiry = new Date(challenge.expiresAt).getTime();
  if (!Number.isFinite(expiry) || now.getTime() >= expiry) return { ok: false, reason: 'EXPIRED' };
  if (typeof code !== 'string' || !CODE_PATTERN.test(code)) return { ok: false, reason: 'MISMATCH' };
  let candidate;
  try {
    candidate = hashOtpCode({ secret, challengeId: challenge.id, userId: challenge.userId,
      purpose: challenge.purpose, channel: challenge.channel,
      destinationFingerprint: challenge.destinationFingerprint, code });
  } catch (error) {
    if (error?.message === 'OTP_PEPPER_CONFIGURATION_INVALID') throw error;
    return { ok: false, reason: 'INVALID' };
  }
  if (typeof challenge.codeHash !== 'string' || !/^[0-9a-f]{64}$/.test(challenge.codeHash)) {
    return { ok: false, reason: 'INVALID' };
  }
  const matches = timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(challenge.codeHash, 'hex'));
  return matches ? { ok: true, reason: 'VERIFIED' } : { ok: false, reason: 'MISMATCH' };
}

// The caller MUST enforce atomic persistence of attempts and consumption.
// This pure module never authorizes a session or writes to a database.
