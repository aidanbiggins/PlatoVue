-- 118: email the platform super admins whenever a new organization is created
-- (the owner, 2026-10-11: "Whenever a new Organization is created, I want an
-- email to go to the superadmins to call it out.").
--
-- An AFTER INSERT trigger on organizations hands the new id to the
-- org-created-notify edge function through pg_net. pg_net queues the call and
-- sends it after the insert commits, and the trigger swallows every error, so
-- creating an organization can never fail or wait because of this email.
-- org_created_notices is the once-only ledger: the function claims the row
-- before it sends, so a retry never sends a second email.
--
-- Seeding (one-time, NOT in this file because it is a deploy-specific URL):
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/org-created-notify', 'org_created_notify_url');
-- The shared secret is the scheduled sync's (gh_cron_secret / GH_CRON_SECRET).

create table if not exists public.org_created_notices (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  notified_at timestamptz not null default now(),
  resend_ids text[] not null default '{}',
  error text
);

-- Server only: RLS on, no client policies, no client grants.
alter table public.org_created_notices enable row level security;
revoke all on public.org_created_notices from public, anon, authenticated;

create or replace function public.org_created_notify()
returns trigger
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
    select decrypted_secret into url from vault.decrypted_secrets where name = 'org_created_notify_url';
    if secret is null or url is null then
      raise warning 'org_created_notify: vault secrets gh_cron_secret / org_created_notify_url not seeded';
      return new;
    end if;
    perform net.http_post(
      url := url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
      body := jsonb_build_object('organization_id', new.id),
      timeout_milliseconds := 30000
    );
  exception when others then
    raise warning 'org_created_notify failed for organization %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.org_created_notify() from public, anon, authenticated;

drop trigger if exists org_created_notify on public.organizations;
create trigger org_created_notify
  after insert on public.organizations
  for each row execute function public.org_created_notify();
