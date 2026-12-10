-- 070: equity and sign-on bonus terms on the offer.
--
-- Feeds the Offers page's Equity and Sign-on bonus sections. Values come
-- from the ATS offer form: custom fields chosen per tenant in
-- gh_integrations.field_mapping (offer_equity_type, offer_equity_amount,
-- offer_sign_on_bonus, offer_sign_on_bonus_amount), or the fields named
-- like them when no rule is set. Taken from the latest offer on the
-- application, like offer_base_salary. Null means the offer form did not
-- record the term; never a default.

ALTER TABLE public.candidates
  ADD COLUMN IF NOT EXISTS offer_equity_type text,
  ADD COLUMN IF NOT EXISTS offer_equity_amount numeric,
  ADD COLUMN IF NOT EXISTS offer_sign_on_bonus boolean,
  ADD COLUMN IF NOT EXISTS offer_sign_on_bonus_amount numeric;

COMMENT ON COLUMN public.candidates.offer_equity_type IS 'Equity election label on the latest offer, as the ATS records it (e.g. "New Hire (Non-Executive)", "No Equity"). Null = not recorded.';
COMMENT ON COLUMN public.candidates.offer_equity_amount IS 'Equity amount on the latest offer, in the unit the ATS field holds. Null = not recorded.';
COMMENT ON COLUMN public.candidates.offer_sign_on_bonus IS 'Whether the latest offer included a sign-on bonus. Null = not recorded.';
COMMENT ON COLUMN public.candidates.offer_sign_on_bonus_amount IS 'Sign-on bonus amount on the latest offer. Null = not recorded.';

NOTIFY pgrst, 'reload schema';
