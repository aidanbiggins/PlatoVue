-- 092: Which sourcing-tool weeks PlatoVue has read.
--
-- sourcing_activity_weekly (089) holds a row only for a week in which
-- someone did something, so a quiet week and a week PlatoVue never read
-- look the same: no rows. A first sync that failed also leaves
-- last_synced_at null. This ledger records every week a sync read,
-- quiet or not, so the app can say 0 for a quiet week and "not synced"
-- for one it never read, and never the other way round.
--
-- The juicebox-integration function writes a week's row once that week's
-- totals are written and pruned, with the same synced_at. `truncated` is
-- true when one of that week's reads (outreach, profiles viewed, searches)
-- hit Juicebox's 100-row cap, so the week may be incomplete. A cap on the
-- team list affects names, not counts, and stays in
-- juicebox_integrations.last_sync_error.
--
-- The function also reads the ledger to decide how far back to sync: a
-- gap in the last 13 weeks re-reads all 13 (weeksToRead in
-- src/shared/juiceboxSync.ts), so weeks read before this migration fill in
-- on the next scheduled run, with no backfill by hand.
--
-- Disconnecting keeps the ledger, as it keeps the weekly totals. Access
-- copies 089: the rows are week keys and flags, readable by the
-- organization's members; only the service role writes.

CREATE TABLE IF NOT EXISTS sourcing_activity_weeks (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source TEXT NOT NULL,                 -- 'juicebox'
  week_start DATE NOT NULL,             -- a Monday, UTC
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  truncated BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id, source, week_start)
);
ALTER TABLE sourcing_activity_weeks ENABLE ROW LEVEL SECURITY;
-- Take back the default grants first, then grant exactly what is needed.
REVOKE ALL ON sourcing_activity_weeks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON sourcing_activity_weeks TO authenticated;
DROP POLICY IF EXISTS sourcing_activity_weeks_member_read ON sourcing_activity_weeks;
CREATE POLICY sourcing_activity_weeks_member_read ON sourcing_activity_weeks
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));
