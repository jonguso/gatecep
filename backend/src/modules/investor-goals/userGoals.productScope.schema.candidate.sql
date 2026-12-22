-- REVIEW CANDIDATE ONLY. Apply separately in an approved local transaction.
-- No default product scope: an ambiguous legacy row must never be classified.
LOCK TABLE public.user_goals IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.user_goals) THEN
    RAISE EXCEPTION 'USER_GOALS_NOT_EMPTY_REQUIRES_SCOPE_REVIEW';
  END IF;

  -- Retain existing column types. Stop if they cannot represent our contract.
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_goals'
      AND column_name = 'target_amount' AND data_type = 'numeric'
      AND (numeric_precision IS NULL OR
        (numeric_scale >= 2 AND numeric_precision - numeric_scale >= 12))
  ) THEN
    RAISE EXCEPTION 'USER_GOAL_AMOUNT_PRECISION_REVIEW_REQUIRED';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_goals'
      AND column_name = 'goal_name'
      AND data_type IN ('character varying', 'text')
      AND (character_maximum_length IS NULL OR character_maximum_length >= 120)
  ) THEN
    RAISE EXCEPTION 'USER_GOAL_NAME_LENGTH_REVIEW_REQUIRED';
  END IF;
END;
$$;

ALTER TABLE public.user_goals
  ADD COLUMN product_scope text NOT NULL,
  ADD COLUMN goal_key text NOT NULL,
  ADD COLUMN goal_revision integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT user_goals_product_scope_check
    CHECK (product_scope IN ('PRACTICE', 'REAL')),
  ADD CONSTRAINT user_goals_goal_key_check
    CHECK (goal_key ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  ADD CONSTRAINT user_goals_goal_revision_check
    CHECK (goal_revision >= 1),
  ADD CONSTRAINT user_goals_goal_name_check
    CHECK (char_length(btrim(goal_name)) BETWEEN 1 AND 120),
  ADD CONSTRAINT user_goals_target_amount_check
    CHECK (target_amount IS NOT NULL AND target_amount > 0
      AND target_amount <= 999999999999.99
      AND target_amount = round(target_amount, 2)),
  ADD CONSTRAINT user_goals_target_date_check
    CHECK (target_date IS NOT NULL
      AND target_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  ADD CONSTRAINT user_goals_owner_scope_key_unique
    UNIQUE (user_id, product_scope, goal_key);
