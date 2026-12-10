-- Tests for migrations 099 (Harvest v3 shadow tables + parity report) and 100 (explained /
-- excluded parity rows) on a disposable database.
-- Run with: node scripts/test-gh-v3-shadow-parity-db.js
\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;
-- Supabase's default: new tables and functions are granted to anon and authenticated by name.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.role', true), '');
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, service_role, anon;

-- The production shapes the migration touches, reduced to the columns it uses
-- (plus an identity, a CHECK, a NOT NULL default and a trigger to prove the copy).
CREATE TABLE public.organizations (id uuid PRIMARY KEY);
CREATE TABLE public.organization_members (organization_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL, UNIQUE (organization_id, user_id));
CREATE FUNCTION public.is_org_admin(org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid() AND organization_id = org_id AND role = 'admin');
$$;
CREATE TABLE public.gh_sync_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, resource text NOT NULL,
  next_url text, last_activity_after timestamptz, started_at timestamptz, status text NOT NULL DEFAULT 'pending', UNIQUE (organization_id, resource));
CREATE TABLE public.users (
  user_id text PRIMARY KEY, organization_id uuid, name text, role text, email text, recruiter_status text,
  updated_at timestamptz, ats_created_at timestamptz);
CREATE TABLE public.requisitions (
  organization_id uuid, req_id text, req_title text, status text, raw_status text, opened_at timestamptz, closed_at timestamptz,
  recruiter_id text, hiring_manager_id text, business_unit text, cost_center text, "function" text, location_region text NOT NULL DEFAULT 'AMER',
  openings_count integer, first_opening_opened_at timestamptz, req_number text, posted_external_at timestamptz, posted_internal_at timestamptz,
  posting_checked_at timestamptz, raw_data jsonb, synced_at timestamptz);
CREATE UNIQUE INDEX uniq_requisitions_org_req ON public.requisitions (organization_id, req_id);
CREATE TABLE public.candidates (
  candidate_id text PRIMARY KEY, organization_id uuid, ats_candidate_id text, req_id text, current_stage text,
  disposition text CHECK (disposition IN ('Active', 'Hired', 'Rejected', 'Withdrawn', 'Transferred')),
  applied_at timestamptz, rejected_at timestamptz, withdrawn_at timestamptz, transferred_at timestamptz,
  source text, source_type text, sourced_by_id text, is_prospect boolean, raw_status text, rejection_reason text,
  offer_extended_at timestamptz, offer_accepted_at timestamptz, offer_rejected_at timestamptz, offer_expires_at date,
  hired_at timestamptz, planned_start_at timestamptz, offer_base_salary numeric, offer_equity_type text, offer_equity_amount numeric,
  offer_sign_on_bonus boolean, offer_sign_on_bonus_amount numeric, removed_in_ats_at timestamptz, raw_data jsonb,
  synced_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION public.touch_synced_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.synced_at := now(); RETURN NEW; END; $$;
CREATE TRIGGER trg_touch_synced_at BEFORE INSERT OR UPDATE ON public.candidates FOR EACH ROW EXECUTE FUNCTION public.touch_synced_at();
CREATE TABLE public.events (
  id bigint GENERATED ALWAYS AS IDENTITY, organization_id uuid, event_id text NOT NULL, candidate_id text, req_id text,
  event_type text NOT NULL, from_stage text, to_stage text, actor_user_id text, event_at timestamptz NOT NULL, metadata jsonb,
  synced_at timestamptz);
CREATE UNIQUE INDEX uniq_events_org_event ON public.events (organization_id, event_id);
CREATE TABLE public.gh_stage_mapping (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id), job_id text,
  gh_stage_id text NOT NULL, gh_stage_name text NOT NULL, canonical_stage text, confidence text NOT NULL DEFAULT 'unmapped',
  source text NOT NULL DEFAULT 'auto', updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (organization_id, gh_stage_id));
