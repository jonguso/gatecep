-- GateCEP MFA-12M8BT3-F8A-R14B
-- FORWARD-ONLY SCHEMA PROPOSAL.
-- NOT AUTHORIZED FOR DATABASE EXECUTION.
--
-- Prerequisites:
--   Historical migrations 000 through 020 reconciled.
--   Proposed migrations 021 and 022 approved and applied in order.
--   Existing catalog and data independently verified.
--   Migration ledger reconciled under separate authorization.
--
-- Never execute this file directly.
-- Never replay historical migrations automatically.
-- Preserve existing administrator audit infrastructure.
-- The migration runner owns transaction boundaries.

-- ============================================================
-- 1. DURABLE AUTHENTICATION SESSIONS
-- ============================================================

CREATE TABLE public.auth_sessions (
  id UUID PRIMARY KEY,

  user_id UUID NOT NULL
    REFERENCES public.auth_users(id),

  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT auth_sessions_expiry_check
    CHECK (expires_at > issued_at),

  CONSTRAINT auth_sessions_revocation_check
    CHECK (
      revoked_at IS NULL
      OR revoked_at >= issued_at
    ),

  CONSTRAINT auth_sessions_id_owner_key
    UNIQUE (id, user_id)
);

CREATE INDEX auth_sessions_owner_lookup
  ON public.auth_sessions (user_id, expires_at DESC);

-- ============================================================
-- 2. EXTEND THE EXISTING OTP FOUNDATION
-- ============================================================

ALTER TABLE public.auth_otp_challenges
  ADD COLUMN session_id UUID;

ALTER TABLE public.auth_otp_challenges
  ADD CONSTRAINT auth_otp_purpose_session_check
  CHECK (
    (
      purpose = 'REGISTRATION'
      AND session_id IS NULL
    )
    OR
    (
      purpose = 'REAL_STEP_UP'
      AND session_id IS NOT NULL
    )
  );

ALTER TABLE public.auth_otp_challenges
  ADD CONSTRAINT auth_otp_session_owner_fk
  FOREIGN KEY (session_id, user_id)
  REFERENCES public.auth_sessions(id, user_id);

ALTER TABLE public.auth_otp_challenges
  ADD CONSTRAINT auth_otp_consumption_state_check
  CHECK (
    consumed_at IS NULL
    OR delivery_state = 'ACTIVE'
  );

CREATE UNIQUE INDEX auth_otp_registration_active_unique
  ON public.auth_otp_challenges (user_id, channel)
  WHERE purpose = 'REGISTRATION'
    AND delivery_state = 'ACTIVE'
    AND consumed_at IS NULL;

CREATE UNIQUE INDEX auth_otp_real_active_unique
  ON public.auth_otp_challenges
    (user_id, session_id, channel)
  WHERE purpose = 'REAL_STEP_UP'
    AND delivery_state = 'ACTIVE'
    AND consumed_at IS NULL;

CREATE UNIQUE INDEX auth_otp_reservation_order_unique
  ON public.auth_otp_challenges (reservation_order);

CREATE INDEX auth_otp_registration_reservation_lookup
  ON public.auth_otp_challenges
    (user_id, channel, reservation_order DESC)
  WHERE purpose = 'REGISTRATION';

CREATE INDEX auth_otp_real_reservation_lookup
  ON public.auth_otp_challenges
    (user_id, session_id, channel, reservation_order DESC)
  WHERE purpose = 'REAL_STEP_UP';

-- ============================================================
-- 3. SERVER-AUTHORITATIVE REAL SUBSCRIPTIONS
-- ============================================================

CREATE TABLE public.real_subscription_entitlements (
  user_id UUID NOT NULL
    REFERENCES public.auth_users(id),

  product_scope TEXT NOT NULL DEFAULT 'REAL_INVESTOR'
    CHECK (product_scope = 'REAL_INVESTOR'),

  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (
      status IN (
        'PENDING',
        'ACTIVE',
        'SUSPENDED',
        'CANCELLED'
      )
    ),

  authorization_source TEXT NOT NULL
    CHECK (
      authorization_source IN (
        'ADMIN_UAT',
        'VERIFIED_PAYMENT'
      )
    ),

  version BIGINT NOT NULL DEFAULT 1
    CHECK (version >= 1),

  starts_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT real_entitlement_validity_check
    CHECK (expires_at > starts_at),

  CONSTRAINT real_entitlement_owner_scope_key
    PRIMARY KEY (user_id, product_scope)
);

