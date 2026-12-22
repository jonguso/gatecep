-- DEFECT-003I-C / 006I-C, prepared SQL only.
-- Outside the active migration directory. NOT AUTHORIZED FOR EXECUTION.
-- One atomic PRACTICE-only state bundle per authenticated owner.
-- The first capture is historical simulation evidence, not real broker evidence.
CREATE TABLE public.practice_account_states (
  owner_id UUID PRIMARY KEY,
  product_scope TEXT NOT NULL DEFAULT 'PRACTICE'
    CHECK (product_scope = 'PRACTICE'),
  state_revision BIGINT NOT NULL DEFAULT 1
    CHECK (state_revision BETWEEN 1 AND 9007199254740991),
  state_origin TEXT NOT NULL
    CHECK (state_origin IN ('LOCAL_UAT_LEGACY_BASELINE', 'SERVER_INITIALIZED')),
  snapshot_version INTEGER NOT NULL DEFAULT 1 CHECK (snapshot_version = 1),
  snapshot_payload JSONB NOT NULL,
  snapshot_sha256 TEXT NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT practice_account_states_owner_practice_dna_fk
    FOREIGN KEY (owner_id, product_scope)
    REFERENCES public.investor_dna_profiles(owner_id, product_scope),
  CONSTRAINT practice_account_states_snapshot_contract CHECK (
    jsonb_typeof(snapshot_payload) = 'object'
    AND snapshot_payload ?& ARRAY[
      'practicePortfolio',
      'practiceSimulatedTrades',
      'practiceFundingEvents',
      'practiceExecutionHistory',
      'practicePendingFundingIntent',
      'practiceCorporateActionProjections'
    ]
    AND snapshot_payload - ARRAY[
      'practicePortfolio',
      'practiceSimulatedTrades',
      'practiceFundingEvents',
      'practiceExecutionHistory',
      'practicePendingFundingIntent',
      'practiceCorporateActionProjections'
    ] = '{}'::jsonb
    AND jsonb_typeof(snapshot_payload->'practicePortfolio') = 'string'
    AND jsonb_typeof(snapshot_payload->'practiceSimulatedTrades') IN ('string','null')
    AND jsonb_typeof(snapshot_payload->'practiceFundingEvents') IN ('string','null')
    AND jsonb_typeof(snapshot_payload->'practiceExecutionHistory') IN ('string','null')
    AND jsonb_typeof(snapshot_payload->'practicePendingFundingIntent') IN ('string','null')
    AND jsonb_typeof(snapshot_payload->'practiceCorporateActionProjections') IN ('string','null')
  )
);