CREATE TABLE public.gh_interview_steps (
  organization_id uuid NOT NULL, gh_interview_id bigint NOT NULL, gh_stage_id bigint NOT NULL, job_id bigint, name text,
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (organization_id, gh_interview_id));
CREATE TABLE public.gh_interview_names (
  organization_id uuid NOT NULL, name text NOT NULL, canonical_stage text, seen_count integer NOT NULL DEFAULT 0,
  override_stage text, override_set boolean NOT NULL DEFAULT false, updated_at timestamptz, PRIMARY KEY (organization_id, name));

\ir ../migrations/099_gh_v3_shadow_parity.sql
-- Rerunnable.
\ir ../migrations/099_gh_v3_shadow_parity.sql
\ir ../migrations/100_gh_v3_parity_explained.sql
\ir ../migrations/100_gh_v3_parity_explained.sql
\ir ../migrations/101_gh_v3_parity_step5.sql
\ir ../migrations/101_gh_v3_parity_step5.sql

-- ---- api_version ------------------------------------------------------------------
INSERT INTO public.organizations VALUES ('10000000-0000-0000-0000-00000000000a'), ('20000000-0000-0000-0000-00000000000b');
INSERT INTO public.gh_sync_state (organization_id, resource, api_version) VALUES ('10000000-0000-0000-0000-00000000000a', 'users', 'v3');
DO $$ BEGIN
  BEGIN
    INSERT INTO public.gh_sync_state (organization_id, resource, api_version) VALUES ('10000000-0000-0000-0000-00000000000a', 'jobs', 'v2');
    RAISE EXCEPTION 'api_version accepted v2';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- ---- shadow tables: structure ------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['requisitions','candidates','events','users','gh_stage_mapping','gh_interview_steps','gh_interview_names'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'gh_shadow_' || t AND relrowsecurity) THEN RAISE EXCEPTION 'gh_shadow_% missing or RLS off', t; END IF;
    IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'gh_shadow_' || t) THEN RAISE EXCEPTION 'gh_shadow_% has a policy', t; END IF;
    IF (SELECT count(*) FROM information_schema.columns WHERE table_name = 'gh_shadow_' || t)
       <> (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t) THEN
      RAISE EXCEPTION 'gh_shadow_% does not copy every column of %', t, t;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.gh_shadow_candidates'::regclass AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'shadow candidates copied the live trigger';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.gh_shadow_events'::regclass AND contype = 'p')
     <> 'PRIMARY KEY (organization_id, event_id)' THEN
    RAISE EXCEPTION 'shadow events primary key is not the upsert target';
  END IF;
END $$;

-- ---- shadow tables: only the service role touches them ------------------------------
SET LOCAL ROLE service_role;
-- The persist code's upserts (onConflict targets) work, identity and CHECKs apply.
INSERT INTO public.gh_shadow_events (organization_id, event_id, candidate_id, event_type, event_at)
VALUES ('10000000-0000-0000-0000-00000000000a', 'gh-evt-1-applied-0', 'gh-app-1', 'STAGE_CHANGE', '2026-09-01')
ON CONFLICT (organization_id, event_id) DO UPDATE SET event_at = excluded.event_at;
INSERT INTO public.gh_shadow_events (organization_id, event_id, candidate_id, event_type, event_at)
VALUES ('10000000-0000-0000-0000-00000000000a', 'gh-evt-1-applied-0', 'gh-app-1', 'STAGE_CHANGE', '2026-09-01')
ON CONFLICT (organization_id, event_id) DO UPDATE SET event_at = excluded.event_at;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.gh_shadow_events) <> 1 THEN RAISE EXCEPTION 'upsert on the shadow PK did not dedupe'; END IF;
  IF (SELECT id FROM public.gh_shadow_events) IS NULL THEN RAISE EXCEPTION 'identity default not copied'; END IF;
  BEGIN
    INSERT INTO public.gh_shadow_candidates (organization_id, candidate_id, disposition) VALUES ('10000000-0000-0000-0000-00000000000a', 'gh-app-x', 'Declined');
    RAISE EXCEPTION 'shadow candidates accepted a disposition the live CHECK refuses';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
