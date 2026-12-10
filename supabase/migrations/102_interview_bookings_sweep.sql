-- 102: the cancelled-bookings sweep reads only still-booked interviews.
--
-- greenhouse-backfill now asks Greenhouse, once an hour, about every interview
-- still booked here (events.event_type = 'INTERVIEW_SCHEDULED', not yet
-- marked cancelled) and marks the ones Greenhouse deleted or skipped
-- (supabase/functions/_shared/greenhouseInterviewBookings.ts). The sweep
-- pages those rows by event_id, 50 at a time. Without an index each page
-- walks the org's whole events index (uniq_events_org_event) and filters
-- event_type per row; a large org holds tens of thousands of interview events and a few hundred booked ones. This partial index holds the booked rows only (a few hundred
-- entries), so each page is a short range scan and a sync write that is not
-- a booking never touches it.
--
-- No data changes here: the repair of existing rows is the sweep itself,
-- run by an operator first as a dry run (docs/integrations/greenhouse.md,
-- "Cancelled interview bookings"), and it needs Greenhouse's answer, which
-- SQL cannot ask for.
--
-- Built plainly (not CONCURRENTLY) so the migration stays transactional, as
-- 078 did: one pass over events and an index of a few hundred entries.
-- Idempotent. Not applied automatically.

CREATE INDEX IF NOT EXISTS idx_events_org_booked_interviews
  ON public.events (organization_id, event_id)
  WHERE event_type = 'INTERVIEW_SCHEDULED';

NOTIFY pgrst, 'reload schema';
