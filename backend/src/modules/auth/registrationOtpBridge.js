// MFA-R4: registration OTP bridge. Dependency-injected, no live route or DB connection.
// Issuer must use the existing transactional reservation/delivery/activation path.
export function createRegistrationOtpBridge({ gateway, issueChallenge, verifyChallenge, loadUser, credential }) {
  if (!gateway || typeof gateway.authorize !== 'function' ||
      typeof issueChallenge !== 'function' || typeof verifyChallenge !== 'function' ||
      typeof loadUser !== 'function' || !credential || typeof credential.issue !== 'function') {
    throw new Error('REGISTRATION_OTP_BRIDGE_DEPENDENCIES_REQUIRED');
  }
  const invalid = () => ({ ok: false, reason: 'INVALID' });

  async function verifiedState(userId) {
    const user = await loadUser(userId);
    if (!user || user.id !== userId ||
        user.role !== 'USER' || user.status !== 'ACTIVE') {
      return invalid();
    }
    const emailVerified = Boolean(user.emailVerifiedAt);
    const phoneVerified = Boolean(user.phoneVerifiedAt);
    return {
      ok: true,
      alreadyVerified: true,
      emailVerified,
      phoneVerified,
      complete: emailVerified && phoneVerified
    };
  }
  async function request({ token, channel } = {}) {
    const scope = await gateway.authorize({ token, channel });
    if (!scope?.ok) return invalid();
    if (scope.alreadyVerified) return verifiedState(scope.userId);
    // Never return the OTP or its destination to the client.
    const result = await issueChallenge({ userId: scope.userId, purpose: 'REGISTRATION',
      channel: scope.channel, destination: scope.destination });
    if (!result?.ok || typeof result.challengeId !== 'string') return invalid();
    return { ok: true, challengeId: result.challengeId };
  }
  async function confirm({ token, channel, challengeId, code } = {}) {
    const scope = await gateway.authorize({ token, channel });
    if (!scope?.ok) return invalid();
    if (scope.alreadyVerified) return verifiedState(scope.userId);
    if (typeof challengeId !== 'string' || !challengeId ||
        typeof code !== 'string' || !/^\d{6}$/.test(code)) return invalid();
    const result = await verifyChallenge({ userId: scope.userId, purpose: 'REGISTRATION',
      channel: scope.channel, destination: scope.destination, challengeId, code });
    if (!result?.ok) return invalid();
    // Re-read authoritative state after verification. Never infer completion from the OTP result.
    const user = await loadUser(scope.userId);
    if (!user || user.id !== scope.userId || user.role !== 'USER' || user.status !== 'ACTIVE') return invalid();
    const emailVerified = Boolean(user.emailVerifiedAt);
    const phoneVerified = Boolean(user.phoneVerifiedAt);
    return { ok: true, emailVerified, phoneVerified, complete: emailVerified && phoneVerified };
  }
  return Object.freeze({ request, confirm });
}
