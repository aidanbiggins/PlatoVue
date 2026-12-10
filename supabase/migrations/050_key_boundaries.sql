-- 050: lane boundaries for the client's parallel table reads
--
-- The browser loads a table in parallel "lanes" split at boundary keys. It
-- used to find those keys with two dozen OFFSET probes (offset 60,000 takes
-- 4-8 s under row-level security and regularly hits the statement timeout).
-- One index-only percentile query over (organization_id, key) returns the
-- same boundaries in well under a second.
--
-- SECURITY INVOKER: row-level security applies, so a caller only ever sees
-- keys from organizations they belong to.

CREATE OR REPLACE FUNCTION public.key_boundaries(p_table text, p_org uuid, p_lanes int)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  key_col text;
  fractions float8[];
  result text[];
BEGIN
  key_col := CASE p_table
    WHEN 'requisitions' THEN 'req_id'
    WHEN 'candidates'   THEN 'candidate_id'
    WHEN 'events'       THEN 'event_id'
    WHEN 'users'        THEN 'user_id'
  END;
  IF key_col IS NULL THEN
    RAISE EXCEPTION 'key_boundaries: unsupported table %', p_table;
  END IF;
  IF p_lanes IS NULL OR p_lanes < 2 OR p_lanes > 64 THEN
    RAISE EXCEPTION 'key_boundaries: p_lanes must be between 2 and 64';
  END IF;

  SELECT array_agg(i::float8 / p_lanes ORDER BY i)
    INTO fractions
    FROM generate_series(1, p_lanes - 1) AS i;

  EXECUTE format(
    'SELECT percentile_disc($1) WITHIN GROUP (ORDER BY %I) FROM public.%I WHERE organization_id = $2',
    key_col, p_table
  )
  INTO result
  USING fractions, p_org;

  RETURN COALESCE(result, ARRAY[]::text[]);
END;
$$;

REVOKE ALL ON FUNCTION public.key_boundaries(text, uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.key_boundaries(text, uuid, int) TO authenticated;
