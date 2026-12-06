-- MFA-02B1 PROPOSED ONLY. DO NOT EXECUTE WITHOUT SEPARATE DB APPROVAL.
-- Preserve existing auth_users identity, role, status and password hash.
ALTER TABLE public.auth_users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
ALTER TABLE public.auth_users ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS public.auth_otp_challenges (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.auth_users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('REGISTRATION', 'REAL_STEP_UP')),
  channel TEXT NOT NULL CHECK (channel IN ('EMAIL', 'SMS')),
  code_hash TEXT NOT NULL,
  destination_fingerprint TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  delivery_state TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (delivery_state IN
      ('PENDING', 'ACTIVE', 'FAILED', 'SUPERSEDED')),
  reservation_order BIGINT GENERATED ALWAYS AS IDENTITY,
  superseded_at TIMESTAMPTZ,
  delivery_accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS auth_otp_challenges_owner_lookup
  ON public.auth_otp_challenges (user_id, purpose, channel, created_at DESC);
