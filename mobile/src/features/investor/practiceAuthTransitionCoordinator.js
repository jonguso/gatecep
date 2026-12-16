/*
 * GateCEP isolated Practice authentication coordinator.
 *
 * In-process only.
 * Does not access tokens, AuthContext, or application storage.
 * Not integrated with application authentication.
 */

export function createPracticeAuthTransitionCoordinator({
  transitionPracticeSession,
  transitionVerifiedPracticeSession,
  recoverPracticeSession,
  getPracticeAdmissionRuntimeStatus,
  admitPracticeMutation,
  beginPracticeAuthIntent
} = {}) {
  if (
    typeof transitionPracticeSession !== "function" ||
    typeof transitionVerifiedPracticeSession !== "function" ||
    typeof recoverPracticeSession !== "function" ||
    typeof getPracticeAdmissionRuntimeStatus !== "function" ||
    typeof admitPracticeMutation !== "function" ||
    typeof beginPracticeAuthIntent !== "function"
  ) {
    throw new Error("PRACTICE_AUTH_RUNTIME_REQUIRED");
  }

  let tail = Promise.resolve();
  let queued = 0;

  function enqueue(work) {
    if (typeof work !== "function") {
      throw new Error("PRACTICE_AUTH_WORK_REQUIRED");
    }

    const releaseAuthIntent =
      beginPracticeAuthIntent();

    queued += 1;

    const task = tail
      .catch(() => {})
      .then(async () => {
        try {
          return await work();
        } finally {
          try {
            releaseAuthIntent();
          } finally {
            queued -= 1;
          }
        }
      });

    tail = task.catch(() => {});

    return task;
  }

  function transition(owner, applyAuthChange) {
    if (typeof applyAuthChange !== "function") {
      throw new Error("AUTH_TRANSITION_CALLBACK_REQUIRED");
    }

    return enqueue(() =>
      transitionPracticeSession(
        owner,
        applyAuthChange
      )
    );
  }


  function transitionVerified(
    applyAuthChange,
    verifySession,
    recoverSession = null
  ) {
    if (
      typeof applyAuthChange !== "function" ||
      typeof verifySession !== "function"
    ) {
      throw new Error(
        "VERIFIED_TRANSITION_CALLBACK_REQUIRED"
      );
    }

    if (
      recoverSession !== null &&
      typeof recoverSession !== "function"
    ) {
      throw new Error("VERIFIER_REQUIRED");
    }

    return enqueue(async () => {
      if (
        getPracticeAdmissionRuntimeStatus().state ===
        "RECOVERY_REQUIRED" &&
        recoverSession !== null
      ) {
        await recoverPracticeSession(recoverSession);
      }

      return transitionVerifiedPracticeSession(
        applyAuthChange,
        verifySession
      );
    });
  }

  function recover(verifySession) {
    if (typeof verifySession !== "function") {
      throw new Error("VERIFIER_REQUIRED");
    }

    return enqueue(() =>
      recoverPracticeSession(verifySession)
    );
  }

  function admitMutation(owner, work) {
    if (queued > 0) {
      return Promise.reject(
        new Error("AUTH_TRANSITION_PENDING")
      );
    }

    return admitPracticeMutation(owner, work);
  }

  function status() {
    return Object.freeze({
      ...getPracticeAdmissionRuntimeStatus(),
      queuedAuthOperations: queued
    });
  }

  return Object.freeze({
    transitionVerified,
    recover,
    admitMutation,
    status
  });
}
