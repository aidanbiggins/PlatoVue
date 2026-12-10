-- 081: the plaintext name column leaves the candidates table.
--
-- Run only after the candidate-names function's migrate_legacy action has
-- moved every remaining name into the encrypted store (scripts/migrate-candidate-names.js
-- loops it until remaining = 0). The guard below refuses to run otherwise.
-- After this migration a Vercel rollback past Release A is not allowed; the
-- emergency reverse is `alter table public.candidates add column name text`.

SET lock_timeout = '3s';

DO $$
DECLARE remaining bigint;
BEGIN
  SELECT count(*) INTO remaining FROM public.candidates WHERE name IS NOT NULL;
  IF remaining > 0 THEN
    RAISE EXCEPTION 'candidates.name still holds % rows: run migrate_legacy to completion first', remaining;
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.null_candidate_names(uuid, text[]);
ALTER TABLE public.candidates DROP COLUMN IF EXISTS name;

NOTIFY pgrst, 'reload schema';
