-- GateCEP authentication identity extension.
-- Existing account IDs, hashes, roles and statuses remain unchanged.
-- No administrator identity update in this migration.

ALTER TABLE public.auth_users
  ADD COLUMN IF NOT EXISTS first_name TEXT;

ALTER TABLE public.auth_users
  ADD COLUMN IF NOT EXISTS last_name TEXT;

ALTER TABLE public.auth_users
  ADD COLUMN IF NOT EXISTS phone_number TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.auth_users
    WHERE NULLIF(BTRIM(username), '') IS NULL
       OR NULLIF(BTRIM(email), '') IS NULL
  ) THEN
    RAISE EXCEPTION
      'AUTH_CANONICAL_IDENTITY_EMPTY';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.auth_users
    GROUP BY LOWER(BTRIM(username))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'AUTH_USERNAME_CANONICAL_COLLISION';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.auth_users
    GROUP BY LOWER(BTRIM(email))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'AUTH_EMAIL_CANONICAL_COLLISION';
  END IF;
END
$$;

CREATE UNIQUE INDEX
  auth_users_username_canonical_unique
ON public.auth_users (
  LOWER(BTRIM(username))
);

CREATE UNIQUE INDEX
  auth_users_email_canonical_unique
ON public.auth_users (
  LOWER(BTRIM(email))
);