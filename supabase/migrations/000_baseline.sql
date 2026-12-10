-- 000 Baseline: the four tables migration 001 expects to find.
--
-- PlatoVue's own database was started from an early schema file, so migration
-- 001 adds columns to requisitions, candidates, events and users instead of
-- creating them. On a new Supabase project apply this file first, then 001
-- onward in order. Every later column, index, policy and grant comes from the
-- numbered migrations. Row Level Security is on from the start; the policies
-- arrive in 001.

CREATE TABLE IF NOT EXISTS public.requisitions (
  req_id text PRIMARY KEY,
  req_title text NOT NULL,
  recruiter_id text,
  hiring_manager_id text,
  status text,
  level text,
  function text,
  job_family text,
  business_unit text,
  location_region text,
  location_type text,
  opened_at timestamptz,
  closed_at timestamptz,
  updated_at timestamptz DEFAULT now(),
  raw_data jsonb
);

CREATE TABLE IF NOT EXISTS public.candidates (
  candidate_id text PRIMARY KEY,
  name text,
  req_id text REFERENCES public.requisitions(req_id),
  current_stage text,
  applied_at timestamptz,
  first_contacted_at timestamptz,
  screened_at timestamptz,
  interview_scheduled_at timestamptz,
  interview_completed_at timestamptz,
  offer_extended_at timestamptz,
  offer_accepted_at timestamptz,
  offer_rejected_at timestamptz,
  hired_at timestamptz,
  rejected_at timestamptz,
  withdrawn_at timestamptz,
  disposition text,
  updated_at timestamptz DEFAULT now(),
  raw_data jsonb
);

CREATE TABLE IF NOT EXISTS public.events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id text REFERENCES public.candidates(candidate_id),
  req_id text REFERENCES public.requisitions(req_id),
  event_type text NOT NULL,
  from_stage text,
  to_stage text,
  actor_user_id text,
  event_at timestamptz NOT NULL,
  metadata jsonb
);

CREATE TABLE IF NOT EXISTS public.users (
  user_id text PRIMARY KEY,
  name text,
  role text,
  team text,
  manager_user_id text,
  email text,
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.requisitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
