-- RELEASE-ALIGNMENT-07E3: REVIEW CANDIDATE ONLY.
-- NOT in the migration directory; requires separate production approval.
-- No data backfill, default, payment record, entitlement or grant change.
ALTER TABLE public.real_subscription_entitlements
  ADD COLUMN plan_code text,
  ADD CONSTRAINT real_entitlement_plan_window_check CHECK (
    plan_code IS NULL OR CASE plan_code
      WHEN 'TRIAL' THEN expires_at - starts_at <= interval '720 hours'
      WHEN 'MONTHLY' THEN expires_at = ((starts_at AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC'
      WHEN 'QUARTERLY' THEN expires_at = ((starts_at AT TIME ZONE 'UTC') + interval '3 months') AT TIME ZONE 'UTC'
      WHEN 'SEMIANNUAL' THEN expires_at = ((starts_at AT TIME ZONE 'UTC') + interval '6 months') AT TIME ZONE 'UTC'
      WHEN 'ANNUAL' THEN expires_at = ((starts_at AT TIME ZONE 'UTC') + interval '12 months') AT TIME ZONE 'UTC'
      WHEN 'THREE_YEAR' THEN expires_at = ((starts_at AT TIME ZONE 'UTC') + interval '36 months') AT TIME ZONE 'UTC'
      ELSE false
    END
  );