CREATE INDEX real_entitlements_status_expiry
  ON public.real_subscription_entitlements
    (status, expires_at DESC);

-- Production service requirements:
--   Only an authenticated authorized ADMIN may transition
--   ADMIN_UAT entitlements.
--   VERIFIED_PAYMENT requires trusted payment evidence.
--   Every transition must increment version atomically.
--   Entitlement mutation and admin audit insertion must
--   commit or roll back together using one database client.
--   No client-supplied entitlement status is authoritative.
--   Suspension, cancellation or version change invalidates
--   grants when checked against the current entitlement.
--
-- The schema alone does not implement those requirements.

-- ============================================================
-- 4. DURABLE REAL ACCESS GRANTS
-- ============================================================

CREATE TABLE public.auth_real_grants (
  id UUID PRIMARY KEY,

  user_id UUID NOT NULL
    REFERENCES public.auth_users(id),

  session_id UUID NOT NULL,

  token_hash TEXT NOT NULL UNIQUE,

  product_scope TEXT NOT NULL DEFAULT 'REAL_INVESTOR'
    CHECK (product_scope = 'REAL_INVESTOR'),

  entitlement_version BIGINT NOT NULL
    CHECK (entitlement_version >= 1),

  password_reauthenticated BOOLEAN NOT NULL
    CHECK (password_reauthenticated = TRUE),

  mfa_verified BOOLEAN NOT NULL
    CHECK (mfa_verified = TRUE),

  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,

  CONSTRAINT auth_real_grant_session_owner_fk
    FOREIGN KEY (session_id, user_id)
    REFERENCES public.auth_sessions(id, user_id),

  CONSTRAINT auth_real_grant_entitlement_owner_fk
    FOREIGN KEY (user_id, product_scope)
    REFERENCES public.real_subscription_entitlements
      (user_id, product_scope),

  CONSTRAINT auth_real_grant_expiry_check
    CHECK (
      expires_at > issued_at
      AND expires_at <= issued_at + INTERVAL '5 minutes'
    ),

  CONSTRAINT auth_real_grant_revocation_check
    CHECK (
      revoked_at IS NULL
      OR revoked_at >= issued_at
    ),

  CONSTRAINT auth_real_grant_token_hash_check
    CHECK (token_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX auth_real_grants_owner_session
  ON public.auth_real_grants
    (user_id, session_id, expires_at DESC);

-- ============================================================
-- 5. REQUIRED APPLICATION SECURITY CONTRACT
-- ============================================================

-- Login:
--   Create a durable session before issuing its bound JWT.
--   Validate session owner, expiry and revocation on requests.
--
-- REAL OTP:
--   Bind challenge to the authenticated session at issuance.
--   Use verified email OR verified phone for REAL step-up.
--   Activate only after accepted delivery evidence.
--   Lock and atomically consume a valid challenge once.
--   Preserve registration verification timestamps.
--
-- REAL grant:
--   Require password reauthentication and consumed OTP.
--   Verify server-authoritative active subscription.
--   Persist a cryptographic hash, never a plaintext token.
--   Return the grant token only after transaction commit.
--   Require explicit token possession on protected requests.
--   Check owner, session, scope, entitlement version,
--   password/MFA evidence, expiry and revocation.
--   Grant expiry must not exceed session expiry.
--
-- Subscription:
--   Revalidate current entitlement on every REAL request.
--   Compare grant.entitlement_version with entitlement.version.
--   Do not authorize from client flags or untrusted claims.
--
-- Practice:
--   Never accept REAL grants as Practice ownership evidence.
--   Never permit Practice access to REAL portfolio data.
--
-- Existing admin_audit_events from migration 013 is reused.
-- No new administrator audit table is created.
--
-- UAT_RELEASE=HOLD
