/**
 * OnboardingEmailsAdminV2 — the super-admin editor for the wording of the
 * onboarding emails (Welcome, Reminder, Greenhouse ready). One editor each: subject, message,
 * button label, footer and an optional reply-to, with a live preview written
 * by the same rules as the server (utils/onboardingEmailTemplate.ts) and a
 * "Send me a test" that mails the SAVED wording to the signed-in admin only.
 *
 * Rendered inside the Organizations page (staff only). Reads and saves are
 * audited server-side; the audit never holds the wording.
 */

import React, { useId, useState } from 'react';
import { Send } from 'lucide-react';
import { useOnboardingEmailTemplates } from '../../../hooks/useOnboardingEmailTemplates';
import {
  EMAIL_KINDS,
  PREVIEW_WORKSPACE,
  draftOf,
  draftsEqual,
  renderPreview,
  validateDraft,
  type OnboardingEmailDraft,
  type OnboardingEmailKind,
  type OnboardingEmailTemplate,
} from '../../../utils/onboardingEmailTemplate';
import { Button, Field, Input, Notice, Textarea } from '../../common/controls';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { SettingsSaveBar, SettingsSection } from '../SettingsSection';

type Api = ReturnType<typeof useOnboardingEmailTemplates>;

const PLACEHOLDER_HINT = 'Type {workspace} where the workspace name should go.';

function EmailPreview({ draft }: { draft: OnboardingEmailDraft }) {
  const preview = renderPreview(draft);
  return (
    <div className="min-w-0 space-y-3" data-testid="email-preview">
      <p className="text-micro font-semibold uppercase tracking-wider text-muted-foreground">
        Preview with the workspace named &ldquo;{PREVIEW_WORKSPACE}&rdquo;
      </p>
      <div className="rounded-xl border border-border bg-muted/30 p-4">
        <p className="text-xs text-muted-foreground">Subject</p>
        <p className="mb-4 break-words text-sm font-medium text-foreground">{preview.subject || '–'}</p>
        <div className="space-y-3 rounded-lg border border-border bg-card p-4">
          {preview.paragraphs.map((paragraph, index) => (
            <p key={index} className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground">{paragraph}</p>
          ))}
          {preview.button && (
            <p>
              <span className="inline-block rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{preview.button}</span>
            </p>
          )}
          {preview.footer && <p className="break-words text-xs text-muted-foreground">{preview.footer}</p>}
        </div>
      </div>
    </div>
  );
}

function EmailEditor({ kind, title, name, when, template, api }: { kind: OnboardingEmailKind; title: string; name: string; when: string; template: OnboardingEmailTemplate; api: Pick<Api, 'save' | 'sendTest'> }) {
  const id = useId();
  const [saved, setSaved] = useState(template);
  const [draft, setDraft] = useState<OnboardingEmailDraft>(() => draftOf(template));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const dirty = !draftsEqual(draft, draftOf(saved));
  const errors = validateDraft(draft);
  const firstError = Object.values(errors)[0] ?? null;

  const edit = (patch: Partial<OnboardingEmailDraft>) => {
    setDraft(current => ({ ...current, ...patch }));
    setSaveError(null);
    setSavedMessage(null);
    setTestResult(null);
  };

  const save = async () => {
    if (saving || !dirty || firstError) return;
    setSaving(true);
    setSaveError(null);
    setSavedMessage(null);
    try {
      const next = await api.save(kind, draft);
      setSaved(next);
      setDraft(draftOf(next));
      setSavedMessage(`${title} email saved`);
    } catch (error) {
      setSaveError(error instanceof Error && error.message ? error.message : 'The email could not be saved. Your previous wording is still in use.');
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    if (testing || dirty) return;
    setTesting(true);
    setTestResult(null);
    try {
      await api.sendTest(kind);
      setTestResult({ ok: true, message: 'Sent to your email.' });
    } catch (error) {
      setTestResult({ ok: false, message: error instanceof Error && error.message ? error.message : 'The test email could not be sent.' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <SettingsSection title={`${title} email`} description={when} data-testid={`onboarding-email-${kind}`}>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <Field label="Subject" htmlFor={`${id}-subject`} error={errors.subject} hint={PLACEHOLDER_HINT}>
            <Input id={`${id}-subject`} value={draft.subject} onChange={e => edit({ subject: e.target.value })} disabled={saving} />
          </Field>
          <Field label="Message" htmlFor={`${id}-body`} error={errors.body} hint="Leave a blank line between paragraphs. A single new line stays a line break.">
            <Textarea id={`${id}-body`} rows={10} value={draft.body} onChange={e => edit({ body: e.target.value })} disabled={saving} />
          </Field>
          <Field label="Button label" htmlFor={`${id}-button`} error={errors.button_label}>
            <Input id={`${id}-button`} value={draft.button_label} onChange={e => edit({ button_label: e.target.value })} disabled={saving} />
          </Field>
          <Field label="Footer" htmlFor={`${id}-footer`} error={errors.footer} hint="Small print under the button. Optional.">
            <Input id={`${id}-footer`} value={draft.footer} onChange={e => edit({ footer: e.target.value })} disabled={saving} />
          </Field>
          <Field label="Reply-to (optional)" htmlFor={`${id}-reply`} error={errors.reply_to} hint="Replies go here. Leave empty to use the sending address.">
            <Input id={`${id}-reply`} type="email" placeholder="help@example.com" value={draft.reply_to} onChange={e => edit({ reply_to: e.target.value })} disabled={saving} />
          </Field>
        </div>
        <EmailPreview draft={draft} />
      </div>
      <div className="mt-6 space-y-3 border-t border-border/60 pt-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <Button icon={Send} loading={testing} disabled={dirty} onClick={() => { void sendTest(); }} fullWidthOnMobile>
            Send me a test
          </Button>
          {/* Why the button is off, while it is; what a test sends is in the page's help. */}
          {dirty && <p className="text-sm text-muted-foreground">Save your changes first. A test sends the saved wording.</p>}
        </div>
        {testResult && <Notice tone={testResult.ok ? 'success' : 'danger'}>{testResult.message}</Notice>}
      </div>
      <SettingsSaveBar
        className="mt-5"
        dirty={dirty}
        onSave={() => { void save(); }}
        onDiscard={() => { setDraft(draftOf(saved)); setSaveError(null); }}
        saving={saving}
        blockedReason={firstError}
        error={saveError}
        savedMessage={savedMessage}
        subject={`the ${name} email`}
      />
    </SettingsSection>
  );
}

export function OnboardingEmailsAdminV2() {
  const api = useOnboardingEmailTemplates(true);
  const { load } = api;
  if (load.status === 'loading') {
    return <div role="status" aria-label="Loading onboarding emails"><TableSkeletonV2 rows={4} /></div>;
  }
  if (load.status === 'error') {
    return <Notice tone="warning" role="alert">We couldn&rsquo;t load the onboarding emails. Try again in a moment.</Notice>;
  }
  return (
    <div className="space-y-4">
      {/* When a change takes effect, and the audit. Who gets these emails is in the page's help. */}
      <Notice tone="neutral" role="none" compact>
        Changes apply to the next email sent. Every view and save is logged.
      </Notice>
      {EMAIL_KINDS.map(({ kind, title, name, when, migration }) => {
        const template = load.data.find(row => row.kind === kind);
        return template
          ? <EmailEditor key={kind} kind={kind} title={title} name={name} when={when} template={template} api={api} />
          : <Notice key={kind} tone="warning">The {name} email has no saved wording yet. Apply migration {migration}.</Notice>;
      })}
    </div>
  );
}

export default OnboardingEmailsAdminV2;
