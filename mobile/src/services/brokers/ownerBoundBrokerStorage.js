import AsyncStorage from "@react-native-async-storage/async-storage";
import { getStoredUser } from "../../features/auth/storage/authStorage";

const ALLOWED_KEYS = new Set([
  "brokerAccounts",
  "defaultBrokerProfile"
]);

function normalizeOwnerId(value) {
  const ownerId = String(value ?? "")
    .trim()
    .toLowerCase();

  if (
    !ownerId ||
    !/^[a-z0-9_-]+$/.test(ownerId)
  ) {
    throw new Error("INVALID_BROKER_STORAGE_OWNER");
  }

  return ownerId;
}

function brokerStorageKey(ownerId, key) {
  if (!ALLOWED_KEYS.has(key)) {
    throw new Error("UNSUPPORTED_BROKER_STORAGE_KEY");
  }

  return `gatecep:${ownerId}:${key}`;
}

export function createOwnerBoundBrokerStorage(ownerId) {
  const owner = normalizeOwnerId(ownerId);

  async function assertOwner() {
    const currentUser = await getStoredUser();
    const currentOwner = String(currentUser?.id ?? "")
      .trim()
      .toLowerCase();

    if (currentOwner !== owner) {
      throw new Error("BROKER_STORAGE_AUTH_USER_CHANGED");
    }
  }

  return {
    ownerId: owner,

    async getItem(key) {
      const storageKey = brokerStorageKey(owner, key);
      await assertOwner();
      const value = await AsyncStorage.getItem(storageKey);
      await assertOwner();
      return value;
    },

    async setItem(key, value) {
      const storageKey = brokerStorageKey(owner, key);
      await assertOwner();
      await AsyncStorage.setItem(storageKey, value);
      await assertOwner();
    }
  };
}
