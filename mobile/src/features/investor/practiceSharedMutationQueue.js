/*
 * GateCEP shared practice mutation queue.
 *
 * In-process coordination only.
 *
 * Does not authorize mutations, resolve investor identity,
 * access application storage, or provide cross-runtime
 * transactional guarantees.
 */

const queues = new Map();

function canonicalOwner(value) {
  if (typeof value !== "string") {
    throw new Error("PRACTICE_OWNER_REQUIRED");
  }

  const owner = value.trim().toLowerCase();

  if (
    !owner ||
    owner === "guest" ||
    !/^[a-z0-9_-]+$/.test(owner)
  ) {
    throw new Error("PRACTICE_OWNER_REQUIRED");
  }

  return owner;
}

export function serializePracticeMutation(ownerValue, work) {
  const owner = canonicalOwner(ownerValue);

  if (typeof work !== "function") {
    throw new Error("PRACTICE_WORK_REQUIRED");
  }

  const previous =
    queues.get(owner) || Promise.resolve();

  const task = previous
    .catch(() => {})
    .then(work);

  const settled = task.catch(() => {});

  queues.set(owner, settled);

  const cleanup = settled.then(() => {
    if (queues.get(owner) === settled) {
      queues.delete(owner);
    }
  });

  return task.then(
    async value => {
      await cleanup;
      return value;
    },
    async error => {
      await cleanup;
      throw error;
    }
  );
}

export function getPracticeMutationQueueCount() {
  return queues.size;
}
