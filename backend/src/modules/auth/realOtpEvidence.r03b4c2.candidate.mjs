/* REAL-ACCESS-03B4C2 isolated canonical OTP evidence adapter. Not production wired. */
import { verifyOtpCode } from './otpChallenge.core.js';
const deny = code => { throw Object.assign(new Error(code), {code}); };
export function createRealOtpEvidenceCandidate({secret, fingerprintContact}={}) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret,'utf8') < 32 || typeof fingerprintContact !== 'function') deny('OTP_DEPENDENCIES_INVALID');
  return async function verifyCanonicalOtpEvidence({otp,user,destination,otpCode,now}={}) {
    if (!otp || !user || !(now instanceof Date) || !Number.isFinite(now.getTime()) ||
        typeof destination !== 'string' || !destination.trim() ||
        !['EMAIL','SMS'].includes(otp.channel) || otp.purpose !== 'REAL_STEP_UP' ||
        otp.user_id !== user.id || typeof otpCode !== 'string') return false;
    const expectedDestination = otp.channel === 'EMAIL' ? user.email : user.phone_number;
    const verifiedAt = otp.channel === 'EMAIL' ? user.email_verified_at : user.phone_verified_at;
    if (!verifiedAt || expectedDestination !== destination) return false;
    const fingerprint = fingerprintContact(otp.channel,destination);
    if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint) ||
        fingerprint !== otp.destination_fingerprint) return false;
    return verifyOtpCode({
      challenge: {id:otp.id,userId:otp.user_id,purpose:otp.purpose,channel:otp.channel,
        destinationFingerprint:otp.destination_fingerprint,codeHash:otp.code_hash,
        consumedAt:otp.consumed_at,attempts:otp.attempts,maxAttempts:otp.max_attempts,
        expiresAt:otp.expires_at},
      code:otpCode,secret,now
    }).ok === true;
  };
}
