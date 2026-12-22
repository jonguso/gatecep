import { assertLegacyPracticeWriteAllowed } from "./practiceLegacyWriterBoundary";
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  admitPracticeMutation
} from "./practiceAdmissionRuntime";

import {
  canonicalPracticeOwner,
  createPracticeOwnerBoundStorage
} from "./practiceOwnerBoundStorage";

import {
  serializePracticeMutation
} from "./practiceSharedMutationQueue";

const ALLOWED_KEYS = new Set([
  "practicePortfolio",
  "practiceSimulatedTrades",
  "practiceFundingEvents",
  "practicePendingFundingIntent",
  "practiceCorporateActionProjections"
]);

export function withPracticeTransactionStorage(
  ownerValue,
  work
) {
  const owner = canonicalPracticeOwner(ownerValue);

  if (typeof work !== "function") {
    throw new Error("PRACTICE_WORK_REQUIRED");
  }

  return admitPracticeMutation(
    owner,
    () => serializePracticeMutation(owner, async () => {
      let active = true;
      const pending = new Set();

      const storage = createPracticeOwnerBoundStorage({
        owner,

        readExactKey: key =>
          AsyncStorage.getItem(key),

        writeExactKey: (key, value) => {
          assertLegacyPracticeWriteAllowed(key);
          return AsyncStorage.setItem(key, value);
          },

        removeExactKey: key => {
          assertLegacyPracticeWriteAllowed(key);
          return AsyncStorage.removeItem(key);
          }
      });

      function assertActive(key) {
        if (!active) {
          throw new Error(
            "PRACTICE_TRANSACTION_EXPIRED"
          );
        }

        if (!ALLOWED_KEYS.has(key)) {
          throw new Error(
            "PRACTICE_STORAGE_KEY_FORBIDDEN"
          );
        }
      }

      function track(operation) {
        const task = Promise.resolve(operation);

        // Retain settled operations until the transaction
        // completes so fast failures cannot disappear.
        pending.add(task);

        // Attach a rejection handler immediately.
        // The original promise remains available for
        // Promise.allSettled() at transaction completion.
        task.catch(() => {});

        return task;
      }

      const capability = Object.freeze({
        owner,

        getItem(key) {
          assertActive(key);
          return track(storage.getItem(key));
        },

        setItem(key, value) {
          assertActive(key);
          return track(storage.setItem(key, value));
        },

        removeItem(key) {
          assertActive(key);
          return track(storage.removeItem(key));
        }
      });

      let result;
      let callbackError = null;

      try {
        result = await work(capability);
      } catch (error) {
        callbackError = error;
      }

      active = false;

      const outcomes =
        await Promise.allSettled([...pending]);

      if (callbackError !== null) {
        throw callbackError;
      }

      const failed = outcomes.find(
        outcome => outcome.status === "rejected"
      );

      if (failed) {
        throw failed.reason;
      }

      return result;
    })
  );
}
