import { registrationVerificationState } from './registrationMfa.policy.js';

// Pure, fail-closed registration OTP authorization boundary.
// The caller MUST load the user from trusted storage by credential userId.
// No normal JWT, session, delivery or database access is granted here.
export function createRegistrationMfaGatewayPolicy({ credential, loadUser } = {}) {
  if (!credential || typeof credential.verify !== 'function' || typeof loadUser !== 'function') {
    throw new Error('REGISTRATION_GATEWAY_DEPENDENCIES_REQUIRED');
  }
  async function authorize({ token, channel } = {}) {
    if (channel !== 'EMAIL' && channel !== 'SMS') return { ok: false, reason: 'INVALID' };
    const identity = credential.verify(token);
    if (!identity || identity.purpose !== 'REGISTRATION_VERIFICATION' || !identity.userId) {
      return { ok: false, reason: 'INVALID' };
    }
    const user = await loadUser(identity.userId);
    if (!user || user.id !== identity.userId ||
        String(user.role || '').trim().toUpperCase() !== 'USER') {
      return { ok: false, reason: 'INVALID' };
    }
    const state = registrationVerificationState(user);
    if (state.reason === 'ACCOUNT_DISABLED' || state.reason === 'ROLE_UNSUPPORTED') {
      return { ok: false, reason: 'INVALID' };
    }
    const destination = channel === 'EMAIL' ? user.email : user.phoneNumber;
    const alreadyVerified = channel === 'EMAIL' ? state.emailVerified : state.phoneVerified;
    if (typeof destination !== 'string' || !destination.trim()) return { ok: false, reason: 'INVALID' };
    if (channel === 'EMAIL' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destination.trim())) {
      return { ok: false, reason: 'INVALID' };
    }
    if (channel === 'SMS' && !/^\+[1-9]\d{7,14}$/.test(destination.trim())) {
      return { ok: false, reason: 'INVALID' };
    }
    return { ok: true, userId: user.id, purpose: 'REGISTRATION', channel,
      destination: destination.trim(), alreadyVerified: Boolean(alreadyVerified) };
  }
  return Object.freeze({ authorize });
}
