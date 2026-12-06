const INCREMENT_SCRIPT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl <= 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = redis.call('PTTL', KEYS[1])
end
return {hits, ttl}
`;

const DECREMENT_SCRIPT = `
local hits = tonumber(redis.call('GET', KEYS[1]))
if not hits then return 0 end
if hits <= 1 then
  redis.call('DEL', KEYS[1])
  return 0
end
return redis.call('DECR', KEYS[1])
`;

const ALLOWED_PREFIXES = new Set([
  "gatecep:mfa:session:",
  "gatecep:mfa:request:",
  "gatecep:mfa:verify:"
]);

export function createRegistrationMfaRedisStore({
  redis,
  prefix,
  windowMs
} = {}) {
  if (!redis || typeof redis.eval !== "function" ||
      typeof redis.del !== "function") {
    throw new Error("MFA_REDIS_CLIENT_REQUIRED");
  }

  if (!ALLOWED_PREFIXES.has(prefix)) {
    throw new Error("MFA_REDIS_PREFIX_INVALID");
  }

  if (!Number.isSafeInteger(windowMs) ||
      windowMs < 1000 || windowMs > 3600000) {
    throw new Error("MFA_REDIS_WINDOW_INVALID");
  }

  function keyFor(key) {
    if (typeof key !== "string" ||
        key.length < 1 || key.length > 512) {
      throw new Error("MFA_REDIS_KEY_INVALID");
    }
    return prefix + key;
  }

  return {
    localKeys: false,

    async increment(key) {
      const result = await redis.eval(
        INCREMENT_SCRIPT,
        1,
        keyFor(key),
        String(windowMs)
      );

      if (!Array.isArray(result) || result.length !== 2) {
        throw new Error("MFA_REDIS_RESPONSE_INVALID");
      }

      const [hits, ttl] = result.map(Number);

      if (!Number.isSafeInteger(hits) || hits < 1 ||
          !Number.isSafeInteger(ttl) || ttl <= 0 ||
          ttl > windowMs) {
        throw new Error("MFA_REDIS_RESPONSE_INVALID");
      }

      return {
        totalHits: hits,
        resetTime: new Date(Date.now() + ttl)
      };
    },

    async decrement(key) {
      await redis.eval(
        DECREMENT_SCRIPT,
        1,
        keyFor(key)
      );
    },

    async resetKey(key) {
      await redis.del(keyFor(key));
    }
  };
}

export function createRegistrationMfaRedisStoreFactory(redis) {
  if (!redis || typeof redis.eval !== "function" ||
      typeof redis.del !== "function") {
    throw new Error("MFA_REDIS_CLIENT_REQUIRED");
  }

  return configuration =>
    createRegistrationMfaRedisStore({
      redis,
      ...configuration
    });
}
