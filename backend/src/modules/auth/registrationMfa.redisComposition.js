import { createRegistrationMfaRedisStoreFactory } from "./registrationMfa.redisStore.js";
import { createRegistrationMfaRateLimits } from "./registrationMfa.rateLimits.js";
import { installRegistrationMfaRoutes } from "./registrationMfa.routeInstaller.js";

export function createRegistrationMfaRedisComposition({ redis } = {}) {
  if (!redis || typeof redis.eval !== "function" ||
      typeof redis.del !== "function") {
    throw new Error("REGISTRATION_MFA_REDIS_REQUIRED");
  }

  const storeFactory = createRegistrationMfaRedisStoreFactory(redis);
  const limiters = createRegistrationMfaRateLimits({ storeFactory });

  return Object.freeze({
    ...limiters,
    install({ router, integration } = {}) {
      return installRegistrationMfaRoutes({
        router,
        integration,
        ...limiters
      });
    }
  });
}
