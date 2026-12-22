-- 134: Mark done is saved to the account, not the browser.
--
-- Command Center's Mark done (and Undo) lived only in this browser's
-- localStorage, keyed by a data version that changes with every sync, and
-- sign-out wiped it: a done action came back after sign-out, on another
-- device, and after the next Greenhouse sync. Here each member keeps their own
-- action states per organization. The browser keeps a copy as a fast cache
-- (services/actionStateCache.ts) and writes through services/actionStateStore.ts.
--
--   user_action_states  one row per member, organization and action id:
--                       OPEN, DONE or DISMISSED. Undo writes OPEN (the row is
--                       kept), so a member's set never empties again once used.
--
-- A member reads and writes only their own rows, only in an organization they
-- belong to (is_org_member, which also holds a connection token to the
-- organizations its user granted it, 119). A connected app (a token carrying
-- client_id) cannot write here at all, the way 123 closes member_access: a
-- RESTRICTIVE policy, whatever the other policies allow. No delete: nothing in
-- the app deletes a state. anon gets nothing.
--
-- Action ids carry no names: a hash of owner, req and action type
-- (types/actionTypes.ts generateActionId), plus ':<stage>:<hash>' for a pace
-- action and ':<stage>' for its base key.

BEGIN;

CREATE TABLE IF NOT EXISTS public.user_action_states (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action_id text NOT NULL CHECK (char_length(action_id) BETWEEN 1 AND 200),
  status text NOT NULL CHECK (status IN ('OPEN', 'DONE', 'DISMISSED')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, action_id)
);

ALTER TABLE public.user_action_states ENABLE ROW LEVEL SECURITY;

-- Own rows, in an organization the member belongs to.
DROP POLICY IF EXISTS user_action_states_own_read ON public.user_action_states;
CREATE POLICY user_action_states_own_read ON public.user_action_states
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id));

DROP POLICY IF EXISTS user_action_states_own_insert ON public.user_action_states;
CREATE POLICY user_action_states_own_insert ON public.user_action_states
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id));

DROP POLICY IF EXISTS user_action_states_own_update ON public.user_action_states;
CREATE POLICY user_action_states_own_update ON public.user_action_states
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id))
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.is_org_member(organization_id));

-- A connected app cannot write (123's pattern).
DROP POLICY IF EXISTS user_action_states_no_app_insert ON public.user_action_states;
CREATE POLICY user_action_states_no_app_insert ON public.user_action_states
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.jwt_client_id() IS NULL);

DROP POLICY IF EXISTS user_action_states_no_app_update ON public.user_action_states;
CREATE POLICY user_action_states_no_app_update ON public.user_action_states
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.jwt_client_id() IS NULL)
  WITH CHECK (public.jwt_client_id() IS NULL);

-- Supabase grants new tables to anon and authenticated by default: take it
-- all back, then give members only what the policies above use.
REVOKE ALL ON public.user_action_states FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_action_states TO authenticated;

COMMIT;
