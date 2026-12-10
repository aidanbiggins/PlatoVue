-- 127: the wording of the two onboarding emails (126) is data, not code.
-- Owner, 2026-10-17: "it shouldn't be hardcoded. I need to be able to edit it
-- as needed in the future." Platform super admins edit it on the Organizations
-- page; the onboarding-emails edge function reads the row for the kind with
-- the service role and falls back to its built-in wording when a row is
-- missing or unreadable.
--
-- Text is trimmed of spaces, tabs and line breaks at both ends before it is checked and stored.
-- Plain text. Paragraphs are separated by a blank line; a single newline stays
-- a line break. The only placeholder anywhere is {workspace} (the workspace's
-- name). Server only: RLS on, no client policies, no client grants. The two
-- RPCs below check is_super_admin() themselves and write admin_audit rows
-- (115): who viewed or saved, and which kind, never the wording.
--
-- Idempotent. Not applied automatically.

CREATE TABLE IF NOT EXISTS public.onboarding_email_templates (
  kind         text PRIMARY KEY CHECK (kind IN ('welcome', 'nudge')),
  subject      text NOT NULL,
  body         text NOT NULL,
  button_label text NOT NULL DEFAULT 'Open PlatoVue',
  footer       text NOT NULL,
  reply_to     text,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid
);
ALTER TABLE public.onboarding_email_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.onboarding_email_templates FROM PUBLIC, anon, authenticated;

-- Today's wording, as the function sent it before this migration.
INSERT INTO public.onboarding_email_templates (kind, subject, body, button_label, footer) VALUES
('welcome',
 'Your PlatoVue workspace is ready',
 $t$Your PlatoVue workspace "{workspace}" is ready.

There are three ways to start:

1. See it with example data. One click, and you can open every page.
2. Connect Greenhouse. It syncs every 10 minutes. A Greenhouse Site Admin creates the credential, and PlatoVue gives you the steps to send them.
3. Upload a CSV or Excel export from any other ATS.$t$,
 'Open PlatoVue',
 'You are getting this because you created a PlatoVue workspace.'),
('nudge',
 'Your PlatoVue workspace is still empty',
 $t$Your workspace "{workspace}" has no data yet.

The quickest way to look around is the example data. It is one click from the first screen.

When you want your own numbers, connect Greenhouse or upload a CSV export.$t$,
 'Open PlatoVue',
 'This is the only reminder we will send.')
ON CONFLICT (kind) DO NOTHING;

-- 1. Read both rows -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_onboarding_email_templates()
RETURNS SETOF public.onboarding_email_templates
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super admins can read onboarding email templates' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.admin_audit (user_id, action, details)
    VALUES ((SELECT auth.uid()), 'view_onboarding_email_templates', NULL);
  RETURN QUERY SELECT * FROM public.onboarding_email_templates ORDER BY kind DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_onboarding_email_templates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_onboarding_email_templates() TO authenticated;

-- 2. Save one row ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_save_onboarding_email_template(
  p_kind         text,
  p_subject      text,
  p_body         text,
  p_button_label text,
  p_footer       text,
  p_reply_to     text
)
RETURNS public.onboarding_email_templates
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_subject text := btrim(coalesce(p_subject, ''), E' \t\r\n');
  v_body    text := btrim(coalesce(p_body, ''), E' \t\r\n');
  v_button  text := btrim(coalesce(p_button_label, ''), E' \t\r\n');
  v_footer  text := btrim(coalesce(p_footer, ''), E' \t\r\n');
  v_reply   text := nullif(btrim(coalesce(p_reply_to, ''), E' \t\r\n'), '');
  v_text    text;
  v_row     public.onboarding_email_templates;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super admins can edit onboarding email templates' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('welcome', 'nudge') THEN
    RAISE EXCEPTION 'Unknown email: %', coalesce(p_kind, 'null') USING ERRCODE = '22023';
  END IF;
  IF char_length(v_subject) NOT BETWEEN 1 AND 150 THEN
    RAISE EXCEPTION 'The subject must be 1 to 150 characters' USING ERRCODE = '22023';
  END IF;
  IF v_subject ~ '[\r\n]' THEN
    RAISE EXCEPTION 'The subject must be a single line' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'The body must be 1 to 4000 characters' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_button) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'The button label must be 1 to 40 characters' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_footer) > 300 THEN
    RAISE EXCEPTION 'The footer must be at most 300 characters' USING ERRCODE = '22023';
  END IF;
  IF v_reply IS NOT NULL AND (char_length(v_reply) > 254 OR v_reply !~ '^[^@[:space:]<>,;"(){}]+@[^@[:space:]<>,;"(){}]+\.[^@[:space:]<>,;"(){}]+$') THEN
    RAISE EXCEPTION 'Reply-to must be one email address' USING ERRCODE = '22023';
  END IF;
  -- {workspace} is the only placeholder; any other brace is refused.
  FOREACH v_text IN ARRAY ARRAY[v_subject, v_body, v_button, v_footer] LOOP
    IF replace(v_text, '{workspace}', '') ~ '[{}]' THEN
      RAISE EXCEPTION 'Only the {workspace} placeholder is allowed; remove other { } text' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  INSERT INTO public.onboarding_email_templates AS t (kind, subject, body, button_label, footer, reply_to, updated_at, updated_by)
    VALUES (p_kind, v_subject, v_body, v_button, v_footer, v_reply, now(), (SELECT auth.uid()))
  ON CONFLICT (kind) DO UPDATE
    SET subject = EXCLUDED.subject, body = EXCLUDED.body, button_label = EXCLUDED.button_label,
        footer = EXCLUDED.footer, reply_to = EXCLUDED.reply_to,
        updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
  RETURNING t.* INTO v_row;

  INSERT INTO public.admin_audit (user_id, action, details)
    VALUES ((SELECT auth.uid()), 'save_onboarding_email_template', jsonb_build_object('kind', p_kind));
  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_save_onboarding_email_template(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_onboarding_email_template(text, text, text, text, text, text) TO authenticated;