DELETE FROM public.gh_shadow_events;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM 1 FROM public.gh_shadow_candidates; RAISE EXCEPTION 'member read a shadow table';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO public.gh_shadow_users (organization_id, user_id) VALUES ('10000000-0000-0000-0000-00000000000a', 'gh-hm-1'); RAISE EXCEPTION 'member wrote a shadow table';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN PERFORM 1 FROM public.gh_shadow_events; RAISE EXCEPTION 'anon read a shadow table';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- ---- parity: fixtures ------------------------------------------------------------------
-- Org A, window from 2026-06-01. Org B's rows must never appear in A's report.
-- The run "started" in 2030 so that only rows stamped later than that count
-- as written by the live sync after the shadow began (candidates stamp now()).
INSERT INTO public.gh_sync_state (organization_id, resource, last_activity_after, started_at, status)
VALUES ('10000000-0000-0000-0000-00000000000a', 'shadow:run', '2026-06-01T00:00:00Z', '2030-01-01T00:00:00Z', 'completed');

INSERT INTO public.users (user_id, organization_id, name, email, recruiter_status, ats_created_at) VALUES
  ('gh-recruiter-1', '10000000-0000-0000-0000-00000000000a', 'Ada', 'ada@x.com', 'active', '2020-01-01'),
  ('gh-recruiter-2', '10000000-0000-0000-0000-00000000000a', 'Bo', 'bo@x.com', 'active', '2020-01-01'),
  ('gh-recruiter-unknown', '10000000-0000-0000-0000-00000000000a', 'Unassigned', null, 'placeholder', null),
  ('gh-hm-7', '10000000-0000-0000-0000-00000000000a', 'Service account', '', 'active', '2026-08-01'),  -- v3 hides service accounts
  ('gh-recruiter-9', '20000000-0000-0000-0000-00000000000b', 'Other', 'o@x.com', 'active', null);
INSERT INTO public.gh_shadow_users (user_id, organization_id, name, email, recruiter_status, ats_created_at) VALUES
  ('gh-recruiter-1', '10000000-0000-0000-0000-00000000000a', 'Ada', 'ada@x.com', 'active', '2020-01-01'),
  ('gh-recruiter-2', '10000000-0000-0000-0000-00000000000a', 'Bo', 'bo@other.com', 'active', '2020-01-01');

INSERT INTO public.requisitions (organization_id, req_id, status, recruiter_id, opened_at, raw_data) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-4', 'Open', 'gh-recruiter-1', '2026-01-01', '{"a":1}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-5', 'Closed', 'gh-recruiter-2', '2025-01-01', null);
INSERT INTO public.gh_shadow_requisitions (organization_id, req_id, status, recruiter_id, opened_at, raw_data) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-4', 'Open', 'gh-recruiter-1', '2026-01-01', '{"a":2}');
-- 6: same two hiring managers, other order. 7: an opening closed and a new one opened after the live row was written.
-- 8: the live sync rewrote it after the shadow started.
INSERT INTO public.requisitions (organization_id, req_id, status, recruiter_id, hiring_manager_id, openings_count, synced_at, raw_data) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-6', 'Closed', 'gh-recruiter-1', 'gh-hm-1', 1, '2026-09-17', '{"hiring_manager_ids": ["gh-hm-1", "gh-hm-2"]}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-7', 'Open', 'gh-recruiter-1', 'gh-hm-1', 1, '2026-09-17',
   '{"openings": [{"opened_at": "2026-05-28T00:17:16.415Z", "closed_at": null}]}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-8', 'Open', 'gh-recruiter-2', 'gh-hm-1', 1, '2030-06-01', null),
  -- 9: no hiring manager, so persist used the recruiter, and the recruiters differ.
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-9', 'Closed', 'gh-recruiter-1', 'gh-recruiter-1', 1, '2026-09-17', '{"hiring_manager_ids": []}'),
  -- 10 (101): live lists one opening; v3 lists it and a newer one, though the live row was stamped after both.
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-10', 'Open', 'gh-recruiter-1', 'gh-hm-1', 1, '2026-09-17',
   '{"openings": [{"id": 61, "opened_at": "2026-06-26T00:00:00Z", "closed_at": null}]}');
