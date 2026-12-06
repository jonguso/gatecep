-- G5-A29 — Investor DNA persistence schema candidate.
--
-- D11-B PREPARED MIGRATION.
-- NOT AUTHORIZED FOR EXECUTION.
--
-- PRACTICE and REAL are separate products.
-- REAL authorization is enforced by trusted server middleware,
-- not by a client-provided product_scope.

CREATE TABLE public.investor_dna_profiles (
  owner_id UUID NOT NULL
    REFERENCES public.auth_users(id),

  product_scope TEXT NOT NULL
    CHECK (
      product_scope IN ('PRACTICE', 'REAL')
    ),

  dna_payload JSONB NOT NULL
    DEFAULT '{}'::jsonb
    CHECK (
      jsonb_typeof(dna_payload) = 'object'
    ),

  created_at TIMESTAMPTZ NOT NULL
    DEFAULT CURRENT_TIMESTAMP,

  updated_at TIMESTAMPTZ NOT NULL
    DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT investor_dna_profiles_owner_product_pk
    PRIMARY KEY (owner_id, product_scope)
);
