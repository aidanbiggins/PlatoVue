/**
 * OfficeTimeZoneSettings — each office's time zone (`config.officeTimeZones`),
 * the clock the Interview Calendar's Office time reads (owner 2026-10-26).
 *
 * Greenhouse names an office ("Lakeside, OR") but records no zone, so each
 * office starts on the zone its name points to (services/officeTimeZone.ts),
 * and an admin can change any of them. Only changes from that reading are
 * saved, so an office the reading gets right follows it.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Select } from '../common/controls';
import { useDashboard } from '../../hooks/useDashboardContext';
import { COMPANY_TIME_ZONE, isKnownTimeZone, officesInUse, suggestOfficeTimeZone } from '../../services/officeTimeZone';
import { SettingsRow, SettingsSaveBar } from './SettingsSection';

const ZONES: Array<[string, string]> = [
  ['America/Los_Angeles', 'Pacific'],
  ['America/Denver', 'Mountain'],
  ['America/Phoenix', 'Arizona'],
  ['America/Chicago', 'Central'],
  ['America/New_York', 'Eastern'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
  ['Europe/London', 'United Kingdom'],
  ['Europe/Berlin', 'Central Europe'],
  ['Asia/Kolkata', 'India'],
  ['Asia/Singapore', 'Singapore'],
  ['Asia/Seoul', 'Korea'],
  ['Asia/Tokyo', 'Japan'],
  ['Australia/Sydney', 'Sydney'],
];

const zoneLabel = (zone: string) => {
  const named = ZONES.find(([z]) => z === zone);
  return named ? `${named[1]} (${zone})` : zone;
};

/** The office's zone with nothing saved: its name's reading, else the company's. */
const readingOf = (office: string) => suggestOfficeTimeZone(office) ?? COMPANY_TIME_ZONE;

interface Props {
  orgId: string;
  canEdit: boolean;
}

export function OfficeTimeZoneSettings({ orgId, canEdit }: Props) {
  const { state, updateConfig } = useDashboard();
  const saved = state.dataStore.config.officeTimeZones;
  const companyZone = state.dataStore.config.timezone || null;
  const offices = useMemo(() => officesInUse(state.dataStore.requisitions), [state.dataStore.requisitions]);
  const savedPicks = useMemo(() => {
    const picks: Record<string, string> = {};
    for (const { office } of offices) {
      const chosen = saved?.[office];
      picks[office] = chosen && (chosen === COMPANY_TIME_ZONE || isKnownTimeZone(chosen)) ? chosen : readingOf(office);
    }
    return picks;
  }, [offices, saved]);
  const [picks, setPicks] = useState(savedPicks);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // Reset to what is saved when it changes (a save, another org), not on every new array of the same rows.
  const savedKey = JSON.stringify(savedPicks);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- savedKey stands for savedPicks
  useEffect(() => { setPicks(savedPicks); }, [savedKey, orgId]);

  const dirty = canEdit && offices.some(({ office }) => picks[office] !== savedPicks[office]);

  if (offices.length === 0) {
    return <p className="text-sm text-muted-foreground">The loaded roles name no offices.</p>;
  }

  const optionsFor = (office: string) => {
    const reading = suggestOfficeTimeZone(office);
    const zones = reading && !ZONES.some(([z]) => z === reading) ? [[reading, reading] as [string, string], ...ZONES] : ZONES;
    return [
      // With no company zone set, the calendar keeps each reader's own clock for these.
      { value: COMPANY_TIME_ZONE, label: companyZone ? `Company time zone (${companyZone})` : "Company time zone (not set: each reader's own)" },
      ...zones.map(([zone]) => ({ value: zone, label: zoneLabel(zone) })),
    ];
  };

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    setSaveError(null);
    setSavedAt(null);
    // Kept: every earlier choice, with this list's offices replaced by what
    // differs from their reading.
    const next: Record<string, string> = { ...(saved ?? {}) };
    for (const { office } of offices) {
      if (picks[office] === readingOf(office)) delete next[office];
      else next[office] = picks[office];
    }
    try {
      const result = await updateConfig({ ...state.dataStore.config, officeTimeZones: next });
      if (result?.saved) setSavedAt('Office time zones saved');
      else setSaveError(result?.error || 'The office time zones could not be saved. Your previous settings are still in effect.');
    } catch {
      setSaveError('The office time zones could not be saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="divide-y divide-border/60">
        {offices.map(({ office, roles }) => {
          const id = `office-zone-${office.replace(/[^a-z0-9]+/gi, '-')}`;
          const reading = suggestOfficeTimeZone(office);
          const changed = picks[office] !== readingOf(office);
          return (
            <SettingsRow
              key={office}
              label={office}
              labelId={`${id}-label`}
              hint={`${roles.toLocaleString()} ${roles === 1 ? 'role' : 'roles'} · ${changed ? 'set by an admin' : reading ? 'read from the office name' : 'no place in the name, so the company time zone'}`}
            >
              <Select
                id={id}
                labelledBy={`${id}-label`}
                className="md:w-[360px]"
                value={picks[office]}
                onChange={value => { setPicks(prev => ({ ...prev, [office]: value as string })); setSaveError(null); setSavedAt(null); }}
                disabled={!canEdit || saving}
                options={optionsFor(office)}
              />
            </SettingsRow>
          );
        })}
      </div>
      <SettingsSaveBar
        className="mt-5"
        dirty={dirty}
        onSave={() => { void save(); }}
        onDiscard={() => { setPicks(savedPicks); setSaveError(null); }}
        saving={saving}
        error={saveError}
        savedMessage={savedAt}
        subject="the office time zones"
      />
    </>
  );
}