INSERT INTO public.gh_shadow_requisitions (organization_id, req_id, status, recruiter_id, hiring_manager_id, openings_count, raw_data) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-6', 'Closed', 'gh-recruiter-1', 'gh-hm-2', 1, '{"hiring_manager_ids": ["gh-hm-2", "gh-hm-1"]}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-7', 'Open', 'gh-recruiter-1', 'gh-hm-1', 2,
   '{"openings": [{"opened_at": "2026-05-28T00:17:16.415Z", "closed_at": "2026-09-21T21:55:09.990Z"}, {"opened_at": "2026-09-21T21:55:10.183Z", "closed_at": null}]}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-8', 'Open', 'gh-recruiter-1', 'gh-hm-1', 1, null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-9', 'Closed', 'gh-recruiter-2', 'gh-recruiter-2', 1, '{"hiring_manager_ids": []}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-job-10', 'Open', 'gh-recruiter-1', 'gh-hm-1', 2,
   '{"openings": [{"id": 61, "opened_at": "2026-06-26T00:00:00Z", "closed_at": "2026-09-14T18:44:47Z"}, {"id": 62, "opened_at": "2026-09-14T18:44:47Z", "closed_at": null}]}');

INSERT INTO public.candidates (organization_id, candidate_id, req_id, current_stage, disposition, applied_at, hired_at, offer_base_salary) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-101', 'gh-job-4', 'SCREEN', 'Rejected', '2026-07-01', null, null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-102', 'gh-job-4', 'HIRED', 'Hired', '2026-02-01', '2026-08-01', 100000),
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-103', 'gh-job-4', 'APPLIED', 'Active', '2026-08-01', null, null),  -- in window, missing from the shadow
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-104', 'gh-job-5', 'APPLIED', 'Rejected', '2024-01-01', null, null); -- out of window
-- 106: a live delta pass moved the first-sent date to a re-issue. 107: v3 lists no offer on it any more.
INSERT INTO public.candidates (organization_id, candidate_id, req_id, current_stage, disposition, applied_at, offer_extended_at, offer_accepted_at, hired_at, raw_data) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-106', 'gh-job-4', 'OFFER', 'Active', '2026-08-01', '2026-09-30', null, null, '{"offer_custom_field_keys": ["compensation"]}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-107', 'gh-job-4', 'APPLIED', 'Transferred', '2026-08-01', '2026-09-01', '2026-09-08T19:27:31Z', '2026-09-08T19:27:31Z', '{"offer_custom_field_keys": ["compensation"]}'),
  -- 108: its stage was filed under the job's old mapping.
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-108', 'gh-job-6', 'HM_SCREEN', 'Rejected', '2026-08-01', null, null, null, null);
INSERT INTO public.gh_shadow_candidates (organization_id, candidate_id, req_id, current_stage, disposition, applied_at, offer_extended_at, offer_accepted_at, hired_at, raw_data) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-106', 'gh-job-4', 'OFFER', 'Active', '2026-08-01', '2026-09-18', null, null, '{"offer_custom_field_keys": ["compensation"]}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-107', 'gh-job-4', 'APPLIED', 'Transferred', '2026-08-01', null, null, null, null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-108', 'gh-job-6', 'APPLIED', 'Rejected', '2026-08-01', null, null, null, null);
INSERT INTO public.gh_shadow_candidates (organization_id, candidate_id, req_id, current_stage, disposition, applied_at, hired_at, offer_base_salary) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-101', 'gh-job-4', 'APPLIED', 'Rejected', '2026-07-01', null, null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-102', 'gh-job-4', 'HIRED', 'Hired', '2026-02-01', '2026-08-01', 100000.00),
  ('10000000-0000-0000-0000-00000000000a', 'gh-app-105', 'gh-job-4', 'APPLIED', 'Active', '2026-09-01', null, null);

