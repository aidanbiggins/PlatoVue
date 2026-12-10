ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS offer_sign_on_bonus_currency text;
COMMENT ON COLUMN public.candidates.offer_sign_on_bonus_currency IS 'Currency unit recorded on the bonus field itself. Null means unknown; never inherited from salary.';
NOTIFY pgrst, 'reload schema';
