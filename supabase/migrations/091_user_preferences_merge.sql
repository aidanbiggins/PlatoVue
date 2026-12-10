-- 091: user preferences are merged on the server, and the sidebar
-- arrangement is saved by revision.
--
-- Until now the client read the whole preferences object, merged its keys
-- and wrote the whole object back. Two writers at once (the AI settings and
-- the sidebar arrangement, which both save at page load) could each write
-- back the other's old value. And "the latest arrangement wins" compared
-- device clocks, so a fresh device's default, or a device whose clock runs
-- fast, could overwrite the arrangement the person made elsewhere.
--
-- merge_user_preferences(patch): merges the given keys into the caller's
--   row in one statement (creating it if needed). Other keys are untouched.
-- save_nav_layout(layout, base_rev): stores the arrangement only if the
--   stored one is still at base_rev, as base_rev + 1. Otherwise it stores
--   nothing and returns what is stored, so the device can take it (or, for
--   an edit made just now, save again on top of it). The server orders the
--   saves; no device clock is involved.
--
-- Both run as the caller (SECURITY INVOKER): row-level security (auth.uid()
-- = user_id, migration 016) still decides whose row is touched.

CREATE OR REPLACE FUNCTION public.merge_user_preferences(p_patch jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN RAISE EXCEPTION 'patch must be an object'; END IF;
  INSERT INTO public.user_preferences AS up (user_id, preferences)
  VALUES (uid, p_patch)
  ON CONFLICT (user_id) DO UPDATE SET preferences = up.preferences || EXCLUDED.preferences, updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.save_nav_layout(p_layout jsonb, p_base_rev integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  stored jsonb;
  stored_rev integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  IF p_layout IS NULL OR jsonb_typeof(p_layout) <> 'object' THEN RAISE EXCEPTION 'layout must be an object'; END IF;
  INSERT INTO public.user_preferences (user_id, preferences) VALUES (uid, '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING;
  SELECT preferences -> 'nav_layout' INTO stored FROM public.user_preferences WHERE user_id = uid FOR UPDATE;
  stored_rev := COALESCE((stored ->> 'rev')::integer, 0);
  IF COALESCE(p_base_rev, 0) <> stored_rev THEN
    RETURN jsonb_build_object('saved', false, 'rev', stored_rev, 'layout', stored);
  END IF;
  UPDATE public.user_preferences
  SET preferences = preferences || jsonb_build_object('nav_layout', p_layout || jsonb_build_object('rev', stored_rev + 1)),
      updated_at = now()
  WHERE user_id = uid;
  RETURN jsonb_build_object('saved', true, 'rev', stored_rev + 1);
END;
$$;

-- Signed-in people only; Supabase grants new functions to anon by name, so
-- take that back explicitly (as in 043 and 089).
REVOKE ALL ON FUNCTION public.merge_user_preferences(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_nav_layout(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_user_preferences(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_nav_layout(jsonb, integer) TO authenticated;