INSERT INTO public.events (organization_id, event_id, candidate_id, event_type, to_stage, event_at, metadata) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-offer_extended-1', 'gh-app-102', 'OFFER_EXTENDED', 'OFFER', '2026-07-20', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-int-9', 'gh-app-102', 'INTERVIEW_COMPLETED', 'ONSITE', '2026-07-10', '{"gh_interview_id": 77, "interviewer_ids": ["gh-hm-1","gh-hm-2"]}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-fb-5', 'gh-app-102', 'FEEDBACK_SUBMITTED', 'ONSITE', '2026-07-11', '{"gh_interview_id": 77, "overall_recommendation": "definitely_not"}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-applied-0', 'gh-app-102', 'STAGE_CHANGE', 'APPLIED', '2026-02-01', null),  -- before the window: not "missing"
  ('10000000-0000-0000-0000-00000000000a', 'gh-history-55', 'gh-app-103', 'STAGE_CHANGE', 'APPLIED', '2026-08-01', null),       -- puts gh-app-103 in scope
  -- Missing, unexplained: an interview v3 does not list on a current step. A stage entry where v3 has no interview is explained.
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-int-8', 'gh-app-102', 'INTERVIEW_COMPLETED', 'ONSITE', '2026-07-12', '{"gh_interview_id": 8}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-stage-FINAL', 'gh-app-102', 'STAGE_CHANGE', 'FINAL', '2026-07-12', null),
  -- Missing, explained: its step's stage now files as APPLIED; its step was retired; still "scheduled" after it passed.
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-int-11', 'gh-app-102', 'INTERVIEW_COMPLETED', 'HM_SCREEN', '2026-07-12', '{"gh_interview_id": 601}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-int-12', 'gh-app-102', 'SCREEN_COMPLETED', 'SCREEN', '2026-07-12', '{"gh_interview_id": 999}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-int-13', 'gh-app-102', 'INTERVIEW_SCHEDULED', 'ONSITE', '2026-07-12', null),
  -- Missing, explained: a rejection the application no longer carries; a superseded first-sent date.
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-101-rejected-1', 'gh-app-101', 'REJECTION_SENT', 'REJECTED', '2026-07-05', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-106-offer_extended-1', 'gh-app-106', 'OFFER_EXTENDED', 'OFFER', '2026-09-18', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-106-offer_extended-2', 'gh-app-106', 'OFFER_EXTENDED', 'OFFER', '2026-09-30', null),
  -- Pairs: earliest stage entry kept, completed never downgraded, a real feedback-time difference, one written late.
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-stage-OFFER', 'gh-app-102', 'STAGE_CHANGE', 'OFFER', '2026-07-14', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-int-10', 'gh-app-102', 'INTERVIEW_COMPLETED', 'ONSITE', '2026-07-13', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-fb-7', 'gh-app-102', 'FEEDBACK_SUBMITTED', 'ONSITE', '2026-07-13T10:00:00Z', null);
INSERT INTO public.events (organization_id, event_id, candidate_id, event_type, to_stage, event_at, synced_at) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-fb-6', 'gh-app-102', 'FEEDBACK_SUBMITTED', 'ONSITE', '2026-07-13T09:00:00Z', '2030-06-01');
INSERT INTO public.gh_shadow_events (organization_id, event_id, candidate_id, event_type, to_stage, event_at, metadata) VALUES
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-int-9', 'gh-app-102', 'INTERVIEW_COMPLETED', 'ONSITE', '2026-07-10', '{"gh_interview_id": 77, "interviewer_ids": ["gh-hm-2","gh-hm-1"]}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-fb-5', 'gh-app-102', 'FEEDBACK_SUBMITTED', 'ONSITE', '2026-07-11', '{"gh_interview_id": 77, "overall_recommendation": "no"}'),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-105-applied-1', 'gh-app-105', 'STAGE_CHANGE', 'APPLIED', '2026-09-01', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-106-offer_extended-1', 'gh-app-106', 'OFFER_EXTENDED', 'OFFER', '2026-09-18', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-stage-OFFER', 'gh-app-102', 'STAGE_CHANGE', 'OFFER', '2026-07-16', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-int-10', 'gh-app-102', 'INTERVIEW_SCHEDULED', 'ONSITE', '2026-08-01', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-fb-7', 'gh-app-102', 'FEEDBACK_SUBMITTED', 'ONSITE', '2026-07-13T10:05:00Z', null),
  ('10000000-0000-0000-0000-00000000000a', 'gh-evt-102-fb-6', 'gh-app-102', 'FEEDBACK_SUBMITTED', 'ONSITE', '2026-07-13T09:30:00Z', null);

