-- Tests for migration 134 (user_action_states) on a disposable database.
-- Run with: node scripts/test-user-action-states-db.js
--
-- No outer transaction: the migration is one BEGIN/COMMIT of its own, as it
-- is applied in production. The database is thrown away after the run.
\set ON_ERROR_STOP on

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;

-- One setting drives both the user (sub) and the connected app (client_id), as in production.
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT USAGE ON SCHEMA public TO authenticated, anon;
-- Supabase's default: new tables and functions are granted to anon and authenticated by name.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;

-- The production shapes the migration touches, reduced to the columns it uses.
CREATE TABLE public.organizations (id uuid PRIMARY KEY);
CREATE TABLE public.organization_members (organization_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL, PRIMARY KEY (organization_id, user_id));
CREATE TABLE public.mcp_client_organizations (user_id uuid NOT NULL, client_id text NOT NULL, organization_id uuid NOT NULL);

-- The helpers exactly as migration 119 defines them.
CREATE FUNCTION public.jwt_client_id()
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(btrim(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id'), '');
$$;
GRANT EXECUTE ON FUNCTION public.jwt_client_id() TO PUBLIC;
CREATE FUNCTION public.delegated_org_allowed(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.jwt_client_id() IS NULL
      OR EXISTS (
        SELECT 1 FROM public.mcp_client_organizations c
         WHERE c.user_id = auth.uid()
           AND c.client_id = public.jwt_client_id()
           AND c.organization_id = org_id
      );
$$;
CREATE FUNCTION public.is_org_member(org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
     WHERE user_id = auth.uid()
       AND organization_id = org_id
  ) AND public.delegated_org_allowed(org_id);
$$;

-- Org A: two members (1, 2). Org B: one member (3). Member 1 granted a connection ('claude-app') org A.
INSERT INTO public.organizations VALUES ('10000000-0000-0000-0000-00000000000a'), ('10000000-0000-0000-0000-00000000000b');
INSERT INTO auth.users VALUES
  ('20000000-0000-0000-0000-000000000001'), ('20000000-0000-0000-0000-000000000002'), ('20000000-0000-0000-0000-000000000003');
INSERT INTO public.organization_members VALUES
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'member'),
  ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', 'admin'),
  ('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-000000000003', 'admin');
INSERT INTO public.mcp_client_organizations VALUES
  ('20000000-0000-0000-0000-000000000001', 'claude-app', '10000000-0000-0000-0000-00000000000a');

\ir ../migrations/134_user_action_states.sql

-- The migration ran as one transaction and left nothing open.
DO $$ BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE tablename = 'user_action_states') <> 5 THEN
    RAISE EXCEPTION 'expected 5 policies on user_action_states';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.user_action_states'::regclass) THEN
    RAISE EXCEPTION 'RLS is off on user_action_states';
  END IF;
  IF has_table_privilege('anon', 'public.user_action_states', 'SELECT') OR has_table_privilege('anon', 'public.user_action_states', 'INSERT') THEN
    RAISE EXCEPTION 'anon holds a privilege on user_action_states';
  END IF;
  IF has_table_privilege('authenticated', 'public.user_action_states', 'DELETE') OR has_table_privilege('authenticated', 'public.user_action_states', 'TRUNCATE') THEN
    RAISE EXCEPTION 'authenticated can delete from user_action_states';
  END IF;
END $$;

-- ---- Member 1 of A writes and reads their own rows -----------------------------
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000001","role":"authenticated"}';
DO $$ DECLARE n int; s text; BEGIN
  -- The client's upsert: insert, then the same key again (Undo writes OPEN).
  INSERT INTO public.user_action_states (organization_id, user_id, action_id, status, updated_at)
    VALUES ('10000000-0000-0000-0000-00000000000a', auth.uid(), 'action_abc', 'DONE', '2026-12-21T10:00:00Z'),
           ('10000000-0000-0000-0000-00000000000a', auth.uid(), 'action_pace:SCREEN:h1', 'DONE', '2026-12-21T10:00:00Z'),
           ('10000000-0000-0000-0000-00000000000a', auth.uid(), 'action_pace:SCREEN', 'DONE', '2026-12-21T10:00:00Z')
    ON CONFLICT (organization_id, user_id, action_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at;
  INSERT INTO public.user_action_states (organization_id, user_id, action_id, status, updated_at)
    VALUES ('10000000-0000-0000-0000-00000000000a', auth.uid(), 'action_abc', 'OPEN', '2026-12-21T10:01:00Z')
    ON CONFLICT (organization_id, user_id, action_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at;
  SELECT status INTO s FROM public.user_action_states WHERE action_id = 'action_abc';
  IF s <> 'OPEN' THEN RAISE EXCEPTION 'Undo did not reopen the row: %', s; END IF;
  SELECT count(*) INTO n FROM public.user_action_states;
  IF n <> 3 THEN RAISE EXCEPTION 'member reads % own rows, expected 3', n; END IF;

  -- An unknown status is refused.
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', auth.uid(), 'action_bad', 'BOGUS');
    RAISE EXCEPTION 'unknown status accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Not as another member, and not in an organization they do not belong to.
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', 'action_x', 'DONE');
    RAISE EXCEPTION 'member wrote a row as another member';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000b', auth.uid(), 'action_x', 'DONE');
    RAISE EXCEPTION 'member wrote a row into another organization';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Nobody deletes, not even their own row.
  BEGIN
    DELETE FROM public.user_action_states WHERE action_id = 'action_abc';
    RAISE EXCEPTION 'member deleted a row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- Member 2 of A has a row of their own (written as themselves).
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}';
INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
  VALUES ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', 'action_m2', 'DONE');

-- ---- Another member of the same organization (an admin, even) cannot read or write member 1's rows
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.user_action_states;
  IF n <> 1 THEN RAISE EXCEPTION 'member 2 reads % rows, expected only their own 1', n; END IF;
  SELECT count(*) INTO n FROM public.user_action_states WHERE user_id = '20000000-0000-0000-0000-000000000001';
  IF n <> 0 THEN RAISE EXCEPTION 'member 2 reads member 1''s rows'; END IF;
  UPDATE public.user_action_states SET status = 'DISMISSED' WHERE user_id = '20000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'member 2 updated % of member 1''s rows', n; END IF;
  -- Moving their own row onto member 1 is refused too.
  BEGIN
    UPDATE public.user_action_states SET user_id = '20000000-0000-0000-0000-000000000001' WHERE action_id = 'action_m2';
    RAISE EXCEPTION 'member 2 moved a row onto member 1';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'action_abc', 'DONE')
      ON CONFLICT (organization_id, user_id, action_id) DO UPDATE SET status = excluded.status;
    RAISE EXCEPTION 'member 2 upserted a row of member 1';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- ---- A member of another organization reads nothing and writes nothing in A ----
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000003","role":"authenticated"}';
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.user_action_states;
  IF n <> 0 THEN RAISE EXCEPTION 'outsider reads % rows', n; END IF;
  UPDATE public.user_action_states SET status = 'DISMISSED';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'outsider updated % rows', n; END IF;
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', auth.uid(), 'action_y', 'DONE');
    RAISE EXCEPTION 'outsider wrote into another organization';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- ---- A connection token (client_id), granted org A by member 1, cannot write ---
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000001","role":"authenticated","client_id":"claude-app"}';
DO $$ DECLARE n int; BEGIN
  -- Membership holds for the token (the grant is on record), so the refusal below is 134's own.
  IF NOT public.is_org_member('10000000-0000-0000-0000-00000000000a') THEN RAISE EXCEPTION 'fixture: token not granted org A'; END IF;
  SELECT count(*) INTO n FROM public.user_action_states;
  IF n <> 3 THEN RAISE EXCEPTION 'token reads % rows of its user, expected 3', n; END IF;
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', auth.uid(), 'action_app', 'DONE');
    RAISE EXCEPTION 'connection token inserted a row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', auth.uid(), 'action_abc', 'DONE')
      ON CONFLICT (organization_id, user_id, action_id) DO UPDATE SET status = excluded.status;
    RAISE EXCEPTION 'connection token upserted a row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.user_action_states SET status = 'DISMISSED';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'connection token updated % rows', n; END IF;
