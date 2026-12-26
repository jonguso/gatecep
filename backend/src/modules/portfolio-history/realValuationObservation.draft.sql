-- DRAFT ONLY: not a migration; do not execute. Requires separate approval
-- and live schema/privilege/retention review. New storage only.
CREATE TABLE public.real_portfolio_valuation_observations (
  owner_id UUID NOT NULL REFERENCES public.auth_users(id) ON DELETE CASCADE,
  market_date DATE NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  provider TEXT NOT NULL CHECK (provider = 'LOCAL_VERIFIED_EOD'),
  valuation_method TEXT NOT NULL CHECK (valuation_method = 'CURRENT_VERIFIED_SNAPSHOT_AT_SAME_DAY_EOD_V1'),
  eod_snapshot_id BIGINT NOT NULL CHECK (eod_snapshot_id > 0),
  eod_payload_hash TEXT NOT NULL CHECK (eod_payload_hash ~ '^[a-f0-9]{64}$'),
  evidence_hash TEXT NOT NULL CHECK (evidence_hash ~ '^[a-f0-9]{64}$'),
  eod_generated_at TIMESTAMPTZ NOT NULL,
  eod_collected_at TIMESTAMPTZ NOT NULL,
  holdings_value NUMERIC(20,2) NOT NULL CHECK (holdings_value >= 0 AND holdings_value < 'Infinity'::numeric),
  available_cash NUMERIC(20,2) NOT NULL CHECK (available_cash >= 0 AND available_cash < 'Infinity'::numeric),
  net_worth NUMERIC(20,2) GENERATED ALWAYS AS (holdings_value + available_cash) STORED,
  account_count INTEGER NOT NULL CHECK (account_count > 0),
  holding_count INTEGER NOT NULL CHECK (holding_count >= account_count),
  quote_count INTEGER NOT NULL CHECK (quote_count > 0),
  valuation_components JSONB NOT NULL CHECK (jsonb_typeof(valuation_components) = 'array' AND jsonb_array_length(valuation_components) > 0),
  PRIMARY KEY (owner_id, market_date),
  CHECK (market_date = (observed_at AT TIME ZONE 'Africa/Nairobi')::date),
  CHECK (market_date = (eod_generated_at AT TIME ZONE 'Africa/Nairobi')::date),
  CHECK (eod_generated_at <= eod_collected_at AND eod_collected_at <= observed_at)
);
REVOKE ALL ON public.real_portfolio_valuation_observations FROM PUBLIC;
-- No permission grant, scheduler registration, trigger, or historical INSERT.
-- Future internal writer: INSERT ... ON CONFLICT (owner_id, market_date) DO NOTHING;
-- never UPDATE a recorded observation, never read with an arbitrary client owner.
-- Snapshot ID/hash intentionally not a foreign key to mutable EOD rows.
-- Component evidence is internal only; investor read surface should use aggregates.
