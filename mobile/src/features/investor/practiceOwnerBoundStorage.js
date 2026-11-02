/*
 * GateCEP owner-bound practice storage contract.
 *
 * Does not access application storage directly.
 * Does not resolve the current authenticated user.
 * Does not perform legacy namespace migration.
 *
 * The caller must supply a validated, admitted owner.
 * The injected adapter must operate on the exact key
 * provided, without resolving a different user.
 */

export function canonicalPracticeOwner(value) {
  if (typeof value !== "string") {
    throw new Error("PRACTICE_OWNER_REQUIRED");
  }

  const owner = value.trim().toLowerCase();

  if (
    !owner ||
    owner === "guest" ||
    owner === "demo" ||
    !/^[a-z0-9_-]+$/.test(owner)
  ) {
    throw new Error("PRACTICE_OWNER_REQUIRED");
  }

  return owner;
}

export function createPracticeOwnerBoundStorage({
  owner,
  readExactKey,
  writeExactKey,
  removeExactKey
} = {}) {
  const boundOwner = canonicalPracticeOwner(owner);

  if (
    typeof readExactKey !== "function" ||
    typeof writeExactKey !== "function" ||
    typeof removeExactKey !== "function"
  ) {
    throw new Error("PRACTICE_STORAGE_ADAPTER_REQUIRED");
  }

  function scopedKey(key) {
    if (
      typeof key !== "string" ||
      !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(key)
    ) {
      throw new Error("PRACTICE_STORAGE_KEY_INVALID");
    }

    return "gatecep:" + boundOwner + ":" + key;
  }

  return Object.freeze({
    owner: boundOwner,

    key: scopedKey,

    getItem(key) {
      return readExactKey(scopedKey(key));
    },

    setItem(key, value) {
      if (typeof value !== "string") {
        throw new Error("PRACTICE_STORAGE_VALUE_INVALID");
      }

      return writeExactKey(scopedKey(key), value);
    },

    removeItem(key) {
      return removeExactKey(scopedKey(key));
    }
  });
}