END $$;
RESET ROLE;

-- ---- anon: nothing --------------------------------------------------------------
SET ROLE anon;
SET request.jwt.claims = '{"role":"anon"}';
DO $$ DECLARE n int; BEGIN
  BEGIN
    SELECT count(*) INTO n FROM public.user_action_states;
    RAISE EXCEPTION 'anon read the table';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'action_anon', 'DONE');
    RAISE EXCEPTION 'anon wrote a row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- ---- Signed in with no user: nothing ---------------------------------------------
SET ROLE authenticated;
SET request.jwt.claims = '';
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.user_action_states;
  IF n <> 0 THEN RAISE EXCEPTION 'no user reads % rows', n; END IF;
  BEGIN
    INSERT INTO public.user_action_states (organization_id, user_id, action_id, status)
      VALUES ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'action_none', 'DONE');
    RAISE EXCEPTION 'no user wrote a row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- ---- Nothing above changed member 1's rows ----------------------------------------
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.user_action_states
   WHERE user_id = '20000000-0000-0000-0000-000000000001'
     AND ((action_id = 'action_abc' AND status = 'OPEN') OR (action_id LIKE 'action_pace%' AND status = 'DONE'));
  IF n <> 3 THEN RAISE EXCEPTION 'member 1''s rows changed (% as written)', n; END IF;
  SELECT count(*) INTO n FROM public.user_action_states;
  IF n <> 4 THEN RAISE EXCEPTION 'table holds % rows, expected 4', n; END IF;
  -- Removing the member's organization removes their states with it.
  DELETE FROM public.organizations WHERE id = '10000000-0000-0000-0000-00000000000a';
  SELECT count(*) INTO n FROM public.user_action_states;
  IF n <> 0 THEN RAISE EXCEPTION 'states outlived their organization (% rows)', n; END IF;
END $$;

\echo 'user_action_states tests passed'
