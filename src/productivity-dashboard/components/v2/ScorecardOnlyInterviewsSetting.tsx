/**
 * ScorecardOnlyInterviewsSetting — whether a scorecard filed by an interviewer
 * who was never on a Greenhouse booking counts as the interview it records
 * (`config.countScorecardOnlyInterviews`, docs/scorecard-only-interviews-2026-10-10.md).
 *
 * On (the default), such a scorecard shows on the Interview Calendar as
 * "Recorded by scorecard, not scheduled in Greenhouse" and counts in every
 * held number: weekly screens, HM screens and onsites held, interviewer load,
 * the connector's funnel. Off, every number is what it was before the rule.
 * Saved through the same org config path as the timezone, so the browser,
 * the metrics worker, the connector and the benchmark job read one value.
 */

import React, { useState } from 'react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { SettingsSwitchRow } from './SettingsSection';

interface Props {
  canEdit: boolean;
}

export function ScorecardOnlyInterviewsSetting({ canEdit }: Props) {
  const { state, updateConfig } = useDashboard();
  const enabled = state.dataStore.config.countScorecardOnlyInterviews ?? true;
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  const save = async (next: boolean) => {
    if (!canEdit || saving || next === enabled) return;
    setSaving(true);
    setMessage(null);
    try {
      const result = await updateConfig({ ...state.dataStore.config, countScorecardOnlyInterviews: next });
      setMessage(result?.saved
        ? { kind: 'ok', text: next ? 'On. Scorecard-only interviews count as held.' : 'Off. Only interviews scheduled in Greenhouse count as held.' }
        : { kind: 'error', text: result?.error || 'The setting could not be saved. Your previous setting is still in effect.' });
    } catch {
      setMessage({ kind: 'error', text: 'The setting could not be saved. Check your connection and try again.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSwitchRow
      label="Count interviews recorded by scorecard only"
      // Why (interviewers who screen without booking) is in the page's help.
      hint="When on, a scorecard filed with no booking counts as a held interview, dated by the day the card names, and is marked as recorded by scorecard, not scheduled in Greenhouse. When off, only interviews scheduled in Greenhouse count."
      checked={enabled}
      onChange={next => { void save(next); }}
      disabled={!canEdit || saving}
    >
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={`mt-2 text-sm ${message.kind === 'error' ? 'text-destructive' : 'text-success'}`}>
          {message.text}
        </p>
      )}
    </SettingsSwitchRow>
  );
}
