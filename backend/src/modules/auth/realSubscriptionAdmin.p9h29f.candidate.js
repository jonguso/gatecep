/*
 * GateCEP R14A-P24A
 *
 * Isolated REAL subscription administration service.
 *
 * NOT mounted.
 * NO database connection.
 * NO migration.
 * NO REAL activation.
 *
 * Persistence is supplied by an explicitly injected
 * transaction adapter in a later approved checkpoint.
 */

const SCOPE = "REAL_INVESTOR";

const ACTIONS = Object.freeze({
  ACTIVATE: "ACTIVE",
  SUSPEND: "SUSPENDED",
  REVOKE: "CANCELLED",
  UPDATE_EXPIRY: "ACTIVE"
});

export class RealSubscriptionAdminError extends Error {
  constructor(code) {
    super(code);
    this.name = "RealSubscriptionAdminError";
    this.code = code;
  }
}

function deny(code) {
  throw new RealSubscriptionAdminError(code);
}

function validId(value) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value === value.trim()
  );
}

function validDate(value) {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

function requireAdapter(adapter) {
  if (typeof adapter?.transaction !== "function") {
    deny("REAL_ADMIN_TRANSACTION_ADAPTER_REQUIRED");
  }
}

import {
  createOperationIdentity
} from "./realSubscriptionOperationIdentity.p9h29f.candidate.js";

import {
  validateAdminExpiryUpdate
} from "./realSubscriptionExpiryPolicy.p9h29f.candidate.js";

export function createRealSubscriptionAdmin({
  adapter,
  clock = () => new Date()
} = {}) {
  requireAdapter(adapter);

  if (typeof clock !== "function") {
    deny("REAL_ADMIN_CLOCK_REQUIRED");
  }

  async function change({
    actor,
    targetUserId,
    action,
    reason,
    expiresAt
  } = {}) {
    /*
     * Actor must be supplied by a trusted authenticated
     * server integration, never from req.body.
     */

    if (
      !actor ||
      !validId(actor.id) ||
      actor.role !== "ADMIN" ||
      actor.status !== "ACTIVE"
    ) {
      deny("REAL_ADMIN_REQUIRED");
    }

    if (
      !validId(targetUserId) ||
      targetUserId === actor.id
    ) {
      deny("REAL_ADMIN_TARGET_INVALID");
    }

    if (!Object.hasOwn(ACTIONS, action)) {
      deny("REAL_ADMIN_ACTION_INVALID");
    }

    if (
      typeof reason !== "string" ||
      reason.trim().length < 8 ||
      reason.trim().length > 500
    ) {
      deny("REAL_ADMIN_REASON_REQUIRED");
    }

    const now = clock();

    if (!validDate(now)) {
      deny("REAL_ADMIN_CLOCK_INVALID");
    }

    const operation = createOperationIdentity({
      actorUserId: actor.id,
      targetUserId,
      action,
      reason,
      expiresAt: ["ACTIVATE", "UPDATE_EXPIRY"].includes(action) ? expiresAt : null
    });

    return adapter.transaction(async tx => {
      const required = [
        "lockTargetUser",
        "lockEntitlement",
        "saveEntitlement",
        "revokeRealGrants",
        "insertAudit",
        "authorizeAdmin"
      ];

      for (const method of required) {
        if (typeof tx?.[method] !== "function") {
          deny("REAL_ADMIN_PERSISTENCE_CONTRACT_INVALID");
        }
      }

      await tx.authorizeAdmin(actor.id);

      const target = await tx.lockTargetUser(targetUserId);

      if (
        !target ||
        target.id !== targetUserId ||
        target.role !== "USER" ||
        target.status !== "ACTIVE"
      ) {
        deny("REAL_ADMIN_TARGET_INELIGIBLE");
      }

      const existing = await tx.lockEntitlement(
        targetUserId,
        SCOPE
      );

      if (
        existing &&
        (
          existing.userId !== targetUserId ||
          existing.productScope !== SCOPE ||
          !Number.isSafeInteger(existing.version) ||
          existing.version < 1 ||
          !Object.values(ACTIONS).includes(existing.status)
        )
      ) {
        deny("REAL_ADMIN_ENTITLEMENT_INVALID");
      }

      const status = ACTIONS[action];

      let activationExpiry = null;

      if (action === "ACTIVATE" || action === "UPDATE_EXPIRY") {
        if (
          typeof expiresAt !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(expiresAt)
        ) {
          deny("REAL_ADMIN_EXPIRY_REQUIRED");
        }

        activationExpiry = new Date(expiresAt);

        if (
          !Number.isFinite(activationExpiry.getTime()) ||
          activationExpiry.toISOString() !== expiresAt ||
          activationExpiry.getTime() <= now.getTime()
        ) {
          deny("REAL_ADMIN_EXPIRY_REQUIRED");
        }
        // Match the existing database adapter limit for first activation.
        if (action === "ACTIVATE" &&
            activationExpiry.getTime() - now.getTime() > 30 * 24 * 60 * 60 * 1000) {
          deny("REAL_ADMIN_EXPIRY_WINDOW_EXCEEDED");
        }
      }

      if (
        existing?.status === "CANCELLED" &&
        action !== "ACTIVATE"
      ) {
        deny("REAL_ADMIN_CANCELLED_TRANSITION_INVALID");
      }

      if (
        action !== "UPDATE_EXPIRY" &&
        existing?.status === status
      ) {
        deny("REAL_ADMIN_NOOP_TRANSITION");
      }

      const supportedTransition = (

        (!existing && action === "ACTIVATE") ||

        (existing?.status === "ACTIVE" &&
          action === "UPDATE_EXPIRY") ||

        (existing?.status === "ACTIVE" &&

          ["SUSPEND", "REVOKE"].includes(action))

      );

      if (!supportedTransition) {

        deny("REAL_ADMIN_TRANSITION_UNSUPPORTED");

      }

      const expiryUpdate =
        action === "UPDATE_EXPIRY"
          ? validateAdminExpiryUpdate({
              actor,
              entitlement: existing,
              expiresAt,
              now: now.toISOString()
            })
          : null;

      const version = existing

        ? existing.version + 1
        : 1;

      if (!Number.isSafeInteger(version)) {
        deny("REAL_ADMIN_VERSION_OVERFLOW");
      }

      const entitlement = Object.freeze({
        userId: targetUserId,
        productScope: SCOPE,
        status,
        version,
        startsAt:
          expiryUpdate
            ? expiryUpdate.startsAt
            : status === "ACTIVE"
              ? now.toISOString()
              : existing?.startsAt ?? null,
        expiresAt:
          expiryUpdate
            ? expiryUpdate.expiresAt
            : status === "ACTIVE"
              ? activationExpiry.toISOString()
              : existing?.expiresAt ?? null,
        revokedAt:
          status === "CANCELLED"
            ? now.toISOString()
            : null,
        updatedAt: now.toISOString()
      });

      /*
       * All operations MUST share the same database
       * transaction and commit/rollback boundary.
       *
       * Revocation of existing grants is required
       * for every entitlement version change.
       */

      await tx.saveEntitlement(entitlement);

      await tx.revokeRealGrants({
        userId: targetUserId,
        productScope: SCOPE,
        at: now.toISOString()
      });

      await tx.insertAudit({
        actorUserId: actor.id,
        targetUserId,
        productScope: SCOPE,
        action,
        previousStatus: existing?.status ?? null,
        previousExpiresAt: existing?.expiresAt ?? null,
        nextExpiresAt: entitlement.expiresAt,
        nextStatus: status,
        previousVersion: existing?.version ?? null,
        nextVersion: version,
        reason: reason.trim(),
        operationId: operation.operationId,
        requestFingerprint: operation.requestFingerprint,
        createdAt: now.toISOString()
      });

      return Object.freeze({
        userId: targetUserId,
        productScope: SCOPE,
        status,
        version
      });
    }, {
      now: now.toISOString(),
      operationIdentity: operation
    });
  }

  return Object.freeze({
    activate(input) {
      return change({ ...input, action: "ACTIVATE" });
    },

    suspend(input) {
      return change({ ...input, action: "SUSPEND" });
    },

    revoke(input) {
      return change({ ...input, action: "REVOKE" });
    },

    updateExpiry(input) {
      return change({ ...input, action: "UPDATE_EXPIRY" });
    }
  });
}
