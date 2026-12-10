-- 090: refresh_live_shares() is for pg_cron only.
--
-- 073/074 revoked it FROM PUBLIC, but Supabase grants EXECUTE on new public
-- functions to anon and authenticated by name, so anyone holding the public
-- anon key could call it through PostgREST. It is SECURITY DEFINER and posts
-- a cron-authenticated rebuild of every live share: called in a loop, it
-- stacks rebuilds, the load that took the database down on 2026-09-17.
-- pg_cron runs it as postgres, so nothing else changes (same fix as 043 and
-- 089).
REVOKE ALL ON FUNCTION public.refresh_live_shares() FROM PUBLIC, anon, authenticated;
