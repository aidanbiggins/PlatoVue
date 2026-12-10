-- 123: a connected app cannot change permissions or settings.
--
-- Adversarial review, 2026-10-14: the request gate (119/120, 122) admits a
-- connection token to a table by its path, whatever the method. With a
-- consent grant, an admin's token passes is_org_admin, so through the gate a
-- connected app could restrict or free members (member_access, opened by
-- 122) and edit the organization row (its name, the people-names setting)
-- or another member's share links. 119's rule is that an app cannot change
-- who sees what. Here every write a connection token could reach that way is
-- refused by a RESTRICTIVE policy, whatever the other policies allow:
--
--   member_access   insert, update, delete
--   organizations   update, delete
--   report_shares   update (inserting a leader link stays: create_leader_link)
--
-- user_preferences stays writable: save_view writes the caller's own row
-- through merge_user_preferences (security invoker), and the row is theirs.
--
-- Also: a locked filter must be a list of text values. 121 required only an
-- object, and both readers dropped anything else, so a malformed row meant no
-- lock at all; it is now refused at the door.

DO $$
DECLARE t text; c text;
BEGIN
  FOR t, c IN VALUES ('member_access', 'INSERT'), ('member_access', 'UPDATE'), ('member_access', 'DELETE'),
                     ('organizations', 'UPDATE'), ('organizations', 'DELETE'),
                     ('report_shares', 'UPDATE')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_no_app_' || lower(c), t);
    IF c = 'INSERT' THEN
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.jwt_client_id() IS NULL)', t || '_no_app_' || lower(c), t);
    ELSIF c = 'UPDATE' THEN
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.jwt_client_id() IS NULL) WITH CHECK (public.jwt_client_id() IS NULL)', t || '_no_app_' || lower(c), t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (public.jwt_client_id() IS NULL)', t || '_no_app_' || lower(c), t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.member_access_lock_valid(lock jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT lock IS NULL OR (
    jsonb_typeof(lock) = 'object'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_each(lock) AS e(key, value)
       WHERE jsonb_typeof(e.value) <> 'array'
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(e.value) AS x(v) WHERE jsonb_typeof(x.v) <> 'string')
    )
  );
$$;

ALTER TABLE public.member_access DROP CONSTRAINT IF EXISTS member_access_locked_filters_valid;
ALTER TABLE public.member_access ADD CONSTRAINT member_access_locked_filters_valid CHECK (public.member_access_lock_valid(locked_filters));
