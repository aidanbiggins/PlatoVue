-- 132: Interview recordings connector (BrightHire or Metaview).
--
-- An organization's admin connects one interview-recording tool through
-- that tool's own MCP server and OAuth sign-in (authorization code + PKCE,
-- dynamic client registration, public client), the way 089 connects
-- Juicebox. The interview-recordings-integration Edge Function holds the
-- tokens (AES-GCM, the same master key and blob shape as 089) and pulls one
-- row per recorded call into interview_recordings.
--
-- What is stored is the call's facts only: when it started, how long the
-- recording ran, the stage label, the requisition number, the interviewers
-- (as PlatoVue user ids) and which Greenhouse interview it matched. Never a
-- candidate's name, a transcript, notes, summaries or scorecard text.
--
-- Tokens and sign-in state are service-role only (RLS on, no policies, all
-- grants revoked). Recording rows are readable by the organization's members.

CREATE TABLE IF NOT EXISTS interview_recording_oauth_clients (
  provider TEXT NOT NULL,               -- 'brighthire' | 'metaview'
  redirect_uri TEXT NOT NULL,
  client_id TEXT NOT NULL,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (provider, redirect_uri)
);
ALTER TABLE interview_recording_oauth_clients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON interview_recording_oauth_clients FROM PUBLIC, anon, authenticated;

