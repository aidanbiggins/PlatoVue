-- 108: a deleted organization stops syncing.
--
-- Deleting an organization in the app sets organizations.deleted_at; its
-- gh_integrations and juicebox_integrations rows stay (the data is kept), and
-- the schedulers looped over every row with sync_enabled. So a deleted
-- organization went on pulling Greenhouse every 10 minutes and Juicebox
-- every 6 hours, on the database Contoso shares, for as long as its
-- credential worked. With sign-up open, one account could create an
-- organization, connect it, delete it and repeat; 104 caps the creating, and
-- this stops the deleted ones costing anything.
--
-- Both schedulers now skip an organization with deleted_at set (bodies as
-- deployed, plus the join). greenhouse-validate-key, greenhouse-backfill and
-- greenhouse-discover refuse a deleted organization too (deployed from the
-- self-serve branch). Webhook deliveries are left alone: Greenhouse sends
-- them only when the customer's own data changes, and they carry the
-- privacy deletions that must still reach data kept after a delete.
--
-- Idempotent. Not applied automatically.

CREATE OR REPLACE FUNCTION public.gh_scheduled_sync()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  r record;
  secret text;
  url text;
begin
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'gh_cron_secret';
  select decrypted_secret into url from vault.decrypted_secrets where name = 'gh_backfill_url';
  if secret is null or url is null then
    raise warning 'gh_scheduled_sync: vault secrets gh_cron_secret / gh_backfill_url not seeded';
    return;
  end if;

  -- Live organizations only (108).
  for r in
    select g.organization_id
    from public.gh_integrations g
    join public.organizations o on o.id = g.organization_id and o.deleted_at is null
    where g.sync_enabled
  loop
    perform net.http_post(
      url := url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
      body := jsonb_build_object('organization_id', r.organization_id, 'scheduled', true),
      timeout_milliseconds := 60000
    );
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.juicebox_scheduled_sync()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  -- Live organizations only (108).
  FOR r IN
    SELECT j.organization_id
    FROM public.juicebox_integrations j
    JOIN public.organizations o ON o.id = j.organization_id AND o.deleted_at IS NULL
    WHERE j.sync_enabled AND j.status = 'connected'
  LOOP
    PERFORM net.http_post(
      url := url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gh-cron-secret', secret),
      body := jsonb_build_object('action', 'sync', 'organization_id', r.organization_id, 'scheduled', true),
      timeout_milliseconds := 120000
    );
  END LOOP;
END;
$function$;

-- pg_cron runs both as postgres; nobody else calls them.
REVOKE ALL ON FUNCTION public.gh_scheduled_sync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.juicebox_scheduled_sync() FROM PUBLIC, anon, authenticated;
