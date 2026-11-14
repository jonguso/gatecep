// R77 fail-closed entrypoint. No database module is imported or connected.
// Future execution requires a separate implementation and explicit authorization.
import { executeMigrations } from './migrationRunner.js';

try {
  await executeMigrations();
} catch (error) {
  console.error('MIGRATION_BLOCKED=' + (error?.message || 'UNKNOWN'));
  process.exitCode = 1;
}