-- A sign-in in flight: single use, ten minutes. The callback connects
-- nothing by itself: it keeps the code (encrypted) and hands the browser a
-- one-time secret; only the admin who started the sign-in, holding that
-- secret, finishes it (089's handshake).
CREATE TABLE IF NOT EXISTS interview_recording_oauth_states (
  state TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  encrypted_verifier JSONB NOT NULL,
  return_to TEXT NOT NULL,
  finish_hash TEXT UNIQUE,
  encrypted_code JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE interview_recording_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON interview_recording_oauth_states FROM PUBLIC, anon, authenticated;

-- One connected tool per organization.
CREATE TABLE IF NOT EXISTS interview_recording_integrations (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,               -- 'brighthire' | 'metaview'
  -- Encrypted { access_token, refresh_token } JSON: { ciphertext, iv, version }
  encrypted_tokens JSONB NOT NULL,
  access_expires_at TIMESTAMPTZ,
  scopes TEXT,
  -- The endpoints found at sign-in (the token and revocation endpoints can
  -- sit on another host than the MCP server), and the registered client.
  token_endpoint TEXT NOT NULL,
  revocation_endpoint TEXT,
  client_id TEXT NOT NULL,
  -- The account that granted access: what it can see is what syncs.
  account_label TEXT,
  account_is_admin BOOLEAN,
  -- 'connected' | 'reauth_required' | 'error' (the last sync failed; the
  -- scheduler keeps trying, and a complete sync sets 'connected' again)
  status TEXT NOT NULL DEFAULT 'connected',
  -- A fixed category on 'error' (tool_error, unreadable_reply, lookup_failed,
  -- http_<status>, ...), the sync's counts on 'connected'. Never text a tool
  -- sent.
  status_detail TEXT,
  -- Set by a sign-in whose earlier grant could not be revoked (the tool
  -- names no revocation endpoint, refused, or did not answer): that grant is
  -- still live at the tool. Apart from status_detail so no sync overwrites
  -- it; carried over by later sign-ins; gone with the row on disconnect.
  previous_grant_unrevoked_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  connected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  sync_enabled BOOLEAN NOT NULL DEFAULT true,
  -- Lease: set while a sync runs (claimed atomically, five minutes), cleared however it ends.
  last_sync_started_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  -- The failed sync's category (as status_detail on 'error'); null once a sync completes.
  last_sync_error TEXT,
  -- The earliest call start the last full read covered.
  synced_from TIMESTAMPTZ,
  -- Where the next re-read of an already covered history window ends (the
  -- rotation, oldest last); null starts it over at the recent range.
  history_cursor TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- A draft of this migration applied by hand before the column existed.
ALTER TABLE interview_recording_integrations ADD COLUMN IF NOT EXISTS previous_grant_unrevoked_at TIMESTAMPTZ;
ALTER TABLE interview_recording_integrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON interview_recording_integrations FROM PUBLIC, anon, authenticated;

-- One row per recorded call the connected account can see.
CREATE TABLE IF NOT EXISTS interview_recordings (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  recording_id TEXT NOT NULL,           -- the tool's own call id
  started_at TIMESTAMPTZ NOT NULL,      -- when the recording started
  duration_seconds INTEGER,             -- the recording's length; null while processing or unknown
  stage_label TEXT,                     -- the tool's interview stage name
  req_number TEXT,                      -- the requisition number the tool carries (Greenhouse req id)
  req_id TEXT,                          -- PlatoVue's requisition, when req_number resolves
  call_type TEXT,                       -- e.g. TEAMS_NOTETAKER, ZOOM
  interviewer_user_ids TEXT[] NOT NULL DEFAULT '{}',  -- PlatoVue gh-hm-* ids matched by name or email
  interviewer_count INTEGER NOT NULL DEFAULT 0,       -- interviewers the tool listed (matched or not)
  -- 'matched' | 'ambiguous' | 'no_booking' | 'no_req'
  match_status TEXT NOT NULL,
  matched_event_id TEXT,                -- the Greenhouse interview event (gh-evt-...-int-...)
  matched_candidate_id TEXT,            -- its application (gh-app-...)
  booked_started_at TIMESTAMPTZ,
  booked_ended_at TIMESTAMPTZ,
  recording_url TEXT,                   -- opens the call in the tool (the viewer's own access applies)
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, provider, recording_id)
);
CREATE INDEX IF NOT EXISTS idx_interview_recordings_org_started ON interview_recordings(organization_id, started_at);
CREATE INDEX IF NOT EXISTS idx_interview_recordings_org_event ON interview_recordings(organization_id, matched_event_id);
ALTER TABLE interview_recordings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON interview_recordings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON interview_recordings TO authenticated;
DROP POLICY IF EXISTS interview_recordings_member_read ON interview_recordings;
CREATE POLICY interview_recordings_member_read ON interview_recordings
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL AND organization_id IN (SELECT public.user_org_ids()));

-- Replace every recording that started in [p_from, p_to) in one
-- transaction, so a reader never sees half a sync, and a call the tool
-- deleted or anonymized leaves PlatoVue when its window is next read. What
-- holds (src/shared/interviewRecordingsSync.ts planSync): every sync re-reads
-- the last 30 days; older windows are read again one a day once the 180 days
-- are covered, so the whole range is re-read about every 11 days; rows that
-- started more than 180 days ago are deleted on every write; a new sign-in
-- clears all of the organization's rows.
--
-- Bound to the connection the sync started on: the integration row with this
-- provider and connected_at is locked first, and a disconnect or a new
-- sign-in since then raises connection_changed and writes nothing. The lock
-- also holds a disconnect (or a new sign-in) until this write is done, so
-- the rows it then deletes include these.
DROP FUNCTION IF EXISTS public.replace_interview_recordings_window(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, JSONB);
CREATE OR REPLACE FUNCTION public.replace_interview_recordings_window(
  p_organization_id UUID,
  p_provider TEXT,
  p_connected_at TIMESTAMPTZ,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_synced_at TIMESTAMPTZ,
  p_rows JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  written INTEGER;
BEGIN
  IF p_organization_id IS NULL OR p_provider IS NULL OR p_connected_at IS NULL OR p_from IS NULL OR p_to IS NULL OR p_synced_at IS NULL THEN
    RAISE EXCEPTION 'replace_interview_recordings_window: organization, provider, connection, window and synced_at are required';
  END IF;
  IF jsonb_typeof(COALESCE(p_rows, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'replace_interview_recordings_window: p_rows must be an array';
  END IF;

  PERFORM 1 FROM interview_recording_integrations
  WHERE organization_id = p_organization_id AND provider = p_provider AND connected_at = p_connected_at
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connection_changed';
  END IF;

  -- The window's rows (whichever tool wrote them), and anything older than
  -- the 180 days kept (HISTORY_DAYS).
  DELETE FROM interview_recordings
  WHERE organization_id = p_organization_id
    AND ((started_at >= p_from AND started_at < p_to) OR started_at < NOW() - INTERVAL '180 days');

  INSERT INTO interview_recordings (
    organization_id, provider, recording_id, started_at, duration_seconds, stage_label, req_number, req_id,
    call_type, interviewer_user_ids, interviewer_count, match_status, matched_event_id, matched_candidate_id,
    booked_started_at, booked_ended_at, recording_url, synced_at
  )
  SELECT
    p_organization_id, p_provider, r.recording_id, r.started_at, r.duration_seconds, r.stage_label, r.req_number, r.req_id,
    r.call_type, COALESCE(r.interviewer_user_ids, '{}'), COALESCE(r.interviewer_count, 0), r.match_status,
    r.matched_event_id, r.matched_candidate_id, r.booked_started_at, r.booked_ended_at, r.recording_url, p_synced_at
  FROM jsonb_to_recordset(COALESCE(p_rows, '[]'::jsonb)) AS r(
    recording_id TEXT, started_at TIMESTAMPTZ, duration_seconds INTEGER, stage_label TEXT, req_number TEXT, req_id TEXT,
    call_type TEXT, interviewer_user_ids TEXT[], interviewer_count INTEGER, match_status TEXT, matched_event_id TEXT,
    matched_candidate_id TEXT, booked_started_at TIMESTAMPTZ, booked_ended_at TIMESTAMPTZ, recording_url TEXT
  )
  WHERE r.started_at >= p_from AND r.started_at < p_to AND r.started_at >= NOW() - INTERVAL '180 days'
  ON CONFLICT (organization_id, provider, recording_id) DO UPDATE SET
    started_at = EXCLUDED.started_at, duration_seconds = EXCLUDED.duration_seconds, stage_label = EXCLUDED.stage_label,
    req_number = EXCLUDED.req_number, req_id = EXCLUDED.req_id, call_type = EXCLUDED.call_type,
    interviewer_user_ids = EXCLUDED.interviewer_user_ids, interviewer_count = EXCLUDED.interviewer_count,
    match_status = EXCLUDED.match_status, matched_event_id = EXCLUDED.matched_event_id,
    matched_candidate_id = EXCLUDED.matched_candidate_id, booked_started_at = EXCLUDED.booked_started_at,
    booked_ended_at = EXCLUDED.booked_ended_at, recording_url = EXCLUDED.recording_url, synced_at = EXCLUDED.synced_at;
  GET DIAGNOSTICS written = ROW_COUNT;
  RETURN written;
END;
$$;
REVOKE ALL ON FUNCTION public.replace_interview_recordings_window(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_interview_recordings_window(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, JSONB) TO service_role;

-- Scheduled pull: every three hours for every connected, live organization
-- (status 'error' too: a failed sync is tried again; only a spent sign-in,
-- 'reauth_required', waits for the admin), through the same cron secret and
-- URL the Greenhouse sync uses (089, 108).
CREATE OR REPLACE FUNCTION public.interview_recordings_scheduled_sync()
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
  SELECT replace(decrypted_secret, '/greenhouse-backfill', '/interview-recordings-integration') INTO url FROM vault.decrypted_secrets WHERE name = 'gh_backfill_url';
  IF secret IS NULL OR url IS NULL THEN
    RAISE WARNING 'interview_recordings_scheduled_sync: vault secrets gh_cron_secret / gh_backfill_url not seeded';
    RETURN;
  END IF;
  FOR r IN
    SELECT i.organization_id
    FROM public.interview_recording_integrations i
    JOIN public.organizations o ON o.id = i.organization_id AND o.deleted_at IS NULL
    WHERE i.sync_enabled AND i.status IN ('connected', 'error')
  LOOP
    PERFORM net.http_post(
      url := url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
      body := jsonb_build_object('action', 'sync', 'organization_id', r.organization_id, 'scheduled', true),
      timeout_milliseconds := 120000
    );
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.interview_recordings_scheduled_sync() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'interview-recordings-scheduled-sync') THEN
    PERFORM cron.unschedule('interview-recordings-scheduled-sync');
  END IF;
  PERFORM cron.schedule('interview-recordings-scheduled-sync', '41 */3 * * *', 'SELECT public.interview_recordings_scheduled_sync()');
END $$;
