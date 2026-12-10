/**
 * TimezoneSettings — the organization timezone (`config.timezone`, IANA name).
 *
 * Weeks in AI answers and server reports run Monday to Sunday in this zone.
 * Saved through the same org config path as the data window; the dashboard
 * itself keeps using the browser's clock. Unset reads as UTC.
 */

import React, { useEffect, useId, useState } from 'react';
import { Input, Select } from '../common/controls';
import { useDashboard } from '../../hooks/useDashboardContext';
import { SettingsRow, SettingsSaveBar } from './SettingsSection';

const OTHER = '__other__';
const CURATED = [
  'UTC',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Australia/Sydney',
];
const OPTIONS = [...CURATED.map(zone => ({ value: zone, label: zone })), { value: OTHER, label: 'Other…' }];

export function isValidTimeZone(zone: string): boolean {
  if (!zone.trim()) return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone.trim() });
    return true;
  } catch {
    return false;
  }
}

interface Props {
  orgId: string;
  canEdit: boolean;
}

export function TimezoneSettings({ orgId, canEdit }: Props) {
  const { state, updateConfig } = useDashboard();
  const current = state.dataStore.config.timezone || 'UTC';
  const [pick, setPick] = useState<string>(CURATED.includes(current) ? current : OTHER);
  const [custom, setCustom] = useState<string>(CURATED.includes(current) ? '' : current);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // The zone just saved, until the config in context catches up with it.
  const [appliedZone, setAppliedZone] = useState<string | null>(null);
  const baseline = appliedZone ?? current;
  const labelId = useId();

  useEffect(() => {
    setPick(CURATED.includes(current) ? current : OTHER);
    setCustom(CURATED.includes(current) ? '' : current);
    setAppliedZone(null);
  }, [current, orgId]);

  const chosen = (pick === OTHER ? custom : pick).trim();
  const dirty = canEdit && chosen !== baseline;
  // Why Save cannot run: the bar says it, in place of a dead button.
  const blockedReason = !dirty || isValidTimeZone(chosen)
    ? null
    : chosen
      ? `"${chosen}" is not a timezone name. Use an IANA name such as America/Phoenix.`
      : 'Enter a timezone name such as America/Phoenix.';

  const save = async () => {
    if (!canEdit || saving || !dirty || blockedReason) return;
    setSaving(true);
    setSaveError(null);
    setSavedAt(null);
    try {
      const result = await updateConfig({ ...state.dataStore.config, timezone: chosen });
      if (result?.saved) { setAppliedZone(chosen); setSavedAt('Timezone saved'); }
      else setSaveError(result?.error || 'The timezone could not be saved. Your previous setting is still in effect.');
    } catch {
      setSaveError('The timezone could not be saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setPick(CURATED.includes(baseline) ? baseline : OTHER);
    setCustom(CURATED.includes(baseline) ? '' : baseline);
    setSaveError(null);
  };

  return (
    <>
      <SettingsRow
        label="Timezone"
        labelId={labelId}
        hint="Weeks in AI answers and server reports run Monday to Sunday in this timezone. The dashboard itself uses your browser's clock."
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-start">
          <Select
            id={`${labelId}-select`}
            labelledBy={labelId}
            className="md:w-[260px]"
            value={pick}
            onChange={value => { setPick(value as string); setSaveError(null); setSavedAt(null); }}
            disabled={!canEdit || saving}
            options={OPTIONS}
          />
          {pick === OTHER && (
            <Input
              aria-label="Timezone name"
              placeholder="e.g. America/Phoenix"
              value={custom}
              onChange={event => { setCustom(event.target.value); setSaveError(null); setSavedAt(null); }}
              disabled={!canEdit || saving}
              className="md:w-[260px]"
            />
          )}
        </div>
      </SettingsRow>
      <SettingsSaveBar
        className="mt-5"
        dirty={dirty}
        onSave={() => { void save(); }}
        onDiscard={discard}
        saving={saving}
        blockedReason={blockedReason}
        error={saveError}
        savedMessage={savedAt}
        subject="the timezone"
      />
    </>
  );
}
