-- RELEASE-05A6C2A
-- Enforce canonical registered phone uniqueness.
-- No existing account values are modified.
-- Requires separately authorized migration execution.

DO $gatecep$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.auth_users
    WHERE phone_number IS NOT NULL
      AND phone_number !~ '^\+[1-9][0-9]{7,14}$'
  ) THEN
    RAISE EXCEPTION
      'AUTH_PHONE_NONCANONICAL_EXISTING_VALUES';
  END IF;

  IF EXISTS (
    SELECT phone_number
    FROM public.auth_users
    WHERE phone_number IS NOT NULL
    GROUP BY phone_number
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'AUTH_PHONE_EXISTING_DUPLICATES';
  END IF;
END;
$gatecep$;

ALTER TABLE public.auth_users
  ADD CONSTRAINT auth_users_phone_e164_check
  CHECK (
    phone_number IS NULL
    OR phone_number ~ '^\+[1-9][0-9]{7,14}$'
  );

CREATE UNIQUE INDEX auth_users_phone_number_unique
  ON public.auth_users (phone_number)
  WHERE phone_number IS NOT NULL;
