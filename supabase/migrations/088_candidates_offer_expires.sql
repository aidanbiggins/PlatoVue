-- 088: when an outstanding offer lapses (the Outstanding offers table).
-- Read by the Greenhouse backfill from the latest sent offer's expiry custom
-- field (expire_date / expiration_date / offer_expiration_date …). Null means
-- the offer did not record one, not that it never expires.
ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS offer_expires_at date;
COMMENT ON COLUMN public.candidates.offer_expires_at IS
  'Expiry date on the latest sent offer (Greenhouse offer custom field). Null = not recorded.';
NOTIFY pgrst, 'reload schema';
