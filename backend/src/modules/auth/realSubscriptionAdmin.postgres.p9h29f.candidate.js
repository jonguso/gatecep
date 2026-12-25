/*
 * R14A-P24F-R11B — ISOLATED CANDIDATE ONLY
 *
 * Not mounted. No automatic database connection.
 * Requires injected pool and audit writer.
 *
 * Supported lifecycle:
 *   absent -> ACTIVE
 *   ACTIVE -> SUSPENDED
 *   ACTIVE -> CANCELLED
 *
 * Other transitions fail closed.
 */

import {
  isSubscriptionPlan,
  isCommercialPlan,
  commercialPlanExpiry,
  MAX_TEMPORARY_SUBSCRIPTION_MS
} from "./realSubscriptionExpiryPolicy.p9h29f.candidate.js";

const SCOPE = "REAL_INVESTOR";
const SOURCE = "ADMIN_UAT";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function validId(value) {
  return typeof value === "string" && UUID.test(value);
}

function safeVersion(value) {
  if (
    typeof value !== "string" &&
    typeof value !== "number" &&
    typeof value !== "bigint"
  ) {
    deny("VERSION_INVALID");
  }

  const raw = String(value);

  if (!/^[1-9][0-9]*$/.test(raw)) {
    deny("VERSION_INVALID");
  }

  const parsed = BigInt(raw);

  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) {
    deny("VERSION_UNSAFE");
  }

  return Number(parsed);
}

function toMs(value) {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? Date.parse(value)
        : value;

  if (
    !Number.isSafeInteger(ms) ||
    ms < 0
  ) {
    deny("TIMESTAMP_INVALID");
  }

  return ms;
}

function toDate(value) {
  return new Date(toMs(value));
}

function normalizeEntitlement(row) {
  if (!row) return null;

  const record = {
    userId: row.user_id,
    productScope: row.product_scope,
    status: row.status,
    authorizationSource: row.authorization_source,
    planCode: row.plan_code ?? null,
    version: safeVersion(row.version),
    startsAt: toMs(row.starts_at),
    expiresAt: toMs(row.expires_at),
    revokedAt:
      row.revoked_at == null
        ? null
        : toMs(row.revoked_at)
  };

  if (
    !validId(record.userId) ||
    record.productScope !== SCOPE ||
    !["ACTIVE", "SUSPENDED", "CANCELLED"].includes(record.status) ||
    !["ADMIN_UAT", "VERIFIED_PAYMENT"].includes(
      record.authorizationSource
    ) ||
    (record.planCode !== null && !isSubscriptionPlan(record.planCode)) ||
    record.expiresAt <= record.startsAt
  ) {
    deny("ENTITLEMENT_INVALID");
  }

  return record;
}

