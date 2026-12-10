-- Grant execute on clear_org_data to authenticated role.
-- Migrations 018/019 created the function but never granted access,
-- so client.rpc('clear_org_data') returns a permission error and the
-- fallback REST deletes time out on large datasets (200k+ rows).

GRANT EXECUTE ON FUNCTION clear_org_data(UUID) TO authenticated;
