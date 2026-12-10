-- 074: give a live share link's refresh the time its corrected read needs.
--
-- Migration 073 allowed 150 s. A live Leader link now reads every
-- application and event on the leader's open roles at any age (the counts
-- the page prints are "how many people this role ever reviewed"), which on a
-- large scope is tens of thousands of applications and events and can take two minutes
-- on a busy disk. The function's own budget is 220 s; the caller must outlast
-- it, or a refresh that actually succeeded is recorded as a timeout.

create or replace function public.refresh_live_shares()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  secret text;
  url text;
begin
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'gh_cron_secret';
  select decrypted_secret into url from vault.decrypted_secrets where name = 'gh_backfill_url';
  if secret is null or url is null then
    raise warning 'refresh_live_shares: vault secrets gh_cron_secret / gh_backfill_url not seeded';
    return;
  end if;
  if not exists (
    select 1 from public.report_shares
    where kind = 'leader-view' and payload->>'mode' = 'live' and revoked_at is null and expires_at > now()
  ) then
    return;
  end if;
  perform net.http_post(
    url := replace(url, 'greenhouse-backfill', 'report-share'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
    body := jsonb_build_object('refresh', true),
    timeout_milliseconds := 240000
  );
end;
$$;
revoke all on function public.refresh_live_shares() from public;
