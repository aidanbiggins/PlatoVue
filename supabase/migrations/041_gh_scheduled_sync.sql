-- 041: scheduled Greenhouse sync.
--
-- Until now the sync only ran while a browser (or an operator loop) invoked
-- the greenhouse-backfill function in 25s chunks. This schedules a
-- server-side invocation every 10 minutes for every connected org, so
-- "Updated today" stays true without anyone opening the app. Each
-- invocation continues the pass in flight or starts a delta cycle; the
-- function itself decides what to pull.
--
-- Seeding (one-time, NOT in this file because the values are secrets):
--   select vault.create_secret('<random 48 chars>', 'gh_cron_secret');
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/greenhouse-backfill', 'gh_backfill_url');
--   supabase secrets set GH_CRON_SECRET=<same random value>
-- Rotate by updating both.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.gh_scheduled_sync()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  secret text;
  url text;
begin
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'gh_cron_secret';
  select decrypted_secret into url from vault.decrypted_secrets where name = 'gh_backfill_url';
  if secret is null or url is null then
    raise warning 'gh_scheduled_sync: vault secrets gh_cron_secret / gh_backfill_url not seeded';
    return;
  end if;

  for r in select organization_id from public.gh_integrations where sync_enabled loop
    perform net.http_post(
      url := url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
      body := jsonb_build_object('organization_id', r.organization_id, 'scheduled', true),
      timeout_milliseconds := 60000
    );
  end loop;
end;
$$;

revoke all on function public.gh_scheduled_sync() from public;

-- Idempotent schedule: unschedule any previous job with this name first.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'gh-scheduled-sync') then
    perform cron.unschedule('gh-scheduled-sync');
  end if;
  perform cron.schedule('gh-scheduled-sync', '*/10 * * * *', 'select public.gh_scheduled_sync()');
end;
$$;