export function createRealSubscriptionPostgresCandidate({
  pool,
  appendAudit,
  clock = () => Date.now()
} = {}) {
  if (
    typeof pool?.connect !== "function" ||
    typeof appendAudit !== "function" ||
    typeof clock !== "function"
  ) {
    deny("ADAPTER_DEPENDENCIES_REQUIRED");
  }

  async function transaction(work, options = {}) {
    if (typeof work !== "function") {
      deny("TRANSACTION_CALLBACK_REQUIRED");
    }

    /*
     * Validate timestamps before acquiring a database client.
     * Rejected timestamps must not consume a pool connection.
     */
    const trustedNow = toMs(clock());
    const now = options?.now === undefined
      ? trustedNow
      : toMs(options.now);

    if (Math.abs(now - trustedNow) > 5000) {
      deny("TRANSACTION_CLOCK_SKEW");
    }

    const client = await pool.connect();
    let begun = false;
    let discard = false;

    const state = {
      authorizedAdminId: null,
      target: null,
      before: null,
      entitlementLocked: false,
      after: null,
      saved: false,
      grantsRevoked: false,
      auditInserted: false
    };

    try {
      await client.query("BEGIN");
      begun = true;

      await client.query(
        "SET LOCAL lock_timeout = '2s'"
      );

      await client.query(
        "SET LOCAL statement_timeout = '5s'"
      );

      async function authorizeAdmin(actorUserId) {
        if (
          state.authorizedAdminId ||
          state.target ||
          !validId(actorUserId)
        ) {
          deny("ADMIN_AUTH_ORDER_INVALID");
        }

        const result = await client.query(
          `SELECT id, role, status
             FROM public.auth_users
            WHERE id = $1
            FOR UPDATE`,
          [actorUserId]
        );

        const actor = result.rows[0] ?? null;

        if (
          !actor ||
          actor.id !== actorUserId ||
          actor.role !== "ADMIN" ||
          actor.status !== "ACTIVE"
        ) {
          deny("PERSISTED_ADMIN_REQUIRED");
        }

        state.authorizedAdminId = actorUserId;
        return actor;
      }

      async function lockTargetUser(userId) {
        if (
          !state.authorizedAdminId ||
          !validId(userId) ||
          userId === state.authorizedAdminId
        ) {
          deny("TARGET_ID_INVALID");
        }

        const result = await client.query(
          `SELECT id, role, status
             FROM public.auth_users
            WHERE id = $1
            FOR UPDATE`,
          [userId]
        );

        const user = result.rows[0] ?? null;

        if (
          !user ||
          user.id !== userId ||
          user.role !== "USER" ||
          user.status !== "ACTIVE"
        ) {
          deny("TARGET_INELIGIBLE");
        }

        state.target = user;
        return user;
      }

      async function lockEntitlement(userId, scope) {
        if (
          !state.target ||
          state.target.id !== userId ||
          scope !== SCOPE
        ) {
          deny("ENTITLEMENT_LOCK_ORDER_INVALID");
        }

        const result = await client.query(
          `SELECT user_id, product_scope, status,
                  authorization_source, version,
                  starts_at, expires_at, revoked_at, plan_code
             FROM public.real_subscription_entitlements
            WHERE user_id = $1
              AND product_scope = $2
            FOR UPDATE`,
          [userId, scope]
        );

        state.before = normalizeEntitlement(
          result.rows[0] ?? null
        );

        state.entitlementLocked = true;

        return state.before
          ? {
              ...state.before,
              startsAt:
                new Date(state.before.startsAt).toISOString(),
              expiresAt:
                new Date(state.before.expiresAt).toISOString(),
              revokedAt:
                state.before.revokedAt == null
                  ? null
                  : new Date(state.before.revokedAt).toISOString()
            }
          : null;
      }

      async function saveEntitlement(record) {
        if (
          !state.authorizedAdminId ||
          !state.target ||
          !state.entitlementLocked ||
          state.saved ||
          !record ||
          record.userId !== state.target.id ||
          record.productScope !== SCOPE
        ) {
          deny("SAVE_CONTRACT_INVALID");
        }

        const before = state.before;
        const nextVersion = safeVersion(record.version);

        if (
          nextVersion !== (before?.version ?? 0) + 1
        ) {
          deny("VERSION_TRANSITION_INVALID");
        }

        const nextStatus = record.status;
        const expiryEdit =
          before?.status === "ACTIVE" &&
          nextStatus === "ACTIVE";

        const renewal =
          expiryEdit && before.expiresAt <= now;

        if (
          !(
            (!before && nextStatus === "ACTIVE") ||
            expiryEdit ||
            (before?.status === "ACTIVE" &&
              ["SUSPENDED", "CANCELLED"].includes(nextStatus))
          )
        ) {
          deny("TRANSITION_UNSUPPORTED");
        }

        const startsAt = toMs(record.startsAt);
        const expiresAt = toMs(record.expiresAt);

        if (
          expiresAt <= startsAt ||
          (nextStatus === "ACTIVE" && expiresAt <= now)
        ) {
          deny("ENTITLEMENT_TIME_INVALID");
        }

        const planCode = record.planCode ?? null;
        if (planCode !== null && !isSubscriptionPlan(planCode)) {
          deny("REAL_ADMIN_PLAN_INVALID");
        }

        if (nextStatus === "ACTIVE") {
          if (
            startsAt > now ||
            (!expiryEdit && now - startsAt > 5000) ||
            (renewal && startsAt !== now)
          ) deny("TEMPORARY_SUBSCRIPTION_WINDOW_INVALID");

          // Enforce the same term independently at the persistence boundary.
          const request = options?.operationIdentity?.request;
          if (!request ||
              request.actorUserId !== state.authorizedAdminId ||
              request.targetUserId !== state.target.id ||
              request.productScope !== SCOPE ||
              request.action !== (expiryEdit ? "UPDATE_EXPIRY" : "ACTIVATE")) {
            deny("REAL_ADMIN_PLAN_REQUEST_INVALID");
          }
          const requestedPlan = request.planCode === undefined ? "TRIAL" : request.planCode;
          if (planCode !== requestedPlan) deny("REAL_ADMIN_PLAN_INVALID");
          if (isCommercialPlan(planCode)) {
            if (request.expiresAt !== null) deny("REAL_ADMIN_PLAN_EXPIRY_FORBIDDEN");
            if (expiresAt !== Date.parse(commercialPlanExpiry(new Date(startsAt).toISOString(), planCode))) {
              deny("REAL_ADMIN_PLAN_WINDOW_INVALID");
            }
            if (!expiryEdit && startsAt !== now) deny("REAL_ADMIN_PLAN_WINDOW_INVALID");
            if (expiryEdit && !renewal && expiresAt < before.expiresAt) {
              deny("REAL_ADMIN_PLAN_TRANSITION_INVALID");
            }
          } else if (
            request.expiresAt !== new Date(expiresAt).toISOString() ||
            expiresAt - startsAt > MAX_TEMPORARY_SUBSCRIPTION_MS ||
            isCommercialPlan(before?.planCode)
          ) {
            deny("TEMPORARY_SUBSCRIPTION_WINDOW_INVALID");
          }
          if (expiryEdit && before.planCode === null &&
              before.expiresAt - before.startsAt > MAX_TEMPORARY_SUBSCRIPTION_MS) {
            deny("EXPIRY_EDIT_INVALID");
          }
        } else if (planCode !== before?.planCode) {
          deny("REAL_ADMIN_PLAN_TRANSITION_INVALID");
        }

        if (
          before &&
          (
            startsAt !== (renewal ? now : before.startsAt) ||
            (!expiryEdit && expiresAt !== before.expiresAt) ||
            (expiryEdit && expiresAt === before.expiresAt)
          )
        ) {
          deny("ENTITLEMENT_WINDOW_MUTATION_DENIED");
        }

        if (
          expiryEdit &&
          (
            before.authorizationSource !== SOURCE ||
            before.revokedAt != null ||
            before.startsAt > now ||
            expiresAt <= now
          )
        ) {
          deny("EXPIRY_EDIT_INVALID");
        }

        const revokedAt =
          nextStatus === "CANCELLED"
            ? toMs(record.revokedAt)
            : null;

        if (
          nextStatus === "CANCELLED" &&
          revokedAt !== now
        ) {
          deny("REVOCATION_TIME_INVALID");
        }

        const after = {
          userId: record.userId,
          productScope: SCOPE,
          status: nextStatus,
          authorizationSource: SOURCE,
          planCode,
          version: nextVersion,
          startsAt,
          expiresAt,
          revokedAt
        };

        if (!before) {
          const result = await client.query(
            `INSERT INTO public.real_subscription_entitlements
              (user_id, product_scope, status,
               authorization_source, version,
               starts_at, expires_at, revoked_at, plan_code)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             RETURNING user_id`,
            [
              after.userId,
              SCOPE,
              after.status,
              SOURCE,
              after.version,
              toDate(startsAt),
              toDate(expiresAt),
              revokedAt == null ? null : toDate(revokedAt),
              planCode
            ]
          );

          if (result.rowCount !== 1) {
            deny("ENTITLEMENT_INSERT_FAILED");
          }
        } else {
          if (before.authorizationSource !== SOURCE) {
            deny("AUTHORIZATION_SOURCE_CONFLICT");
          }

          const result = await client.query(
            `UPDATE public.real_subscription_entitlements
                SET status = $3,
                    version = $4,
                    revoked_at = $5,
                    updated_at = $6,
                    expires_at = $8,
                    starts_at = $9,
                    plan_code = $10
              WHERE user_id = $1
                AND product_scope = $2
                AND version = $7
             RETURNING user_id`,
            [
              after.userId,
              SCOPE,
              after.status,
              after.version,
              revokedAt == null ? null : toDate(revokedAt),
              toDate(now),
              before.version,
              toDate(expiresAt),
              toDate(startsAt),
              planCode
            ]
          );

          if (result.rowCount !== 1) {
            deny("ENTITLEMENT_UPDATE_CONFLICT");
          }
        }

        state.after = after;
        state.saved = true;
      }

      async function revokeRealGrants(input) {
        if (
          !state.saved ||
          state.grantsRevoked ||
          input?.userId !== state.after.userId ||
          input?.productScope !== SCOPE ||
          toMs(input.at) !== now
        ) {
          deny("GRANT_REVOCATION_CONTRACT_INVALID");
        }

        await client.query(
          `UPDATE public.auth_real_grants
              SET revoked_at =
                    GREATEST(issued_at, $3::timestamptz)
            WHERE user_id = $1
              AND product_scope = $2
              AND revoked_at IS NULL`,
          [state.after.userId, SCOPE, toDate(now)]
        );

        state.grantsRevoked = true;
      }

      async function insertAudit(event) {
        if (
          typeof event?.operationId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(event.operationId) ||
          typeof event?.requestFingerprint !== "string" ||
          !/^[0-9a-f]{64}$/.test(event.requestFingerprint) ||
          event.operationId !== options?.operationIdentity?.operationId ||
          event.requestFingerprint !== options?.operationIdentity?.requestFingerprint
        ) {
          deny("AUDIT_OPERATION_IDENTITY_INVALID");
        }

        if (
          !state.saved ||
          !state.grantsRevoked ||
          state.auditInserted ||
          !event ||
          !validId(event.actorUserId) ||
          event.actorUserId !== state.authorizedAdminId ||
          event.targetUserId !== state.after.userId ||
          event.productScope !== SCOPE ||
          event.previousStatus !==
            (state.before?.status ?? null) ||
          event.nextStatus !== state.after.status ||
          event.previousVersion !==
            (state.before?.version ?? null) ||
          event.nextVersion !== state.after.version ||
          event.previousPlanCode !== (state.before?.planCode ?? null) ||
          event.nextPlanCode !== state.after.planCode ||
          (event.action === "UPDATE_EXPIRY" &&
            (
              event.previousExpiresAt !==
                new Date(state.before.expiresAt).toISOString() ||
              event.nextExpiresAt !==
                new Date(state.after.expiresAt).toISOString()
            )) ||
          typeof event.reason !== "string" ||
          event.reason.trim().length < 8
        ) {
          deny("AUDIT_CONTRACT_INVALID");
        }

        const actorResult = await client.query(
          `SELECT id, role, status
             FROM public.auth_users
            WHERE id = $1
            FOR UPDATE`,
          [event.actorUserId]
        );

        const persistedActor =
          actorResult.rows[0] ?? null;

        if (
          !persistedActor ||
          persistedActor.id !== event.actorUserId ||
          persistedActor.role !== "ADMIN" ||
          persistedActor.status !== "ACTIVE" ||
          persistedActor.id === state.after.userId
        ) {
          deny("PERSISTED_ADMIN_REQUIRED");
        }

        const expectedAction =
          state.before?.status === "ACTIVE" &&
          state.after.status === "ACTIVE"
            ? "UPDATE_EXPIRY"
            : state.after.status === "ACTIVE"
              ? "ACTIVATE"
            : state.after.status === "SUSPENDED"
              ? "SUSPEND"
              : "REVOKE";

        if (event.action !== expectedAction) {
          deny("AUDIT_ACTION_INVALID");
        }

        const persistedAudit = await appendAudit(
          {
            actorUserId: event.actorUserId,
            action:
              "REAL_ENTITLEMENT_" +
              (event.action === "REVOKE"
                ? "CANCEL"
                : event.action),
            targetType: "REAL_SUBSCRIPTION_ENTITLEMENT",
            targetId: event.targetUserId,
            beforeState: state.before,
            afterState: state.after,
            reason: event.reason.trim(),
            metadata: {
              productScope: SCOPE,
              previousVersion:
                state.before?.version ?? null,
              nextVersion: state.after.version,
              operationId: event.operationId,
              requestFingerprint: event.requestFingerprint
            }
          },
          client
        );

        
        if (
          !persistedAudit ||
          !validId(persistedAudit.id) ||
          persistedAudit.actorUserId !== event.actorUserId ||
          persistedAudit.action !==
            "REAL_ENTITLEMENT_" +
              (event.action === "REVOKE"
                ? "CANCEL"
                : event.action) ||
          persistedAudit.targetType !==
            "REAL_SUBSCRIPTION_ENTITLEMENT" ||
          persistedAudit.targetId !== event.targetUserId
        ) {
          deny("AUDIT_PERSISTENCE_UNCONFIRMED");
        }

        state.auditInserted = true;
      }

      const tx = Object.freeze({
        authorizeAdmin,
        lockTargetUser,
        lockEntitlement,
        saveEntitlement,
        revokeRealGrants,
        insertAudit
      });

      const result = await work(tx);

      if (
        !state.authorizedAdminId ||
        !state.saved ||
        !state.grantsRevoked ||
        !state.auditInserted
      ) {
        deny("TRANSACTION_INCOMPLETE");
      }

      try {
        await client.query("COMMIT");
        begun = false;
      } catch (error) {
        discard = true;

        const uncertain = new Error(
          "REAL_ENTITLEMENT_COMMIT_OUTCOME_UNCERTAIN"
        );

        uncertain.code =
          "REAL_ENTITLEMENT_COMMIT_OUTCOME_UNCERTAIN";

        uncertain.operationId =
          options?.operationIdentity?.operationId ?? null;

        uncertain.requestFingerprint =
          options?.operationIdentity?.requestFingerprint ?? null;

        uncertain.cause = error;

        throw uncertain;
      }

      return result;
    } catch (error) {
      if (
        typeof error?.code === "string" &&
        /^08/.test(error.code)
      ) {
        discard = true;
      }

      if (begun) {
        try {
          await client.query("ROLLBACK");
        } catch {
          discard = true;
        }
      }

      throw error;
    } finally {
      client.release(discard);
    }
  }

  return Object.freeze({ transaction });
}
