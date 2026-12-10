CREATE INDEX IF NOT EXISTS idx_events_org_time_id
  ON public.events (organization_id, event_at, event_id);

NOTIFY pgrst, 'reload schema';
