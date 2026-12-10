-- Make events.event_id TEXT to match req_id / candidate_id and the TypeScript
-- Event.event_id: string type. The base table was created with event_id UUID,
-- which works for the CSV path (eventGeneration.ts emits random UUIDv4) but
-- breaks the Greenhouse backfill, which generates deterministic string IDs
-- like "gh-evt-{appId}-{kind}-{ts}" (greenhouseMapping.ts:164) for idempotent
-- re-runs.
--
-- UUID → TEXT is a safe widening cast: existing rows keep their string form,
-- and Postgres recreates the uniq_events_org_event index automatically.
-- No FK in any migration references events.event_id.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'events'
      AND column_name = 'event_id'
      AND data_type = 'uuid'
  ) THEN
    ALTER TABLE public.events ALTER COLUMN event_id TYPE TEXT USING event_id::text;
  END IF;
END $$;
