/*
 * GateCEP shared practice admission boundary.
 *
 * In-process session admission only.
 * Does not access application storage or authentication.
 * Does not acquire the mutation queue.
 *
 * Callers must execute their complete owner-bound operation
 * inside admit(), including queued work and persistence.
 */

import {
  createPracticeSessionTransitionGate
} from "./practiceSessionTransitionGate.js";

export function createPracticeSharedAdmissionBoundary(
  initialOwner = null
) {
  const gate =
    createPracticeSessionTransitionGate(initialOwner);

  function admit(owner, work) {
    return gate.admitMutation(owner, work);
  }

  function transition(nextOwner, applyAuthChange) {
    return gate.transition(nextOwner, applyAuthChange);
  }


  function transitionVerified(
    applyAuthChange,
    verifySession
  ) {
    return gate.transitionVerified(
      applyAuthChange,
      verifySession
    );
  }

  function recover(verifySession) {
    return gate.recover(verifySession);
  }

  return Object.freeze({
    admit,
    transition,
    transitionVerified,
    recover,
    getActiveOwner: gate.getActiveOwner,
    getState: gate.getState,
    getPendingCount: gate.getPendingCount,
    isTransitioning: gate.isTransitioning
  });
}