INSERT INTO public.gh_stage_mapping (organization_id, gh_stage_id, gh_stage_name, job_id, updated_at) VALUES
  ('10000000-0000-0000-0000-00000000000a', '501', 'Phone Screen', '4', '2026-09-24'),
  -- Job 6's filing changed long after any candidate row could have been written (rows stamp now()).
  ('10000000-0000-0000-0000-00000000000a', '601', 'Hiring Manager Review', '6', '2031-01-01');
UPDATE public.gh_stage_mapping SET canonical_stage = 'APPLIED' WHERE gh_stage_id = '601';
UPDATE public.gh_stage_mapping SET canonical_stage = 'ONSITE' WHERE gh_stage_id = '501';
INSERT INTO public.gh_interview_steps (organization_id, gh_interview_id, gh_stage_id, job_id, name) VALUES
  ('10000000-0000-0000-0000-00000000000a', 601, 601, 6, 'Hiring Manager Review'),
  ('10000000-0000-0000-0000-00000000000a', 8, 501, 4, 'Panel');
INSERT INTO public.gh_shadow_gh_stage_mapping (organization_id, gh_stage_id, gh_stage_name, job_id) VALUES
  ('10000000-0000-0000-0000-00000000000a', '501', 'Phone Screen', '4'),
  ('10000000-0000-0000-0000-00000000000a', '9501', 'Phone Screen', '4');
-- Interview steps v1 never listed: one on a stage the live mapping knows (a retired step), one on an unknown stage.
INSERT INTO public.gh_shadow_gh_interview_steps (organization_id, gh_interview_id, gh_stage_id, job_id, name) VALUES
  ('10000000-0000-0000-0000-00000000000a', 900, 501, 4, 'Old screen'),
  ('10000000-0000-0000-0000-00000000000a', 901, 777, 4, 'Mystery');

CREATE TEMP TABLE parity AS SELECT * FROM public.gh_v3_parity('10000000-0000-0000-0000-00000000000a');
GRANT SELECT ON parity TO authenticated, service_role;

