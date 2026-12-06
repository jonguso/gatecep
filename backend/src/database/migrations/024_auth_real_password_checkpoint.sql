-- GateCEP REAL-ACCESS-03B1
-- FORWARD-ONLY PROPOSAL. DO NOT EXECUTE.
-- Requires independently verified auth_sessions schema.
-- Requires separate migration approval and reconciliation.

CREATE TABLE public.auth_real_password_attempts (
  user_id UUID PRIMARY KEY
    REFERENCES public.auth_users(id),
  failures INTEGER NOT NULL DEFAULT 0
    CHECK (failures >= 0),
  window_started_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.auth_real_password_checkpoints (
  session_id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CONSTRAINT auth_real_password_checkpoint_owner_fk
    FOREIGN KEY (session_id, user_id)
    REFERENCES public.auth_sessions(id, user_id),
  CONSTRAINT auth_real_password_checkpoint_expiry
    CHECK (
      expires_at > verified_at
      AND expires_at <= verified_at + INTERVAL '5 minutes'
    ),
  CONSTRAINT auth_real_password_checkpoint_consumption
    CHECK (
      consumed_at IS NULL
      OR consumed_at >= verified_at
    )
);

CREATE INDEX auth_real_password_checkpoint_expiry_lookup
  ON public.auth_real_password_checkpoints (expires_at);
