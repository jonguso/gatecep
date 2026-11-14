import {
  assertHistoricalManifest, assertLedgerRows, readExistingLedger,
  reconcileMigrationLedger, readFullMigrationLedger, insertExecutedMigration
} from './migrationLedger.js';

export const MIGRATION_ADVISORY_LOCK_KEY = 74017761;

// Existing R77 inspection API, intentionally unchanged.
export async function inspectMigrationReadiness({ pool, historicalFiles }) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('POOL_REQUIRED');
  assertHistoricalManifest(historicalFiles);
  const client = await pool.connect();
  let transaction = false;
  try {
    await client.query('BEGIN READ ONLY');
    transaction = true;
    const rows = await readExistingLedger(client);
    assertLedgerRows(rows, historicalFiles);
    await client.query('COMMIT');
    transaction = false;
    return { historicalBaselineVerified: true, executionAuthorized: false };
  } catch (error) {
    if (transaction) {
      try { await client.query('ROLLBACK'); } catch { /* preserve primary failure */ }
    }
    throw error;
  } finally {
    client.release();
  }
}

// Internal testable engine. Does not load files, import db.js, or grant production authority.
// Caller supplies all files and an injected mock-compatible pool. Never call with a live pool
// unless a future separately reviewed and authorized execution boundary is introduced.
export async function runInjectedMigrationTransaction({ pool, historicalFiles, pendingFiles = [], authorization } = {}) {
  if (authorization !== 'R80_MOCK_ONLY' || pool?.isR80MockPool !== true) throw new Error('R80_MOCK_ONLY_REQUIRED');
  if (!pool || typeof pool.connect !== 'function') throw new Error('POOL_REQUIRED');
  assertHistoricalManifest(historicalFiles);
  if (!Array.isArray(pendingFiles)) throw new Error('PENDING_FILES_INVALID');
  const names = pendingFiles.map(x => x?.filename);
  if (names.some(x => typeof x !== 'string' || !/^[A-Za-z0-9_-]+\.sql$/.test(x)) || new Set(names).size !== names.length) throw new Error('INVALID_MIGRATION_FILENAMES');
  if (pendingFiles.some(x => !Buffer.isBuffer(x.bytes) && typeof x.bytes !== 'string')) throw new Error('MIGRATION_BYTES_INVALID');
  if (pendingFiles.some(x => /\b(?:BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE\s+SAVEPOINT)\s*;/i.test(String(x.bytes)))) throw new Error('EMBEDDED_TRANSACTION_BOUNDARY_BLOCKED');
  // No execution of historical files: historicalFiles is validation evidence only.
  const client = await pool.connect();
  let begun = false;
  let commitAttempted = false;
  try {
    await client.query('BEGIN');
    begun = true;
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
    const rows = await readFullMigrationLedger(client);
    const plan = reconcileMigrationLedger(rows, historicalFiles, pendingFiles);
    for (const file of plan.pending) {
      await client.query(file.bytes.toString());
      await insertExecutedMigration(client, file);
    }
    commitAttempted = true;
    await client.query('COMMIT');
    begun = false;
    return { applied: plan.pending.map(x => x.filename), skipped: pendingFiles.length - plan.pending.length };
  } catch (error) {
    if (begun) {
      try { await client.query('ROLLBACK'); } catch { /* preserve primary failure */ }
    }
    if (commitAttempted) {
      const uncertain = new Error('MIGRATION_COMMIT_OUTCOME_UNCERTAIN');
      uncertain.cause = error;
      throw uncertain;
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function executeMigrations() {
  throw new Error('MIGRATION_EXECUTION_NOT_AUTHORIZED_R77');
}

export async function establishHistoricalBaseline() {
  throw new Error('HISTORICAL_BASELINE_NOT_AUTHORIZED_R77');
}
