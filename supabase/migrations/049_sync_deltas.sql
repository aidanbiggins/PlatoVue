-- 049: incremental (delta) refresh for the browser cache
--
-- Today a browser holds a full copy of the org's rows in IndexedDB and throws
-- it away whenever a Greenhouse sync has written anything since, which is
-- every ten minutes. This migration gives the client what it needs to fetch
-- only what changed:
--
--   * `synced_at` on the four data tables, maintained by a trigger, bumped
--     only when a row's content actually changes (an upsert that rewrites a
--     row with identical values does not count, so a full backfill pass does
--     not turn into a full client refetch).
--   * `sync_tombstones`, written by statement-level delete triggers, so the
--     client can drop rows the sync (or a clear) removed.
--   * `server_time()` so the client's "since" mark is server time, never the
--     laptop clock.
--
-- The column add is metadata-only (Postgres 11+ stores a non-volatile default
-- in the catalog; `now()` is STABLE), so existing rows are not rewritten.

-- ============================================
-- 1. synced_at columns
-- ============================================

ALTER TABLE public.requisitions ADD COLUMN IF NOT EXISTS synced_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.candidates   ADD COLUMN IF NOT EXISTS synced_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.events       ADD COLUMN IF NOT EXISTS synced_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.users        ADD COLUMN IF NOT EXISTS synced_at timestamptz NOT NULL DEFAULT now();

-- ============================================
-- 2. touch trigger
-- ============================================

CREATE OR REPLACE FUNCTION public.touch_synced_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.synced_at := now();
    RETURN NEW;
  END IF;
  -- UPDATE (including the DO UPDATE arm of an upsert): only a real change
  -- moves the stamp. Compare everything except the stamp itself and
  -- `updated_at`, which the sync rewrites on every upsert as bookkeeping.
  IF (to_jsonb(NEW) - 'synced_at' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'synced_at' - 'updated_at') THEN
    NEW.synced_at := now();
  ELSE
    NEW.synced_at := OLD.synced_at;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_synced_at() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_touch_synced_at ON public.requisitions;
CREATE TRIGGER trg_touch_synced_at BEFORE INSERT OR UPDATE ON public.requisitions
  FOR EACH ROW EXECUTE FUNCTION public.touch_synced_at();

DROP TRIGGER IF EXISTS trg_touch_synced_at ON public.candidates;
CREATE TRIGGER trg_touch_synced_at BEFORE INSERT OR UPDATE ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.touch_synced_at();

DROP TRIGGER IF EXISTS trg_touch_synced_at ON public.events;
CREATE TRIGGER trg_touch_synced_at BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.touch_synced_at();

DROP TRIGGER IF EXISTS trg_touch_synced_at ON public.users;
CREATE TRIGGER trg_touch_synced_at BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.touch_synced_at();

-- ============================================
-- 3. tombstones
-- ============================================

CREATE TABLE IF NOT EXISTS public.sync_tombstones (
  id              bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  table_name      text NOT NULL,
  row_id          text NOT NULL,
  deleted_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sync_tombstones_org_deleted
  ON public.sync_tombstones (organization_id, deleted_at, id);

-- Statement-level trigger with a transition table: one INSERT ... SELECT per
-- delete statement, however many rows it removed.
-- SECURITY DEFINER: the trigger fires for whoever runs the DELETE, and a
-- signed-in user has no INSERT right on sync_tombstones (nor should they).
CREATE OR REPLACE FUNCTION public.record_sync_tombstones()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  key_col text;
BEGIN
  key_col := CASE TG_TABLE_NAME
    WHEN 'requisitions' THEN 'req_id'
    WHEN 'candidates'   THEN 'candidate_id'
    WHEN 'events'       THEN 'event_id'
    WHEN 'users'        THEN 'user_id'
  END;
  IF key_col IS NULL THEN
    RETURN NULL;
  END IF;
  EXECUTE format(
    'INSERT INTO public.sync_tombstones (organization_id, table_name, row_id)
       SELECT organization_id, %L, %I::text FROM deleted_rows WHERE organization_id IS NOT NULL',
    TG_TABLE_NAME, key_col
  );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.record_sync_tombstones() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_record_sync_tombstones ON public.requisitions;
CREATE TRIGGER trg_record_sync_tombstones AFTER DELETE ON public.requisitions
  REFERENCING OLD TABLE AS deleted_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.record_sync_tombstones();

DROP TRIGGER IF EXISTS trg_record_sync_tombstones ON public.candidates;
CREATE TRIGGER trg_record_sync_tombstones AFTER DELETE ON public.candidates
  REFERENCING OLD TABLE AS deleted_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.record_sync_tombstones();

DROP TRIGGER IF EXISTS trg_record_sync_tombstones ON public.events;
CREATE TRIGGER trg_record_sync_tombstones AFTER DELETE ON public.events
  REFERENCING OLD TABLE AS deleted_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.record_sync_tombstones();

DROP TRIGGER IF EXISTS trg_record_sync_tombstones ON public.users;
CREATE TRIGGER trg_record_sync_tombstones AFTER DELETE ON public.users
  REFERENCING OLD TABLE AS deleted_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.record_sync_tombstones();

-- RLS: members read their org's tombstones; only the triggers (service role /
-- table owner) write them.
ALTER TABLE public.sync_tombstones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sync_tombstones_select ON public.sync_tombstones;
CREATE POLICY sync_tombstones_select ON public.sync_tombstones FOR SELECT
  USING (organization_id IN (SELECT public.user_org_ids()));

REVOKE ALL ON public.sync_tombstones FROM PUBLIC;
REVOKE ALL ON public.sync_tombstones FROM anon;
REVOKE ALL ON public.sync_tombstones FROM authenticated;
GRANT SELECT ON public.sync_tombstones TO authenticated;

-- Tombstones only matter to a cache younger than its 24h reconcile window;
-- keep a week, prune nightly.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-sync-tombstones') THEN
    PERFORM cron.unschedule('prune-sync-tombstones');
  END IF;
  PERFORM cron.schedule(
    'prune-sync-tombstones',
    '17 3 * * *',
    $job$ DELETE FROM public.sync_tombstones WHERE deleted_at < now() - interval '7 days' $job$
  );
END;
$$;

-- ============================================
-- 4. server_time()
-- ============================================

CREATE OR REPLACE FUNCTION public.server_time()
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$ SELECT now() $$;

REVOKE ALL ON FUNCTION public.server_time() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.server_time() TO authenticated;

-- ============================================
-- 5. Indexes for the delta reads (org, synced_at, key)
-- ============================================
-- Built plainly (not CONCURRENTLY) so the migration stays transactional; the
-- events index takes seconds on a few hundred MB and blocks sync writes for
-- that long only.

CREATE INDEX IF NOT EXISTS idx_requisitions_org_synced ON public.requisitions (organization_id, synced_at, req_id);
CREATE INDEX IF NOT EXISTS idx_candidates_org_synced   ON public.candidates   (organization_id, synced_at, candidate_id);
CREATE INDEX IF NOT EXISTS idx_events_org_synced       ON public.events       (organization_id, synced_at, event_id);
CREATE INDEX IF NOT EXISTS idx_users_org_synced        ON public.users        (organization_id, synced_at, user_id);
