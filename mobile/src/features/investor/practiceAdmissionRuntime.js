/*
 * GateCEP practice admission runtime.
 *
 * Single module-scoped admission boundary instance.
 *
 * Starts with no authenticated owner.
 *
 * In-process only. Does not provide persistence,
 * authentication, cross-tab synchronization,
 * or cross-runtime transactional guarantees.
 *
 * No business writer is automatically protected.
 */

import {
  createPracticeSharedAdmissionBoundary
} from "./practiceSharedAdmissionBoundary.js";

import {
  createPracticeAuthTransitionCoordinator
} from "./practiceAuthTransitionCoordinator.js";

const runtime =
  createPracticeSharedAdmissionBoundary(null);

let pendingAuthIntents = 0;

export function beginPracticeAuthIntent() {
  pendingAuthIntents += 1;

  let released = false;

  return function releasePracticeAuthIntent() {
    if (released) {
      throw new Error("AUTH_INTENT_ALREADY_RELEASED");
    }

    released = true;
    pendingAuthIntents -= 1;
  };
}

export function getPracticeAdmissionRuntime() {
  return Object.freeze({
    admit: admitPracticeMutation,
    status: getPracticeAdmissionRuntimeStatus
  });
}

export function admitPracticeMutation(owner, work) {
  if (pendingAuthIntents > 0) {
    return Promise.reject(
      new Error("AUTH_TRANSITION_PENDING")
    );
  }

  return runtime.admit(owner, work);
}

function transitionPracticeSession(
  nextOwner,
  applyAuthChange
) {
  return runtime.transition(
    nextOwner,
    applyAuthChange
  );
}


function transitionVerifiedPracticeSession(
  applyAuthChange,
  verifySession
) {
  return runtime.transitionVerified(
    applyAuthChange,
    verifySession
  );
}

function recoverPracticeSession(
  verifySession
) {
  return runtime.recover(verifySession);
}

export function getPracticeAdmissionRuntimeStatus() {
  return Object.freeze({
    state: runtime.getState(),
    activeOwner: runtime.getActiveOwner(),
    pendingCount: runtime.getPendingCount(),
    transitioning: runtime.isTransitioning(),
    pendingAuthIntents
  });
}

const authCoordinator =
  createPracticeAuthTransitionCoordinator({
    transitionPracticeSession,
    transitionVerifiedPracticeSession,
    recoverPracticeSession,
    getPracticeAdmissionRuntimeStatus,
    admitPracticeMutation,
    beginPracticeAuthIntent
  });

/*
 * E9C3-A: Private trusted authentication bridge foundation.
 *
 * This is not yet wired into AuthContext.
 *
 * The verifier is supplied only when the bridge is created
 * by the trusted authentication integration layer.
 *
 * Never export the coordinator or accept a caller-provided
 * verified owner from login, restore, or logout requests.
 *
 * In-process only. No cross-runtime atomicity guarantee.
 */

export function createTrustedPracticeAuthBridge({
  requestLogin,
  readStoredToken,
  verifyCurrentUser,
  commitSession,
  clearSession
} = {}) {
  for (const [name, dependency] of Object.entries({
    requestLogin,
    readStoredToken,
    verifyCurrentUser,
    commitSession,
    clearSession
  })) {
    if (typeof dependency !== "function") {
      throw new Error(
        "TRUSTED_AUTH_DEPENDENCY_REQUIRED:" + name
      );
    }
  }

  function canonicalVerifiedUser(value) {
    const user = value?.user || value;

    const id = String(
      user?.id || user?.userId || ""
    ).trim();

    if (
      !id ||
      !/^[a-zA-Z0-9_-]+$/.test(id) ||
      ["guest", "demo"].includes(id.toLowerCase())
    ) {
      throw new Error("VERIFIED_USER_ID_REQUIRED");
    }

    if (
      String(user?.status || "")
        .trim()
        .toUpperCase() !== "ACTIVE"
    ) {
      throw new Error("VERIFIED_ACTIVE_USER_REQUIRED");
    }

    return {
      user,
      owner: id.toLowerCase()
    };
  }

  async function verifyToken(token) {
    if (
      typeof token !== "string" ||
      !token.trim()
    ) {
      throw new Error("VERIFIED_TOKEN_REQUIRED");
    }

    const response =
      await verifyCurrentUser(token);

    return canonicalVerifiedUser(response);
  }

  async function recoverSignedOutSession() {
    await clearSession();
    return null;
  }

  async function recoverStoredSession() {
    const token = await readStoredToken();

    if (!token) {
      return recoverSignedOutSession();
    }

    let verified;

    try {
      verified = await verifyToken(token);
    } catch (error) {
      if (error?.isAuthenticationError === true) {
        return recoverSignedOutSession();
      }

      throw error;
    }

    await commitSession({
      accessToken: token,
      user: verified.user
    });

    return verified.owner;
  }

  async function login(
    credentials,
    expectedIdentity = null
  ) {
    let verified = null;
    let result = null;
    let token = null;

    await authCoordinator.transitionVerified(
      async () => {
        result = await requestLogin(credentials);

        const data = result?.data || result;

        token = data?.accessToken || data?.token;

        verified = await verifyToken(token);

        if (expectedIdentity !== null) {
          const expectedId = String(
            expectedIdentity?.userId || ""
          ).trim().toLowerCase();

          const expectedRole = String(
            expectedIdentity?.role || ""
          ).trim().toUpperCase();

          const actualRole = String(
            verified.user?.role || ""
          ).trim().toUpperCase();

          if (
            !expectedId ||
            verified.owner !== expectedId ||
            expectedRole !== "USER" ||
            actualRole !== "USER"
          ) {
            const error = new Error(
              "REGISTERED_INVESTOR_IDENTITY_MISMATCH"
            );
            error.code =
              "REGISTERED_INVESTOR_IDENTITY_MISMATCH";
            throw error;
          }
        }

        await commitSession({
          accessToken: token,
          user: verified.user
        });
      },
      async () => ({
        verified: true,
        userId: verified.owner
      }),
      recoverSignedOutSession
    );

    const data = result?.data || result;

    return {
      ...data,
      accessToken: token,
      user: verified.user
    };
  }

  async function restore() {
    let verified = null;

    return authCoordinator.transitionVerified(
      async () => {
        const token = await readStoredToken();

        if (!token) {
          await clearSession();
          return;
        }

        verified = await verifyToken(token);

        await commitSession({
          accessToken: token,
          user: verified.user
        });
      },
      async () =>
        verified
          ? {
              verified: true,
              userId: verified.owner
            }
          : null,
      recoverStoredSession
    );
  }

  async function logout() {
    return authCoordinator.transitionVerified(
      async () => {
        await clearSession();
      },
      async () => null,
      recoverSignedOutSession
    );
  }

  async function recover() {
    return authCoordinator.recover(
      recoverStoredSession
    );
  }

  return Object.freeze({
    login,
    restore,
    logout,
    recover,
    status: authCoordinator.status
  });
}
