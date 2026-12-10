-- 095: Goals per person; the team goal is their sum.
--
-- 094 stored one weekly target per measure for the whole team. Goals are set
-- per person (a recruiter's screens, a sourcer's outreach), and the team's
-- goal is the sum of its people's, so a Recruiters filter can show the
-- selected people's goal instead of hiding it.
--
-- A revision is still one save over whole weeks with a label: its header is
-- the six team_goal_versions rows (targets left null from 095 on; the page
-- reads targets only from person_goal_targets), and each person's targets
-- are rows here under the same revision number. A person with no row under
-- the revision in force has no goal; a revision with no person rows clears
-- every goal from its first week.
--
-- A null target means "no goal set", never 0.
--
-- Access copies 094: RLS on; the organization's members read; no client
-- INSERT, UPDATE or DELETE. Admins (and super admins) write only through
-- save_person_goals, under 094's per-organization lock and stale-revision
-- check (40001), so one revision number sequence covers both tables.

CREATE TABLE IF NOT EXISTS public.person_goal_targets (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision > 0),
  -- public.users.user_id (text: ATS user ids).
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 200),
  measure text NOT NULL CHECK (measure IN ('outreach', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires')),
  weekly_target numeric CHECK (weekly_target BETWEEN 0 AND 100000),
  weekly_weighted_target numeric CHECK (weekly_weighted_target BETWEEN 0 AND 100000),
  PRIMARY KEY (organization_id, revision, user_id, measure),
  CONSTRAINT person_goal_targets_outreach_unweighted CHECK (measure <> 'outreach' OR weekly_weighted_target IS NULL),
  CONSTRAINT person_goal_targets_revision FOREIGN KEY (organization_id, revision, measure)
    REFERENCES public.team_goal_versions (organization_id, revision, measure) ON DELETE CASCADE
);
ALTER TABLE public.person_goal_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.person_goal_targets FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.person_goal_targets TO authenticated;
DROP POLICY IF EXISTS person_goal_targets_member_read ON public.person_goal_targets;
CREATE POLICY person_goal_targets_member_read ON public.person_goal_targets
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));

-- Save a revision of everyone's goals, only when the caller saw the current
-- revision (p_expected_revision; 0 when none). p_goals is an object keyed by
-- user id, each value an object keyed by measure, each
-- { "weekly_target": number|null, "weekly_weighted_target": number|null }.
-- A person with every target null is stored as no rows. Returns the new
-- revision.
CREATE OR REPLACE FUNCTION public.save_person_goals(
  p_org uuid,
  p_expected_revision bigint,
  p_effective_from date,
  p_effective_to date,
  p_label text,
  p_goals jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  measures constant text[] := ARRAY['outreach', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires'];
  current_revision bigint;
  person text;
  person_goals jsonb;
  m text;
  goal jsonb;
  raw_value jsonb;
  weighted_value jsonb;
  clean_label text := nullif(btrim(coalesce(p_label, '')), '');
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_org_admin(p_org) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Organization administrator required' USING ERRCODE = '42501';
  END IF;
  IF p_expected_revision IS NULL OR p_expected_revision < 0 OR p_effective_from IS NULL
    OR p_goals IS NULL OR jsonb_typeof(p_goals) <> 'object'
    OR (clean_label IS NOT NULL AND length(clean_label) > 40)
    OR (SELECT count(*) FROM jsonb_object_keys(p_goals)) > 5000 THEN
    RAISE EXCEPTION 'Invalid goals' USING ERRCODE = '22023';
  END IF;
  FOR person, person_goals IN SELECT key, value FROM jsonb_each(p_goals) LOOP
    IF length(person) NOT BETWEEN 1 AND 200 OR jsonb_typeof(person_goals) <> 'object' THEN
      RAISE EXCEPTION 'Invalid goals for a person' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(person_goals) AS k(key) WHERE k.key <> ALL (measures)) THEN
      RAISE EXCEPTION 'Unknown goal measure' USING ERRCODE = '22023';
    END IF;
    FOREACH m IN ARRAY measures LOOP
      goal := person_goals -> m;
      CONTINUE WHEN goal IS NULL OR jsonb_typeof(goal) = 'null';
      raw_value := goal -> 'weekly_target';
      weighted_value := goal -> 'weekly_weighted_target';
      IF jsonb_typeof(goal) <> 'object'
        OR coalesce(jsonb_typeof(raw_value), 'null') NOT IN ('number', 'null')
        OR coalesce(jsonb_typeof(weighted_value), 'null') NOT IN ('number', 'null')
        OR (m = 'outreach' AND coalesce(jsonb_typeof(weighted_value), 'null') <> 'null') THEN
        RAISE EXCEPTION 'Invalid goal for %', m USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text || ':team_goals', 0));
  SELECT coalesce(max(revision), 0) INTO current_revision FROM public.team_goal_versions WHERE organization_id = p_org;
  IF current_revision <> p_expected_revision THEN
    RAISE EXCEPTION 'Goals changed; reload before saving' USING ERRCODE = '40001';
  END IF;

  -- The revision's header: its weeks and label; the team targets are the people's sum.
  INSERT INTO public.team_goal_versions (
    organization_id, revision, measure, weekly_target, weekly_weighted_target,
    effective_from, effective_to, label, updated_by
  )
  SELECT p_org, current_revision + 1, m.measure, NULL, NULL, p_effective_from, p_effective_to, clean_label, auth.uid()
  FROM unnest(measures) AS m(measure);

  INSERT INTO public.person_goal_targets (organization_id, revision, user_id, measure, weekly_target, weekly_weighted_target)
  SELECT p_org, current_revision + 1, p.key, m.measure,
    (p.value -> m.measure ->> 'weekly_target')::numeric,
    CASE WHEN m.measure = 'outreach' THEN NULL ELSE (p.value -> m.measure ->> 'weekly_weighted_target')::numeric END
  FROM jsonb_each(p_goals) AS p(key, value)
  CROSS JOIN unnest(measures) AS m(measure)
  WHERE (p.value -> m.measure ->> 'weekly_target') IS NOT NULL
     OR (m.measure <> 'outreach' AND (p.value -> m.measure ->> 'weekly_weighted_target') IS NOT NULL);

  RETURN current_revision + 1;
END;
$$;
REVOKE ALL ON FUNCTION public.save_person_goals(uuid, bigint, date, date, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_person_goals(uuid, bigint, date, date, text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
