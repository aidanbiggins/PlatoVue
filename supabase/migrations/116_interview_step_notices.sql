-- 116: interview steps that need an admin's answer, and the email that asks
-- (docs/interview-steps-2026-10-11.md, S2 and S5).
--
-- interview_step_events      one row per interview record or scorecard that
--                            names its step (kit = lower(btrim(name, E' \t\r\n' || chr(160))), the
--                            app's normalizeKitName). Keyed by event, so
--                            folding a re-synced row again changes nothing.
--                            Holds no candidate data: the step, its kind, its
--                            stage, its date.
-- interview_step_ledger_state the fold's watermark per org: (synced_at,
--                            event_id), read through idx_events_org_synced, so
--                            each run reads only rows synced since the last.
--                            caught_up_at is set once a fold reaches the end;
--                            nothing is emailed before that.
-- interview_steps_needing_answer(org)
--                            the steps with scorecards in the org's data
--                            window, no answer in the org's mapping, and
--                            either never booked in the window or most of
--                            their scorecards carrying no interview stage.
--                            The app's list (interviewStepInventory) uses
--                            the same rule over the rows it loaded.
-- interview_step_email_prefs each admin's pacing: immediate (the default: one
--                            email as soon as steps are found), daily, weekly
--                            or off. An admin reads and writes only their own.
-- interview_step_emails /    what was sent to whom; each step goes to each
-- interview_step_emailed     admin once.
--
-- The interview-steps-notify function (scheduled in 117, after a dry run is
-- approved) folds, finds the steps and sends through Resend.

create table if not exists public.interview_step_events (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event_id text not null,
  kit text not null,
  label text not null,
  is_card boolean not null,
  stage text,
  event_at timestamptz not null,
  primary key (organization_id, event_id)
);
create index if not exists idx_interview_step_events_org_at on public.interview_step_events (organization_id, event_at);

