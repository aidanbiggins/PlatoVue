-- 073: keep live share links warm.
--
-- A live Leader view link serves the rows cached on its report_shares row;
-- rebuilding that cache reads a leader's whole scope and takes tens of
-- seconds on a busy database, which no reader should wait for. So a
-- scheduled job asks the report-share function to refresh every live link
-- that is still in use, a few minutes after each Greenhouse sync tick, and
-- an open always finds a warm cache.
--
-- Reuses the vault secrets migration 041 seeded (gh_cron_secret, and the
-- backfill URL with the function name swapped), so nothing new to seed.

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
    timeout_milliseconds := 150000
  );
end;
$$;
revoke all on function public.refresh_live_shares() from public;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'refresh-live-shares') then
    perform cron.unschedule('refresh-live-shares');
  end if;
  -- Three minutes after each sync tick, so the rows it just wrote are what the links show.
  perform cron.schedule('refresh-live-shares', '3-59/10 * * * *', 'select public.refresh_live_shares()');
end;
$$;
