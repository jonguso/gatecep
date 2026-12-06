/*
 * GATECEP-AUTH-UAT-01J3-P4P-R6N
 *
 * Existing REAL subscription administration composition.
 *
 * Disabled by default.
 * No automatic entitlement activation.
 * No database migration.
 */

import {
  createRealSubscriptionAdminStatusRouter
} from "./realSubscriptionAdminStatus.p9h29f.candidate.js";
import { pool } from "../../database/db.js";

import {
  authRequired
} from "../../middleware/authRequired.js";

import {
  requireAdmin
} from "../../middleware/requireRole.js";

import {
  appendAdminAuditEvent
} from "../admin-audit/adminAudit.repository.js";

import {
  createRealSubscriptionAdmin
} from "./realSubscriptionAdmin.p9h29f.candidate.js";

import {
  createRealSubscriptionPostgresCandidate
} from "./realSubscriptionAdmin.postgres.p9h29f.candidate.js";

import {
  createRealSubscriptionAdminHttpRouter
} from "./realSubscriptionAdmin.http.p9h29f.candidate.js";

export function createRealSubscriptionAdminIntegration() {
  const adapter = createRealSubscriptionPostgresCandidate({
    pool,
    appendAudit: appendAdminAuditEvent,
    clock: () => Date.now()
  });

  const service = createRealSubscriptionAdmin({
    adapter,
    clock: () => new Date()
  });

  const router = createRealSubscriptionAdminHttpRouter({
    service,
    authRequired,
    requireAdmin
  });

  router.use(
    "/status",
    createRealSubscriptionAdminStatusRouter({
      pool,
      authRequired,
      requireAdmin
    })
  );

  return router;
}
