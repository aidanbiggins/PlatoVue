-- 089: Juicebox connector.
--
-- Each organization's admin connects its own Juicebox account with
-- Juicebox's OAuth sign-in (the Juicebox MCP server at mcp.juicebox.ai:
-- authorization code + PKCE, dynamic client registration, public client).
-- PlatoVue asks only for `analytics:read` and never sees the user's
-- password. The juicebox-integration Edge Function holds the tokens
-- (AES-GCM, the same master key and blob shape as gh_integrations) and
-- pulls weekly outreach totals into sourcing_activity_weekly.
--
-- Tokens and sign-in state are service-role only: RLS is on, there are no
-- client policies and no grants, so no browser session can read them. The function
-- reports connection status itself. The weekly totals are aggregates (no
-- candidate names or profiles), readable by the organization's members.

-- One registered OAuth client per PlatoVue callback URL (dynamic client
-- registration happens once, on the first connect).
CREATE TABLE IF NOT EXISTS juicebox_oauth_clients (
  redirect_uri TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE juicebox_oauth_clients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON juicebox_oauth_clients FROM PUBLIC, anon, authenticated;

-- A sign-in in flight: single use, expires after ten minutes. Juicebox's
-- answer does not connect anything by itself: the callback keeps the code
-- (encrypted) and hands the browser a one-time secret, and only the admin
-- who started the sign-in, signed in to PlatoVue and holding that secret,
-- finishes it. So a Juicebox user who approves someone else's sign-in link
-- connects nothing.
CREATE TABLE IF NOT EXISTS juicebox_oauth_states (
  state TEXT PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- PKCE verifier, encrypted: { ciphertext, iv, version }
  encrypted_verifier JSONB NOT NULL,
  return_to TEXT NOT NULL,
  -- Set when Juicebox answers: SHA-256 of the finishing secret, and the code, encrypted.
  finish_hash TEXT UNIQUE,
  encrypted_code JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE juicebox_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON juicebox_oauth_states FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS juicebox_integrations (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  -- Encrypted { access_token, refresh_token } JSON: { ciphertext, iv, version }
  encrypted_tokens JSONB NOT NULL,
  access_expires_at TIMESTAMPTZ,
  scopes TEXT,
  -- The Juicebox account that granted access, and its plan (from whoami).
  juicebox_email TEXT,
  juicebox_plan TEXT,
  analytics_enabled BOOLEAN,
  -- 'connected' | 'reauth_required' | 'no_analytics' | 'error'
  status TEXT NOT NULL DEFAULT 'connected',
  status_detail TEXT,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  connected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Juicebox asks for a fresh sign-in every 30 days.
  reauth_due_at TIMESTAMPTZ,
  sync_enabled BOOLEAN NOT NULL DEFAULT true,
  -- Set while a sync runs (claimed atomically; a lease of five minutes),
  -- cleared when it ends however it ends.
  last_sync_started_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  last_sync_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE juicebox_integrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON juicebox_integrations FROM PUBLIC, anon, authenticated;

-- Weekly outreach and sourcing totals from a sourcing tool, per week
-- (Monday start), recruiter and how the people were put into outreach.
-- `enrolled_by`: 'recruiter' (a person enrolled them), 'agent_approved'
-- (a sourcing agent enrolled them and a person approved), 'agent_auto'
-- (an agent enrolled them with no person approving). Outreach outcomes
-- are for the people enrolled that week, as of the last sync, so recent
-- weeks keep settling while sequences run.
CREATE TABLE IF NOT EXISTS sourcing_activity_weekly (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source TEXT NOT NULL,                 -- 'juicebox'
  week_start DATE NOT NULL,
  -- The recruiter the work is attributed to: the enrolling person, the
  -- approver of an agent's lead, or (auto-approved agent leads) the owner
  -- of the project the agent works in. '' when none can be named.
  recruiter_key TEXT NOT NULL,          -- the tool's own user id, or ''
  recruiter_email TEXT,
  recruiter_name TEXT,
  enrolled_by TEXT NOT NULL,            -- 'recruiter' | 'agent_approved' | 'agent_auto' | 'n/a'
  contacted INTEGER NOT NULL DEFAULT 0,
  replied INTEGER NOT NULL DEFAULT 0,
  interested INTEGER NOT NULL DEFAULT 0,
  scheduling INTEGER NOT NULL DEFAULT 0,
  meetings_booked INTEGER NOT NULL DEFAULT 0,
  not_interested INTEGER NOT NULL DEFAULT 0,
  no_reply INTEGER NOT NULL DEFAULT 0,
  still_running INTEGER NOT NULL DEFAULT 0,
  bounced INTEGER NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0,
  profiles_viewed INTEGER NOT NULL DEFAULT 0,
  exported INTEGER NOT NULL DEFAULT 0,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, source, week_start, recruiter_key, enrolled_by)
);
CREATE INDEX IF NOT EXISTS idx_sourcing_activity_weekly_org_week ON sourcing_activity_weekly(organization_id, week_start);
ALTER TABLE sourcing_activity_weekly ENABLE ROW LEVEL SECURITY;
-- Take back the default grants first, then grant exactly what is needed.
REVOKE ALL ON sourcing_activity_weekly FROM PUBLIC, anon, authenticated;
GRANT SELECT ON sourcing_activity_weekly TO authenticated;
DROP POLICY IF EXISTS sourcing_activity_weekly_member_read ON sourcing_activity_weekly;
CREATE POLICY sourcing_activity_weekly_member_read ON sourcing_activity_weekly
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));

-- Scheduled pull: every six hours for every connected organization, through
-- the same cron secret the Greenhouse sync uses. The function URL is the
-- Greenhouse one with the function name swapped.
CREATE OR REPLACE FUNCTION public.juicebox_scheduled_sync()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  secret text;
  url text;
BEGIN
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name = 'gh_cron_secret';
  SELECT replace(decrypted_secret, '/greenhouse-backfill', '/juicebox-integration') INTO url FROM vault.decrypted_secrets WHERE name = 'gh_backfill_url';
  IF secret IS NULL OR url IS NULL THEN
    RAISE WARNING 'juicebox_scheduled_sync: vault secrets gh_cron_secret / gh_backfill_url not seeded';
    RETURN;
  END IF;
  FOR r IN SELECT organization_id FROM public.juicebox_integrations WHERE sync_enabled AND status = 'connected' LOOP
    PERFORM net.http_post(
      url := url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
      body := jsonb_build_object('action', 'sync', 'organization_id', r.organization_id, 'scheduled', true),
      timeout_milliseconds := 120000
    );
  END LOOP;
END;
$$;
-- Supabase grants EXECUTE on new functions to anon and authenticated by
-- name, so PUBLIC alone is not enough (as in 043). pg_cron runs it as postgres.
REVOKE ALL ON FUNCTION public.juicebox_scheduled_sync() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'juicebox-scheduled-sync') THEN
    PERFORM cron.unschedule('juicebox-scheduled-sync');
  END IF;
  PERFORM cron.schedule('juicebox-scheduled-sync', '17 */6 * * *', 'select public.juicebox_scheduled_sync()');
END;
$$;
