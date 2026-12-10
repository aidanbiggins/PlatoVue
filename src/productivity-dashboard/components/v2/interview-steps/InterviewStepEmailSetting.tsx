/**
 * InterviewStepEmailSetting — how often this admin is emailed about interview
 * steps that need an answer (interview_step_email_prefs, migration 116).
 * Immediately is the default: one email as soon as steps are found. Each
 * admin sets their own; the choice moves at once and comes back if the
 * server refuses.
 */
import React, { useEffect, useState } from 'react';
import { Segmented } from '../../common/controls';
import { SettingsRow, SettingsSection } from '../SettingsSection';
import { useAuth } from '../../../../contexts/AuthContext';
import {
  DEFAULT_INTERVIEW_STEP_PACING,
  getInterviewStepEmailPacing,
  setInterviewStepEmailPacing,
  type InterviewStepEmailPacing,
} from '../../../services/interviewStepEmailPrefs';

const OPTIONS: { value: InterviewStepEmailPacing; label: string }[] = [
  { value: 'immediate', label: 'Immediately' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'off', label: 'Off' },
];

const SAVED: Record<InterviewStepEmailPacing, string> = {
  immediate: 'Saved. You get an email as soon as a step needs your answer.',
  daily: 'Saved. You get at most one email a day.',
  weekly: 'Saved. You get at most one email a week.',
  off: 'Saved. No emails; the question still shows in the app.',
};

export function InterviewStepEmailSetting() {
  const { currentOrg, supabaseUser } = useAuth();
  const orgId = currentOrg?.id ?? null;
  const userId = supabaseUser?.id ?? null;
  const [pacing, setPacing] = useState<InterviewStepEmailPacing | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!orgId || !userId) return;
    let active = true;
    setPacing(null);
    getInterviewStepEmailPacing(orgId, userId).then(
      p => { if (active) setPacing(p); },
      () => { if (active) { setPacing(DEFAULT_INTERVIEW_STEP_PACING); setMessage({ kind: 'error', text: 'Your email setting could not be read. Showing the default.' }); } },
    );
    return () => { active = false; };
  }, [orgId, userId]);

  if (!orgId || !userId) return null;

  const choose = async (next: InterviewStepEmailPacing) => {
    if (saving || next === pacing) return;
    const before = pacing;
    setPacing(next);
    setSaving(true);
    setMessage(null);
    try {
      await setInterviewStepEmailPacing(orgId, userId, next);
      setMessage({ kind: 'ok', text: SAVED[next] });
    } catch {
      setPacing(before);
      setMessage({ kind: 'error', text: 'Your email setting could not be saved. The previous one is still in effect.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    // Who gets the email, that each step is sent once, and what Daily and
    // Weekly gather are in the page's help; the label says it is yours.
    <SettingsSection title="Email">
      <SettingsRow label="Email me about steps that need an answer">
        {pacing === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <Segmented ariaLabel="Email me about steps that need an answer" options={OPTIONS} value={pacing} onChange={next => { void choose(next); }} />
        )}
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={`mt-2 text-sm ${message.kind === 'error' ? 'text-destructive' : 'text-success'}`}>{message.text}</p>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
