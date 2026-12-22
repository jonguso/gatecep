-- Prepared local UAT only. Do not execute or add to active migrations.
-- Separate OMS authority keeps the existing six-record snapshot/digest intact.
-- No automatic row initialization: proven original-browser state must be
-- captured under explicit owner/digest-bound operator approval first.
CREATE TABLE public.practice_oms_states (
  owner_id UUID PRIMARY KEY REFERENCES public.practice_account_states(owner_id),
  product_scope TEXT NOT NULL DEFAULT 'PRACTICE' CHECK (product_scope = 'PRACTICE'),
  oms_revision BIGINT NOT NULL CHECK (oms_revision BETWEEN 1 AND 9007199254740991),
  snapshot_version INTEGER NOT NULL DEFAULT 1 CHECK (snapshot_version = 1),
  execution_raw TEXT,
  execution_sha256 TEXT NOT NULL CHECK (execution_sha256 ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (execution_raw IS NULL OR octet_length(execution_raw) <= 2097152)
);
