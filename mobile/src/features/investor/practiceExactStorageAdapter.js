import { assertLegacyPracticeWriteAllowed } from "./practiceLegacyWriterBoundary";
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  createPracticeOwnerBoundStorage,
  canonicalPracticeOwner
} from "./practiceOwnerBoundStorage";

import {
  getPracticeAdmissionRuntimeStatus
} from "./practiceAdmissionRuntime";

const ALLOWED_KEYS = new Set([
  "practicePortfolio",
  "practiceSimulatedTrades",
  "practiceFundingEvents"
]);

export function createAdmittedPracticeStorage(ownerValue) {
  const owner = canonicalPracticeOwner(ownerValue);

  const status = getPracticeAdmissionRuntimeStatus();

  if (
    status.state !== "READY" ||
    status.activeOwner !== owner ||
    status.pendingAuthIntents !== 0
  ) {
    throw new Error("PRACTICE_OWNER_NOT_ADMITTED");
  }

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

  function assertAdmission() {
    const current = getPracticeAdmissionRuntimeStatus();

    if (
      current.state !== "READY" ||
      current.activeOwner !== owner ||
      current.pendingAuthIntents !== 0 ||
      current.transitioning
    ) {
      throw new Error("PRACTICE_OWNER_NOT_ADMITTED");
    }
  }

  function assertKey(key) {
    if (!ALLOWED_KEYS.has(key)) {
      throw new Error("PRACTICE_STORAGE_KEY_FORBIDDEN");
    }
  }

  return Object.freeze({
    owner,

    getItem(key) {
      assertAdmission();
      assertKey(key);
      return storage.getItem(key);
    },

    setItem(key, value) {
      assertAdmission();
      assertKey(key);
      return storage.setItem(key, value);
    },

    removeItem(key) {
      assertAdmission();
      assertKey(key);
      return storage.removeItem(key);
    }
  });
}
