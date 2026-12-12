// GateCEP contact schema readiness interlock.
//
// Catalog inspection only. Never creates, alters,
// deletes, repairs or migrates database objects.

const REQUIRED_PHONE_PATTERN =
  "^\\+[1-9][0-9]{7,14}$";

function readinessError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function normalizeExpression(value) {
  return String(value ?? "")
    .replace(/::(?:pg_catalog\.)?text\b/g, "")
    .replace(/::character varying\b/g, "")
    .replace(/[\s()"]/g, "");
}

export async function assertAccountContactSchemaReady({
  pool
} = {}) {
  if (!pool || typeof pool.connect !== "function") {
    throw readinessError(
      "CONTACT_SCHEMA_POOL_REQUIRED"
    );
  }

  const client = await pool.connect();

  let transaction = false;
  let discard = false;

  try {
    await client.query(
      "BEGIN TRANSACTION READ ONLY"
    );

    transaction = true;

    await client.query(
      "SET LOCAL statement_timeout = '5000ms'"
    );

    await client.query(
      "SET LOCAL lock_timeout = '2000ms'"
    );

    const constraintResult = await client.query(`
      SELECT
        con.convalidated AS validated,

        pg_get_expr(
          con.conbin,
          con.conrelid
        ) AS expression,

        con.conkey =
          ARRAY[att.attnum]::smallint[]
          AS correct_column

      FROM pg_constraint con

      JOIN pg_attribute att
        ON att.attrelid = con.conrelid
        AND att.attname = 'phone_number'
        AND NOT att.attisdropped

      WHERE con.conrelid =
        to_regclass('public.auth_users')

        AND con.conname =
          'auth_users_phone_e164_check'

        AND con.contype = 'c'
    `);

    if (constraintResult.rows.length !== 1) {
      throw readinessError(
        "CONTACT_PHONE_CHECK_REQUIRED"
      );
    }

    const constraint = constraintResult.rows[0];

    const expression = normalizeExpression(
      constraint.expression
    );

    const expectedExpressions = new Set([
      "phone_numberISNULLORphone_number~'" +
        REQUIRED_PHONE_PATTERN + "'",

      "phone_number~'" +
        REQUIRED_PHONE_PATTERN +
        "'ORphone_numberISNULL",

      "phone_number~'" +
        REQUIRED_PHONE_PATTERN + "'"
    ]);

    if (
      constraint.validated !== true ||
      constraint.correct_column !== true ||
      !expectedExpressions.has(expression)
    ) {
      throw readinessError(
        "CONTACT_PHONE_CHECK_INCOMPATIBLE"
      );
    }

    const indexResult = await client.query(`
      SELECT
        ix.indisunique AS is_unique,
        ix.indisvalid AS is_valid,
        ix.indisready AS is_ready,
        ix.indislive AS is_live,
        ix.indimmediate AS is_immediate,

        ix.indnkeyatts = 1
          AND ix.indnatts = 1
          AND ix.indkey[0] = att.attnum
          AND ix.indexprs IS NULL
          AS correct_column,

        am.amname = 'btree'
          AS correct_access_method,

        opc.opcdefault
          AS default_operator_class,

        ix.indcollation[0] = att.attcollation
          AS correct_collation,

        pg_get_expr(
          ix.indpred,
          ix.indrelid
        ) AS predicate

      FROM pg_index ix

      JOIN pg_class idx
        ON idx.oid = ix.indexrelid

      JOIN pg_am am
        ON am.oid = idx.relam

      JOIN pg_opclass opc
        ON opc.oid = ix.indclass[0]

      JOIN pg_attribute att
        ON att.attrelid = ix.indrelid
        AND att.attname = 'phone_number'
        AND NOT att.attisdropped

      WHERE ix.indrelid =
        to_regclass('public.auth_users')

        AND idx.relname =
          'auth_users_phone_number_unique'
    `);

    if (indexResult.rows.length !== 1) {
      throw readinessError(
        "CONTACT_PHONE_UNIQUE_INDEX_REQUIRED"
      );
    }

    const index = indexResult.rows[0];

    if (
      index.is_unique !== true ||
      index.is_valid !== true ||
      index.is_ready !== true ||
      index.is_live !== true ||
      index.is_immediate !== true ||
      index.correct_column !== true ||
      index.correct_access_method !== true ||
      index.default_operator_class !== true ||
      index.correct_collation !== true ||

      normalizeExpression(index.predicate) !==
        "phone_numberISNOTNULL"
    ) {
      throw readinessError(
        "CONTACT_PHONE_UNIQUE_INDEX_INCOMPATIBLE"
      );
    }

    await client.query("ROLLBACK");
    transaction = false;

    return Object.freeze({
      ready: true,
      phoneFormatValidated: true,
      phoneUniquenessEnforced: true
    });

  } catch (error) {
    if (transaction) {
      try {
        await client.query("ROLLBACK");
        transaction = false;
      } catch {
        discard = true;
      }
    }

    const code = String(error?.code ?? "");

    if (/^CONTACT_[A-Z_]+$/.test(code)) {
      throw readinessError(code);
    }

    // Never expose database connection details,
    // SQL diagnostics or account information.
    throw readinessError(
      "CONTACT_SCHEMA_INSPECTION_FAILED"
    );

  } finally {
    client.release(discard);
  }
}
