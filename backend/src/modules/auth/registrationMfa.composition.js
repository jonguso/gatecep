import {
  authenticateRegistrationUser
} from "./auth.service.js";

import {
  createRegistrationMfaIntegration
} from "./registrationMfa.integration.js";

/**
 * GateCEP registration MFA composition.
 *
 * Uses the canonical password authentication service.
 * Does not mount routes, connect to a database, or
 * issue ordinary Practice/REAL access tokens.
 */
export function createGatecepRegistrationMfa(
  dependencies = {}
) {
  return createRegistrationMfaIntegration({
    ...dependencies,
    authenticateRegistrationUser
  });
}
