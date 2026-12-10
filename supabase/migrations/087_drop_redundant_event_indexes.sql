-- 087: two events indexes duplicated by wider ones (Disk IO budget warning,
-- 2026-09-24). Every sync writes every index, and on a 1 GB instance each
-- extra index also crowds the cache.
--   idx_events_org_event_at (organization_id, event_at)
--     is a prefix of idx_events_org_time_id (organization_id, event_at, event_id).
--   idx_events_org (organization_id)
--     is a prefix of uniq_events_org_event, idx_events_org_synced and idx_events_org_time_id.
-- idx_events_req_id stays: events.req_id cascades from requisitions.
-- CONCURRENTLY, so run each statement on its own (not inside a transaction).
DROP INDEX CONCURRENTLY IF EXISTS public.idx_events_org_event_at;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_events_org;
