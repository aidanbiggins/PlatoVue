CREATE TABLE IF NOT EXISTS public.live_share_refresh_lease (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  owner uuid NOT NULL,
  expires_at timestamptz NOT NULL
);

ALTER TABLE public.live_share_refresh_lease ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_share_refresh_lease FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_live_share_refresh(p_org uuid, p_owner uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE claimed integer;
BEGIN
  INSERT INTO public.live_share_refresh_lease(singleton, organization_id, owner, expires_at)
  VALUES (true, p_org, p_owner, clock_timestamp() + interval '5 minutes')
  ON CONFLICT (singleton) DO UPDATE SET organization_id = EXCLUDED.organization_id,
    owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
  WHERE live_share_refresh_lease.expires_at <= clock_timestamp();
  GET DIAGNOSTICS claimed = ROW_COUNT;
  RETURN claimed = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_live_share_refresh(p_org uuid, p_owner uuid, p_share uuid, p_payload jsonb, p_cache jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed integer;
BEGIN
  PERFORM 1 FROM public.live_share_refresh_lease
    WHERE organization_id = p_org AND owner = p_owner AND expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.report_shares SET live_cache = p_cache, live_cached_at = (p_cache->>'asOf')::timestamptz
    WHERE id = p_share AND organization_id = p_org AND revoked_at IS NULL
      AND expires_at > clock_timestamp() AND payload = p_payload;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_live_share_refresh(p_org uuid, p_owner uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.live_share_refresh_lease WHERE organization_id = p_org AND owner = p_owner;
$$;

REVOKE ALL ON FUNCTION public.claim_live_share_refresh(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_live_share_refresh(uuid, uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_live_share_refresh(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_live_share_refresh(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_live_share_refresh(uuid, uuid, uuid, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_live_share_refresh(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
