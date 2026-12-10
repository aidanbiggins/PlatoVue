-- 117: run interview-steps-notify every ten minutes, a few minutes after the
-- Greenhouse sync (041 runs on the tens), so a step found in a sync is asked
-- about within minutes (the owner: "1 email immediately"; each admin can
-- slow it to daily or weekly, or turn it off, in Settings › Interview steps).
--
-- Applied only after the owner approved a dry run of the first send
-- (docs/interview-steps-2026-10-11.md, S5).
--
-- Seeding (one-time, NOT in this file because it is a deploy-specific URL):
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/interview-steps-notify', 'interview_steps_notify_url');
-- The shared secret is the scheduled sync's (gh_cron_secret / GH_CRON_SECRET).

create or replace function public.interview_steps_scheduled_notify()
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
  select decrypted_secret into url from vault.decrypted_secrets where name = 'interview_steps_notify_url';
  if secret is null or url is null then
    raise warning 'interview_steps_scheduled_notify: vault secrets gh_cron_secret / interview_steps_notify_url not seeded';
    return;
  end if;
  perform net.http_post(
    url := url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$$;

revoke all on function public.interview_steps_scheduled_notify() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'interview-steps-notify') then
    perform cron.unschedule('interview-steps-notify');
  end if;
  perform cron.schedule('interview-steps-notify', '4-54/10 * * * *', 'select public.interview_steps_scheduled_notify()');
end;
$$;