CREATE FUNCTION pg_temp.check(p_resource text, p_check text, p_count bigint, p_samples text[] DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM parity WHERE resource = p_resource AND check_name = p_check;
  IF NOT FOUND THEN RAISE EXCEPTION 'no row for %/%', p_resource, p_check; END IF;
  IF r.row_count <> p_count THEN RAISE EXCEPTION '%/%: expected %, got % (%)', p_resource, p_check, p_count, r.row_count, r.sample_ids; END IF;
  IF p_samples IS NOT NULL AND r.sample_ids <> p_samples THEN RAISE EXCEPTION '%/%: samples %', p_resource, p_check, r.sample_ids; END IF;
END $$;

-- ---- parity: expectations ---------------------------------------------------------------
SELECT pg_temp.check('users', 'compared', 2);
SELECT pg_temp.check('users', 'missing_in_shadow', 0);           -- placeholders and other orgs are out of scope
SELECT pg_temp.check('users', 'explained:service_account_hidden_in_v3', 1, '{gh-hm-7}');
SELECT pg_temp.check('users', 'mismatch:email', 1, '{gh-recruiter-2}');
SELECT pg_temp.check('users', 'mismatch:name', 0, '{}');
SELECT pg_temp.check('requisitions', 'missing_in_shadow', 1, '{gh-job-5}');
SELECT pg_temp.check('requisitions', 'mismatch:status', 0);       -- raw_data differences are ignored
SELECT pg_temp.check('requisitions', 'mismatch:hiring_manager_id', 0);
SELECT pg_temp.check('requisitions', 'explained:hiring_manager_order', 1, '{gh-job-6}');
SELECT pg_temp.check('requisitions', 'mismatch:openings_count', 0);
SELECT pg_temp.check('requisitions', 'explained:live_openings_stale', 2, '{gh-job-10,gh-job-7}');
SELECT pg_temp.check('requisitions', 'mismatch:recruiter_id', 1, '{gh-job-9}');
SELECT pg_temp.check('requisitions', 'explained:hiring_manager_follows_recruiter', 1, '{gh-job-9}');
SELECT pg_temp.check('requisitions', 'excluded:live_synced_after_shadow_start', 1, '{gh-job-8}');
SELECT pg_temp.check('requisitions', 'compared', 5);
SELECT pg_temp.check('candidates', 'missing_in_shadow', 1, '{gh-app-103}');  -- 104 is outside the window
SELECT pg_temp.check('candidates', 'extra_in_shadow', 1, '{gh-app-105}');
SELECT pg_temp.check('candidates', 'mismatch:current_stage', 1, '{gh-app-101}');
SELECT pg_temp.check('candidates', 'explained:live_stage_predates_mapping_change', 1, '{gh-app-108}');
SELECT pg_temp.check('candidates', 'mismatch:offer_base_salary', 0);  -- 100000 = 100000.00
SELECT pg_temp.check('candidates', 'mismatch:hired_at', 0);
SELECT pg_temp.check('candidates', 'mismatch:offer_extended_at', 0);
SELECT pg_temp.check('candidates', 'mismatch:offer_accepted_at', 0);
SELECT pg_temp.check('candidates', 'explained:offer_not_listed_by_v3', 1, '{gh-app-107}');
SELECT pg_temp.check('candidates', 'explained:offer_extended_at_moved_by_live_delta', 1, '{gh-app-106}');
SELECT pg_temp.check('events', 'missing_in_shadow', 1, '{gh-evt-102-int-8}');
SELECT pg_temp.check('events', 'missing_in_shadow:INTERVIEW_COMPLETED', 1);
SELECT pg_temp.check('events', 'explained:not_current_in_v3:OFFER_EXTENDED', 2, '{gh-evt-102-offer_extended-1,gh-evt-106-offer_extended-2}');
SELECT pg_temp.check('events', 'explained:not_current_in_v3:REJECTION_SENT', 1, '{gh-evt-101-rejected-1}');
SELECT pg_temp.check('events', 'explained:stage_entry_without_v3_interview:STAGE_CHANGE', 1, '{gh-evt-102-stage-FINAL}');
SELECT pg_temp.check('events', 'explained:interview_stage_no_longer_an_interview_stage:INTERVIEW_COMPLETED', 1, '{gh-evt-102-int-11}');
SELECT pg_temp.check('events', 'explained:interview_on_retired_step:SCREEN_COMPLETED', 1, '{gh-evt-102-int-12}');
SELECT pg_temp.check('events', 'explained:stale_scheduled_in_live:INTERVIEW_SCHEDULED', 1, '{gh-evt-102-int-13}');
SELECT pg_temp.check('events', 'explained:stage_entry_keeps_earliest', 1, '{gh-evt-102-stage-OFFER}');
SELECT pg_temp.check('events', 'explained:live_never_downgrades_completed', 1, '{gh-evt-102-int-10}');
SELECT pg_temp.check('events', 'mismatch:event_type', 0);
SELECT pg_temp.check('events', 'mismatch:event_at', 1, '{gh-evt-102-fb-7}');
SELECT pg_temp.check('events', 'mismatch:event_at:FEEDBACK_SUBMITTED', 1, '{gh-evt-102-fb-7}');
SELECT pg_temp.check('events', 'excluded:live_synced_after_shadow_start', 1, '{gh-evt-102-fb-6}');
SELECT pg_temp.check('events', 'compared', 6);
SELECT pg_temp.check('events', 'extra_in_shadow:STAGE_CHANGE', 1, '{gh-evt-105-applied-1}');
SELECT pg_temp.check('events', 'mismatch:interviewer_ids', 0);    -- same panel, other order
SELECT pg_temp.check('events', 'mismatch:overall_recommendation', 1, '{gh-evt-102-fb-5}');
SELECT pg_temp.check('events', 'mismatch:gh_interview_id', 0);
SELECT pg_temp.check('gh_stage_mapping', 'extra_in_shadow', 1, '{9501}');
SELECT pg_temp.check('gh_interview_steps', 'in_shadow', 2);
SELECT pg_temp.check('gh_interview_steps', 'extra_in_shadow', 1, '{901}');
SELECT pg_temp.check('gh_interview_steps', 'explained:step_v1_did_not_list', 1, '{900}');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM parity WHERE array_length(sample_ids, 1) > 10) THEN RAISE EXCEPTION 'more than 10 samples'; END IF;
  IF EXISTS (SELECT 1 FROM parity WHERE 'gh-recruiter-9' = ANY (sample_ids)) THEN RAISE EXCEPTION 'another org leaked into the report'; END IF;
