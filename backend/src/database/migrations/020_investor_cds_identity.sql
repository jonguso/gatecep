-- GateCEP investor-level CDS identity.
-- Backward-compatible, non-destructive schema.
-- No enrollment, backfill, generation change or history reset.

ALTER TABLE public.investor_profiles
  ADD COLUMN IF NOT EXISTS cds_number TEXT;

ALTER TABLE public.investor_profiles
  ADD COLUMN IF NOT EXISTS cds_verification_status TEXT;

ALTER TABLE public.investor_profiles
  ADD COLUMN IF NOT EXISTS cds_verified_at TIMESTAMPTZ;

COMMENT ON COLUMN public.investor_profiles.cds_number
IS 'Canonical CDS associated with authenticated investor user_id.';

COMMENT ON COLUMN public.investor_profiles.cds_verification_status
IS 'UNVERIFIED or VERIFIED; NULL means no established verification state.';

COMMENT ON COLUMN public.investor_profiles.cds_verified_at
IS 'Timestamp when qualifying CDS identity evidence was verified.';
