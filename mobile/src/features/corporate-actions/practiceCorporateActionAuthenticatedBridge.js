/* R15S-P4T UNAPPLIED. Existing authenticated practice boundaries only.
 * New share adjustments intentionally NOT exposed by this bridge.
 * This is not a replacement for corporateActionExecutionService.js.
 */
import { withPracticePortfolioTransaction } from "../investor/practicePortfolioTransactionAdapter";
import { withPracticeTransactionStorage } from "../investor/practiceTransactionStorage";
import { getPracticeAdmissionRuntimeStatus } from "../investor/practiceAdmissionRuntime";
import { readPracticeCorporateActionStatus } from "./practiceCorporateActionStatusReader";
import { recoverPracticeCorporateAction } from "./practiceCorporateActionIntegration";

function requireReadyOwner() {
  const state = getPracticeAdmissionRuntimeStatus();
  if (state.state !== "READY" || state.transitioning || state.pendingAuthIntents !== 0 || !state.activeOwner) {
    throw new Error("P4T_AUTH_NOT_READY");
  }
  return state.activeOwner;
}

export async function readAuthenticatedPracticeCorporateActionStatus(actionId) {
  const owner = requireReadyOwner();
  return readPracticeCorporateActionStatus({
    owner, actionId,
    withPortfolioTransaction: withPracticePortfolioTransaction,
    withOwnerStorage: withPracticeTransactionStorage
  });
}

export async function recoverAuthenticatedPracticeCorporateAction(actionId) {
  const owner = requireReadyOwner();
  return recoverPracticeCorporateAction({
    owner, actionId,
    withPortfolioTransaction: withPracticePortfolioTransaction,
    withOwnerStorage: withPracticeTransactionStorage
  });
}
