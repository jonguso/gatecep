// GateCEP MFA-R5 � composable registration OTP endpoints.
// Mount only after approved schema and email/SMS transports are operational.
import { randomUUID, createHmac } from 'node:crypto';
import { authRequired } from '../../middleware/authRequired.js';
import { createRegistrationVerificationCredential } from './registrationVerificationCredential.js';
import { createRegistrationMfaGatewayPolicy } from './registrationMfa.gateway.policy.js';
import { createTransactionalOtpIssuance } from './otpTransactionalIssuance.candidate.js';
import { createOtpPostgresIssuanceStore } from './otpPostgresIssuanceStore.r5g3.candidate.js';
import { createOtpPostgresVerification } from './otpPostgresVerification.candidate.js';
import { createOtpDeliveryAdapters } from './otpDelivery.adapters.js';
import { generateOtpCode, hashOtpCode } from './otpChallenge.core.js';
import { createRegistrationOtpBridge } from './registrationOtpBridge.js';

function requireSecret(value, name) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') < 32) throw new Error(`${name}_INVALID`);
  return value;
}
function fingerprint(secret, channel, destination) {
  const normalized = channel === 'EMAIL' ? destination.trim().toLowerCase() : destination.trim();
  return createHmac('sha256', secret).update(JSON.stringify([channel, normalized])).digest('hex');
}
function getToken(req) {
  const header = req.headers?.authorization;
  if (typeof header !== 'string' || !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(header)) return null;
  return header.slice(7);
}
function errorResponse(res) { return res.status(400).json({ ok: false, code: 'REGISTRATION_OTP_INVALID' }); }

export function createRegistrationMfaIntegration({
  pool, loadUser, authenticateRegistrationUser, emailTransport, smsTransport,
  credentialSecret, otpSecret, fingerprintSecret, clock = () => new Date()
} = {}) {
  if (!pool || typeof pool.connect !== 'function' || typeof loadUser !== 'function' ||
      typeof authenticateRegistrationUser !== 'function' ||
      typeof emailTransport !== 'function' || typeof smsTransport !== 'function') {
    throw new Error('REGISTRATION_MFA_LIVE_DEPENDENCIES_REQUIRED');
  }
  requireSecret(credentialSecret, 'REGISTRATION_CREDENTIAL_SECRET');
  requireSecret(otpSecret, 'OTP_SECRET');
  requireSecret(fingerprintSecret, 'OTP_FINGERPRINT_SECRET');
  const fp = (channel, destination) => fingerprint(fingerprintSecret, channel, destination);
  const credential = createRegistrationVerificationCredential({ secret: credentialSecret, clock });
  const gateway = createRegistrationMfaGatewayPolicy({ credential, loadUser });
  // A completed transport promise is not proof of provider acceptance.
  // Require explicit positive acknowledgement from each configured provider.
  const acceptedTransport = transport => async message => {
    const acknowledgement = await transport(message);
    if (acknowledgement?.accepted !== true) {
      throw new Error('OTP_PROVIDER_NOT_ACCEPTED');
    }
    return acknowledgement;
  };
  const delivery = createOtpDeliveryAdapters({
    emailTransport: acceptedTransport(emailTransport),
    smsTransport: acceptedTransport(smsTransport)
  });
  const store = createOtpPostgresIssuanceStore({ pool, fingerprintContact: fp });
  const verifier = createOtpPostgresVerification({ pool, secret: otpSecret, fingerprintContact: fp, clock });
  const issuer = createTransactionalOtpIssuance({
    store, clock,
    deliver: async pending => {
      // Delivery destination/code are kept in this server-only closure, never in API responses.
      const result = await delivery.send({ channel: pending.channel,
        destination: pending.destination, code: pending.code, purpose: pending.purpose });
      return result?.accepted === true;
    }
  });
  const bridge = createRegistrationOtpBridge({
    gateway, loadUser, credential,
    issueChallenge: async ({ userId, purpose, channel, destination }) => {
      const id = randomUUID();
      const code = generateOtpCode();
      const destinationFingerprint = fp(channel, destination);
      const now = clock();
      const pending = {
        id, userId, purpose, channel, destination, code,
        codeHash: hashOtpCode({ secret: otpSecret, challengeId: id, userId, purpose,
          channel, destinationFingerprint, code }),
        expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(), maxAttempts: 5
      };
      // The store persists only whitelisted challenge fields. No plaintext OTP in PostgreSQL.
      return issuer.issue({ userId, purpose, channel, destinationFingerprint, pending });
    },
    verifyChallenge: ({ userId, purpose, channel, challengeId, code }) =>
      verifier.verify({ userId, purpose, channel, challengeId, code })
  });
  return Object.freeze({
    // Authenticated account ownership and current password are required.
    async session(req, res) {
      try {
        const owner = req.user;
        const session = req.authSession;

        if (
          !owner?.id ||
          !owner.username ||
          owner.role !== 'USER' ||
          owner.status !== 'ACTIVE' ||
          !session?.id ||
          session.userId !== owner.id
        ) {
          return res.status(403).json({
            ok: false,
            code: 'REGISTRATION_VERIFICATION_UNAUTHORIZED'
          });
        }

        const password = req.body?.password;

        if (
          typeof password !== 'string' ||
          !password ||
          password.length > 128 ||
          req.body?.username !== owner.username
        ) {
          return errorResponse(res);
        }

        const user = await authenticateRegistrationUser(
          owner.username,
          password
        );

        if (
          !user ||
          user.id !== owner.id ||
          user.role !== 'USER' ||
          user.status !== 'ACTIVE'
        ) {
          return errorResponse(res);
        }
        return res.json({ ok: true, verificationToken: credential.issue({ userId: user.id }),
          expiresInSeconds: 900 });
      } catch { return errorResponse(res); }
    },
    async request(req, res) {
      try {
        if (req.body?.channel !== 'EMAIL' && req.body?.smsConsent !== true) {
          return res.status(400).json({ ok: false, code: 'SMS_CONSENT_REQUIRED', error: 'SMS consent is required.' });
        }
        const result = await bridge.request({ token: getToken(req), channel: req.body?.channel });
        if (!result.ok) return errorResponse(res);
        return res.json(result);
      } catch { return errorResponse(res); }
    },
    async verify(req, res) {
      try {
        const result = await bridge.confirm({ token: getToken(req), channel: req.body?.channel,
          challengeId: req.body?.challengeId, code: req.body?.code });
        if (!result.ok) return errorResponse(res);
        return res.json(result);
      } catch { return errorResponse(res); }
    }
  });
}

// Mount on the existing auth router, after rate limits, only when dependencies are ready.
export function mountRegistrationMfaRoutes(router, integration) {
  if (!router || typeof router.post !== 'function' || !integration ||
      !['session','request','verify'].every(k => typeof integration[k] === 'function')) {
    throw new Error('REGISTRATION_MFA_ROUTE_DEPENDENCIES_REQUIRED');
  }
  router.post('/registration/session', authRequired, integration.session);
  router.post('/registration/otp/request', integration.request);
  router.post('/registration/otp/verify', integration.verify);
}