END $$;

-- An explicit window overrides the stored one: from 2026-07-15 only the September offer pair is in scope.
DO $$ BEGIN
  IF (SELECT row_count FROM public.gh_v3_parity('10000000-0000-0000-0000-00000000000a', '2026-07-15T00:00:00Z')
      WHERE resource = 'events' AND check_name = 'compared') <> 1 THEN
    RAISE EXCEPTION 'p_since did not narrow the event comparison';
  END IF;
END $$;

-- ---- parity: who may call it -------------------------------------------------------------
INSERT INTO public.organization_members VALUES
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a1', 'admin'),
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000b2', 'member');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.gh_v3_parity('10000000-0000-0000-0000-00000000000a')) = 0 THEN RAISE EXCEPTION 'admin got no report'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
DO $$ BEGIN
  BEGIN PERFORM * FROM public.gh_v3_parity('10000000-0000-0000-0000-00000000000a'); RAISE EXCEPTION 'a non-admin member read the report';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.gh_v3_parity('20000000-0000-0000-0000-00000000000b'); RAISE EXCEPTION 'a member read another org';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub', '', true);
DO $$ BEGIN
  BEGIN PERFORM * FROM public.gh_v3_parity('10000000-0000-0000-0000-00000000000a'); RAISE EXCEPTION 'authenticated without a user read the report';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.gh_v3_parity('10000000-0000-0000-0000-00000000000a')) = 0 THEN RAISE EXCEPTION 'service role got no report'; END IF;
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.role', 'anon', true);
DO $$ BEGIN
  BEGIN PERFORM * FROM public.gh_v3_parity('10000000-0000-0000-0000-00000000000a'); RAISE EXCEPTION 'anon ran the parity report';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;


ROLLBACK;
