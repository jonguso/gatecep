import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const PURPOSE = 'REGISTRATION_VERIFICATION';
const VERSION = 1;
const TTL_SECONDS = 15 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function secretKey(secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('REGISTRATION_CREDENTIAL_SECRET_INVALID');
  }
  return secret;
}
function encode(value) { return Buffer.from(JSON.stringify(value)).toString('base64url'); }
function sign(secret, body) { return createHmac('sha256', secret).update(body).digest('base64url'); }
function time(clock) {
  const now = clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('REGISTRATION_CREDENTIAL_CLOCK_INVALID');
  return Math.floor(now.getTime() / 1000);
}
export function createRegistrationVerificationCredential({ secret, clock = () => new Date() } = {}) {
  const key = secretKey(secret);
  if (typeof clock !== 'function') throw new Error('REGISTRATION_CREDENTIAL_CLOCK_INVALID');
  return Object.freeze({
    issue({ userId }) {
      if (typeof userId !== 'string' || !UUID.test(userId)) throw new Error('REGISTRATION_CREDENTIAL_USER_INVALID');
      const iat = time(clock);
      const payload = { v: VERSION, purpose: PURPOSE, sub: userId, iat, exp: iat + TTL_SECONDS, nonce: randomBytes(16).toString('hex') };
      const body = encode(payload);
      return `${body}.${sign(key, body)}`;
    },
    verify(token) {
      if (typeof token !== 'string' || token.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
      const [body, mac] = token.split('.');
      const expected = sign(key, body);
      const a = Buffer.from(mac, 'utf8');
      const b = Buffer.from(expected, 'utf8');
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
      let payload;
      try {
        const raw = Buffer.from(body, 'base64url');
        if (raw.toString('base64url') !== body) return null;
        payload = JSON.parse(raw.toString('utf8'));
      } catch { return null; }
      const now = time(clock);
      if (!payload || payload.v !== VERSION || payload.purpose !== PURPOSE ||
          typeof payload.sub !== 'string' || !UUID.test(payload.sub) ||
          !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) ||
          payload.exp !== payload.iat + TTL_SECONDS || payload.iat > now || now >= payload.exp ||
          typeof payload.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(payload.nonce)) return null;
      return Object.freeze({ userId: payload.sub, purpose: PURPOSE });
    }
  });
}
