-- 126: onboarding emails for a new workspace's creator (owner, 2026-10-17:
-- "Welcome + one nudge"). A welcome when the workspace is created, and one
-- reminder 48 hours later only if it is still empty. The onboarding-emails
-- edge function decides and sends (and stays a dry run until
-- ONBOARDING_EMAILS_ENABLED=1 is set on it).
--
-- Same plumbing as 118: an AFTER INSERT trigger posts the new id through
-- pg_net and swallows every error, so creating a workspace never fails or
-- waits on email; an hourly pg_cron job posts the reminder sweep.
-- onboarding_emails is the once-only ledger (one row per workspace and kind).
--
-- Seeding (one-time, NOT in this file because it is a deploy-specific URL):
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/onboarding-emails', 'onboarding_emails_url');
-- The shared secret is the scheduled sync's (gh_cron_secret / GH_CRON_SECRET).

create table if not exists public.onboarding_emails (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('welcome', 'nudge')),
  sent_at timestamptz not null default now(),
  resend_id text,
  error text,
  primary key (organization_id, kind)
);

-- Server only: RLS on, no client policies, no client grants.
alter table public.onboarding_emails enable row level security;
revoke all on public.onboarding_emails from public, anon, authenticated;

create or replace function public.onboarding_emails_post(payload jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  secret text;
  url text;
begin
  begin
    select decrypted_secret into secret from vault.decrypted_secrets where name = 'gh_cron_secret';
    select decrypted_secret into url from vault.decrypted_secrets where name = 'onboarding_emails_url';
    if secret is null or url is null then
      raise warning 'onboarding_emails: vault secrets gh_cron_secret / onboarding_emails_url not seeded';
      return;
    end if;
    perform net.http_post(
      url := url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
      body := payload,
      timeout_milliseconds := 30000
    );
  exception when others then
    raise warning 'onboarding_emails post failed: %', sqlerrm;
  end;
end;
$$;

revoke all on function public.onboarding_emails_post(jsonb) from public, anon, authenticated;

create or replace function public.onboarding_welcome_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.onboarding_emails_post(jsonb_build_object('kind', 'welcome', 'organization_id', new.id));
  return new;
exception when others then
  raise warning 'onboarding_welcome_trigger failed for organization %: %', new.id, sqlerrm;
  return new;
end;
$$;

revoke all on function public.onboarding_welcome_trigger() from public, anon, authenticated;

drop trigger if exists onboarding_welcome on public.organizations;
create trigger onboarding_welcome
  after insert on public.organizations
  for each row execute function public.onboarding_welcome_trigger();

do $$
begin
  perform cron.unschedule('onboarding-nudge-sweep') where exists (select 1 from cron.job where jobname = 'onboarding-nudge-sweep');
  perform cron.schedule('onboarding-nudge-sweep', '17 * * * *', $cron$select public.onboarding_emails_post('{"kind":"nudge_sweep"}'::jsonb)$cron$);
end;
$$;
