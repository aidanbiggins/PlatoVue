-- 094: Team goals for the Productivity page.
--
-- An admin enters one weekly target per measure for the whole team
-- (outreach, screens, HM screens, full loops, offers, hires), and optionally
-- a weekly weighted target for every measure but outreach (outreach has no
-- role, so no complexity weight). A save is a revision: all six measures,
-- over whole weeks [effective_from (a Monday), effective_to (a Sunday) or
-- open-ended], with an optional label ("Q4 2026"). The goal in force on a
-- day, for a measure, is the highest revision whose span covers that day,
-- so a new period, a change from next Monday, a typo fix with the same
-- start and "clear from this week" (a revision with every target null) are
-- all the same kind of save, and every earlier revision is kept.
--
-- A null target means "no goal set", never 0.
--
-- Not in organization_settings.config: any member can write that object, a
-- save replaces the whole object (two admins at once lose one edit), it
-- keeps no history, and recruiterGoals there feeds the metrics cache key.
--
-- Access copies 069 and 089: RLS on; the organization's members read; no
-- client INSERT, UPDATE or DELETE. Admins (and super admins) write only
-- through save_team_goals, which takes a per-organization lock and rejects
-- a save made from a stale revision (40001), so two admins never overwrite
-- each other unseen.

CREATE TABLE IF NOT EXISTS public.team_goal_versions (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision > 0),
  measure text NOT NULL CHECK (measure IN ('outreach', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires')),
  -- Per week; null = no goal set.
  weekly_target numeric CHECK (weekly_target BETWEEN 0 AND 100000),
  -- Per week, in weighted units; null = no weighted goal set.
  weekly_weighted_target numeric CHECK (weekly_weighted_target BETWEEN 0 AND 100000),
  effective_from date NOT NULL CHECK (
    extract(isodow FROM effective_from) = 1 AND effective_from BETWEEN date '2000-01-01' AND date '2200-12-31'
  ),
  effective_to date CHECK (
    effective_to IS NULL OR (
      extract(isodow FROM effective_to) = 7 AND effective_to BETWEEN date '2000-01-01' AND date '2200-12-31'
    )
  ),
  label text CHECK (label IS NULL OR length(label) BETWEEN 1 AND 40),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, revision, measure),
  CONSTRAINT team_goal_versions_span CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT team_goal_versions_outreach_unweighted CHECK (measure <> 'outreach' OR weekly_weighted_target IS NULL)
);
ALTER TABLE public.team_goal_versions ENABLE ROW LEVEL SECURITY;
-- Take back the default grants first, then grant exactly what is needed.
REVOKE ALL ON public.team_goal_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.team_goal_versions TO authenticated;
DROP POLICY IF EXISTS team_goal_versions_member_read ON public.team_goal_versions;
CREATE POLICY team_goal_versions_member_read ON public.team_goal_versions
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));

-- Save a revision: all six measures at the current revision + 1, only when
-- the caller saw the current revision (p_expected_revision; 0 when none).
-- p_goals is an object keyed by measure, each value
-- { "weekly_target": number|null, "weekly_weighted_target": number|null };
-- a missing measure or key is null. Returns the new revision.
CREATE OR REPLACE FUNCTION public.save_team_goals(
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
    OR (clean_label IS NOT NULL AND length(clean_label) > 40) THEN
    RAISE EXCEPTION 'Invalid goals' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_goals) AS k(key) WHERE k.key <> ALL (measures)) THEN
    RAISE EXCEPTION 'Unknown goal measure' USING ERRCODE = '22023';
  END IF;
  FOREACH m IN ARRAY measures LOOP
    goal := p_goals -> m;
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

  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text || ':team_goals', 0));
  SELECT coalesce(max(revision), 0) INTO current_revision FROM public.team_goal_versions WHERE organization_id = p_org;
  IF current_revision <> p_expected_revision THEN
    RAISE EXCEPTION 'Goals changed; reload before saving' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.team_goal_versions (
    organization_id, revision, measure, weekly_target, weekly_weighted_target,
    effective_from, effective_to, label, updated_by
  )
  SELECT
    p_org, current_revision + 1, m.measure,
    (p_goals -> m.measure ->> 'weekly_target')::numeric,
    (p_goals -> m.measure ->> 'weekly_weighted_target')::numeric,
    p_effective_from, p_effective_to, clean_label, auth.uid()
  FROM unnest(measures) AS m(measure);

  RETURN current_revision + 1;
END;
$$;
-- Supabase grants EXECUTE on new functions to anon and authenticated by
-- name, so PUBLIC alone is not enough (as in 089 and 091). Signed-in people
-- call it; the function itself admits only admins.
REVOKE ALL ON FUNCTION public.save_team_goals(uuid, bigint, date, date, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_team_goals(uuid, bigint, date, date, text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
