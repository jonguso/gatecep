import { createHash } from 'node:crypto';

export const HISTORICAL_COUNT = 22;
export const HISTORICAL_MANIFEST_SHA256 = '29bda27b798fdcf2a66d597e876dca3909d15e2edbf2554091d532becd53175a';
export const LEDGER_TABLE = 'schema_migrations';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function assertHistoricalManifest(files) {
  if (!Array.isArray(files) || files.length !== HISTORICAL_COUNT) throw new Error('HISTORICAL_MANIFEST_COUNT_MISMATCH');
  const names = files.map(x => x.filename);
  if (new Set(names).size !== names.length || names.some(x => !/^[A-Za-z0-9_-]+\.sql$/.test(x))) throw new Error('INVALID_MIGRATION_FILENAMES');
  const sorted = [...files].sort((a,b) => a.filename.localeCompare(b.filename, 'en'));
  if (sorted.some((x,i) => x.filename !== files[i].filename)) throw new Error('MIGRATION_ORDER_MISMATCH');
  const digest = sha256(files.map(x => `${x.filename}:${sha256(x.bytes)}`).join('\n'));
  if (digest !== HISTORICAL_MANIFEST_SHA256) throw new Error('HISTORICAL_MANIFEST_CHECKSUM_MISMATCH');
  return true;
}

export function assertLedgerRows(rows, historicalFiles) {
  if (!Array.isArray(rows)) throw new Error('LEDGER_UNAVAILABLE');
  if (rows.length !== HISTORICAL_COUNT) throw new Error('BASELINE_INCOMPLETE_OR_UNEXPECTED_LEDGER');
  const byName = new Map();
  for (const row of rows) {
    if (!row || typeof row.filename !== 'string' || byName.has(row.filename)) throw new Error('LEDGER_DUPLICATE_OR_INVALID');
    byName.set(row.filename, row);
  }
  for (const file of historicalFiles) {
    const row = byName.get(file.filename);
    if (!row || row.checksum_sha256 !== sha256(file.bytes) || !['BASELINE','EXECUTED'].includes(row.application_mode)) {
      throw new Error('LEDGER_HISTORICAL_MISMATCH');
    }
  }
  return true;
}

// Read-only inspection contract preserved for R77 compatibility.
export async function readExistingLedger(client) {
  const exists = await client.query("SELECT to_regclass('public.schema_migrations') AS relation");
  if (!exists.rows?.[0]?.relation) throw new Error('LEDGER_NOT_INITIALIZED');
  const result = await client.query('SELECT filename, checksum_sha256, application_mode FROM public.schema_migrations ORDER BY filename');
  return result.rows;
}

// Full ledger reconciliation for new, explicitly supplied migrations. No DDL or baseline creation.
export function reconcileMigrationLedger(rows, historicalFiles, pendingFiles = []) {
  assertHistoricalManifest(historicalFiles);
  if (!Array.isArray(rows)) throw new Error('LEDGER_UNAVAILABLE');
  if (!Array.isArray(pendingFiles)) throw new Error('PENDING_FILES_INVALID');
  const known = [...historicalFiles, ...pendingFiles];
  const names = known.map(x => x.filename);
  if (new Set(names).size !== names.length || names.some(x => !/^[A-Za-z0-9_-]+\.sql$/.test(x))) throw new Error('INVALID_MIGRATION_FILENAMES');
  if (pendingFiles.some(x => !Buffer.isBuffer(x.bytes) && typeof x.bytes !== 'string')) throw new Error('MIGRATION_BYTES_INVALID');
  const expected = new Map(known.map(x => [x.filename, sha256(x.bytes)]));
  const byName = new Map();
  for (const row of rows) {
    if (!row || typeof row.filename !== 'string' || byName.has(row.filename)) throw new Error('LEDGER_DUPLICATE_OR_INVALID');
    if (!expected.has(row.filename)) throw new Error('LEDGER_UNEXPECTED_ROW');
    if (row.checksum_sha256 !== expected.get(row.filename) || !['BASELINE','EXECUTED'].includes(row.application_mode)) throw new Error('LEDGER_CHECKSUM_OR_MODE_MISMATCH');
    byName.set(row.filename, row);
  }
  for (const file of historicalFiles) {
    if (!byName.has(file.filename)) throw new Error('HISTORICAL_BASELINE_INCOMPLETE');
  }
  for (const file of pendingFiles) {
    if (byName.has(file.filename) && byName.get(file.filename).application_mode !== 'EXECUTED') throw new Error('PENDING_MIGRATION_NOT_EXECUTED');
  }
  return { applied: new Set(byName.keys()), pending: pendingFiles.filter(x => !byName.has(x.filename)) };
}

export async function readFullMigrationLedger(client) {
  const exists = await client.query("SELECT to_regclass('public.schema_migrations') AS relation");
  if (!exists.rows?.[0]?.relation) throw new Error('LEDGER_NOT_INITIALIZED');
  const result = await client.query('SELECT filename, checksum_sha256, application_mode FROM public.schema_migrations ORDER BY filename');
  if (!Array.isArray(result.rows)) throw new Error('LEDGER_UNAVAILABLE');
  return result.rows;
}

export async function insertExecutedMigration(client, file) {
  if (!file || !/^[A-Za-z0-9_-]+\.sql$/.test(file.filename)) throw new Error('INVALID_MIGRATION_FILENAME');
  return client.query(
    "INSERT INTO public.schema_migrations (filename, checksum_sha256, application_mode) VALUES ($1, $2, 'EXECUTED')",
    [file.filename, sha256(file.bytes)]
  );
}
