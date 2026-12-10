-- 120: switch on 119's request gate. Every API request now runs
-- public.api_pre_request() first: the app's own sign-in, anon and the
-- service role pass straight through; a connected app's token (client_id
-- claim) reaches only the tables and functions the MCP server uses.
--
-- Applied after 119, on its own, so the gate can be switched off in one
-- statement without touching 119's policies:
--   ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';

ALTER ROLE authenticator SET pgrst.db_pre_request TO 'public.api_pre_request';
NOTIFY pgrst, 'reload config';