create table if not exists public.interview_step_ledger_state (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  synced_at timestamptz,
  event_id text,
  caught_up_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.interview_step_email_prefs (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  pacing text not null default 'immediate' check (pacing in ('immediate', 'daily', 'weekly', 'off')),
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create table if not exists public.interview_step_emails (
  id bigserial primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kits text[] not null,
  resend_id text,
  sent_at timestamptz not null default now()
);
create index if not exists idx_interview_step_emails_user on public.interview_step_emails (organization_id, user_id, sent_at desc);

create table if not exists public.interview_step_emailed (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kit text not null,
  email_id bigint not null references public.interview_step_emails(id) on delete cascade,
  primary key (organization_id, user_id, kit)
);

alter table public.interview_step_events enable row level security;
alter table public.interview_step_ledger_state enable row level security;
alter table public.interview_step_email_prefs enable row level security;
alter table public.interview_step_emails enable row level security;
alter table public.interview_step_emailed enable row level security;

-- An admin reads and sets only their own pacing, only in an org they administer.
drop policy if exists interview_step_email_prefs_own_read on public.interview_step_email_prefs;
create policy interview_step_email_prefs_own_read on public.interview_step_email_prefs
  for select to authenticated using (user_id = auth.uid() and public.is_org_admin(organization_id));
drop policy if exists interview_step_email_prefs_own_insert on public.interview_step_email_prefs;
create policy interview_step_email_prefs_own_insert on public.interview_step_email_prefs
  for insert to authenticated with check (user_id = auth.uid() and public.is_org_admin(organization_id));
drop policy if exists interview_step_email_prefs_own_update on public.interview_step_email_prefs;
create policy interview_step_email_prefs_own_update on public.interview_step_email_prefs
  for update to authenticated using (user_id = auth.uid() and public.is_org_admin(organization_id))
  with check (user_id = auth.uid() and public.is_org_admin(organization_id));
grant select, insert, update on public.interview_step_email_prefs to authenticated;

-- What was sent: the recipient reads their own.
drop policy if exists interview_step_emails_own_read on public.interview_step_emails;
create policy interview_step_emails_own_read on public.interview_step_emails
  for select to authenticated using (user_id = auth.uid() and public.is_org_admin(organization_id));
grant select on public.interview_step_emails to authenticated;
-- The watermark and the per-step send log are the job's alone (no policies).

/**
 * Fold the next rows synced since the watermark: up to p_limit events in
 * (synced_at, event_id) order; the interview records and scorecards among
 * them that name a step are kept. Returns how many rows were read; fewer
 * than p_limit means the org is caught up (caught_up_at is set).
 */
create or replace function public.interview_steps_fold(p_org uuid, p_limit int default 20000)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  wm_at timestamptz;
  wm_id text;
  n int;
begin
  select synced_at, event_id into wm_at, wm_id from public.interview_step_ledger_state where organization_id = p_org;

  with batch as materialized (
    select e.event_id, e.event_type, e.to_stage, e.event_at, e.synced_at, e.metadata ->> 'interview_name' as name
    from public.events e
    where e.organization_id = p_org
      and (wm_at is null or (e.synced_at, e.event_id) > (wm_at, wm_id))
    order by e.synced_at, e.event_id
    limit p_limit
  ),
  last_row as (
    select synced_at, event_id from batch order by synced_at desc, event_id desc limit 1
  ),
  up as (
    insert into public.interview_step_events as x (organization_id, event_id, kit, label, is_card, stage, event_at)
    select p_org, event_id, lower(btrim(name, E' \t\r\n' || chr(160))), btrim(name, E' \t\r\n' || chr(160)), event_type = 'FEEDBACK_SUBMITTED',
      case when to_stage in ('SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL') then to_stage
           when event_type = 'SCREEN_COMPLETED' then 'SCREEN' end,
      event_at
    from batch
    where event_type in ('FEEDBACK_SUBMITTED', 'SCREEN_COMPLETED', 'INTERVIEW_COMPLETED', 'INTERVIEW_SCHEDULED')
      and name is not null and btrim(name, E' \t\r\n' || chr(160)) <> ''
    on conflict (organization_id, event_id) do update set
      kit = excluded.kit, label = excluded.label, is_card = excluded.is_card, stage = excluded.stage, event_at = excluded.event_at
    returning 1
  ),
  st as (
    insert into public.interview_step_ledger_state as s (organization_id, synced_at, event_id, updated_at)
    select p_org, synced_at, event_id, now() from last_row
    on conflict (organization_id) do update set synced_at = excluded.synced_at, event_id = excluded.event_id, updated_at = now()
    returning 1
  )
  select count(*) into n from batch;

  if n < p_limit then
    insert into public.interview_step_ledger_state as s (organization_id, caught_up_at, updated_at)
    values (p_org, now(), now())
    on conflict (organization_id) do update set caught_up_at = now(), updated_at = now();
  end if;
  return n;
end;
$$;

revoke all on function public.interview_steps_fold(uuid, int) from public, anon, authenticated;
grant execute on function public.interview_steps_fold(uuid, int) to service_role;

/**
 * The steps that need an admin's answer, over the org's data window
 * (config.dataWindowDays; unset loads everything): scorecards in the window,
 * no answer in config.interviewSteps, and never booked in the window or most
 * scorecards with no interview stage. greenhouse_stage is the stage Greenhouse
 * places the step at most often (null when none).
 */
create or replace function public.interview_steps_needing_answer(p_org uuid)
returns table (kit text, label text, cards int, cards_without_stage int, bookings int, greenhouse_stage text, last_seen timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  with cfg as (
    select coalesce(s.config -> 'interviewSteps', '{}'::jsonb) as steps,
           case when jsonb_typeof(s.config -> 'dataWindowDays') = 'number'
                then now() - make_interval(days => (s.config ->> 'dataWindowDays')::int) end as since
    from (select 1) one
    left join public.organization_settings s on s.organization_id = p_org
  ),
  rows as (
    select x.* from public.interview_step_events x, cfg
    where x.organization_id = p_org and (cfg.since is null or x.event_at >= cfg.since)
  ),
  per_kit as (
    select kit,
      (array_agg(label order by event_at desc))[1] as label,
      count(*) filter (where is_card)::int as cards,
      count(*) filter (where is_card and stage is null)::int as cards_without_stage,
      count(*) filter (where not is_card)::int as bookings,
      mode() within group (order by stage) filter (where stage is not null) as greenhouse_stage,
      max(event_at) as last_seen
    from rows
    group by kit
  )
  select p.kit, p.label, p.cards, p.cards_without_stage, p.bookings, p.greenhouse_stage, p.last_seen
  from per_kit p, cfg
  where p.cards > 0
    and not (cfg.steps ? p.kit)
    and (p.bookings = 0 or p.cards_without_stage * 2 > p.cards)
  order by p.cards desc, p.label;
$$;

revoke all on function public.interview_steps_needing_answer(uuid) from public, anon, authenticated;
grant execute on function public.interview_steps_needing_answer(uuid) to service_role;
