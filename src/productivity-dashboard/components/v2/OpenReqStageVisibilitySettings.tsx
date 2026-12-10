import React, { useEffect, useMemo, useState } from 'react';
import { useDashboard } from '../../hooks/useDashboardContext';
import type { DashboardConfig } from '../../types/config';
import { openReqStageVisibility } from '../../services/openReqStageVisibility';
import { Select } from '../common/controls';
import { SettingsSaveBar } from './SettingsSection';

/**
 * Which stages Open Req Status shows as columns. A display preference for
 * another page, so Stage mapping keeps it folded at the bottom; the title
 * lives on that fold. What Auto, Show and Hide do, and what the columns do
 * not change, are in Stage mapping's help; each column keeps its one state line.
 */
export function OpenReqStageVisibilitySettings() {
  const { state, updateConfig } = useDashboard();
  const { config, requisitions, candidates, events } = state.dataStore;
  const [preferences, setPreferences] = useState<DashboardConfig['openReqStageVisibility']>(config.openReqStageVisibility || {});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setPreferences(config.openReqStageVisibility || {});
    setDirty(false);
    setError('');
  }, [config.openReqStageVisibility]);
  const columns = useMemo(() => openReqStageVisibility(requisitions, candidates, events, { ...config, openReqStageVisibility: preferences }, new Date()), [requisitions, candidates, events, config, preferences]);
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const result = await updateConfig({ ...config, openReqStageVisibility: preferences, lastUpdated: new Date() });
      if (!result.saved) { setError(result.error || 'Could not save pipeline columns. Please retry.'); return; }
      setDirty(false);
      setSaved(true);
    } catch {
      setError('Could not save pipeline columns. Your changes are still here; please retry.');
    } finally {
      setSaving(false);
    }
  };
  const discard = () => {
    setPreferences(config.openReqStageVisibility || {});
    setDirty(false);
    setError('');
  };
  return <div className="space-y-4">
    <div role="group" className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/25 p-3" aria-label="Pipeline column preview">
      {columns.filter(column => column.visible).map(column => <span key={column.key} className="rounded-md bg-muted px-3 py-2 text-xs font-medium text-foreground">{column.label}</span>)}
      {!columns.some(column => column.visible) && <p className="text-sm text-muted-foreground">No columns selected. Hiring stages reappear automatically if data arrives; hidden Unmapped stays hidden.</p>}
    </div>
    <div className="divide-y divide-border/60">{columns.map(column => <div key={column.key} className="grid grid-cols-1 items-center gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
      <div className="min-w-0 flex-1"><label id={`pipeline-visibility-${column.key}-label`} className="block text-sm font-medium text-foreground">{column.label}</label><p className="mt-1 text-xs text-muted-foreground">{column.key === 'Other' && column.preference === 'hide' ? 'Column hidden. Affected roles retain a link to their unmapped applications.' : column.hasData ? column.preference === 'hide' ? 'Kept visible: recorded candidates or stage activity must not be hidden.' : 'Used in loaded data · kept visible' : column.isMapped ? 'Mapped in your hiring process' : 'No usage found in loaded data'}{column.key === 'Other' ? ' · Missing or unrecognized stage, not an interview step.' : ''}</p></div>
      <Select id={`pipeline-visibility-${column.key}`} labelledBy={`pipeline-visibility-${column.key}-label`} value={column.preference} disabled={saving} onChange={value => { setPreferences(previous => ({ ...previous, [column.key]: value as 'auto' | 'show' | 'hide' })); setDirty(true); setSaved(false); }} options={[{ value: 'auto', label: 'Auto' }, { value: 'show', label: 'Show' }, { value: 'hide', label: column.key === 'Other' ? 'Hide column' : 'Hide if unused' }]} />
    </div>)}</div>
    <SettingsSaveBar
      dirty={dirty}
      onSave={() => { void save(); }}
      onDiscard={discard}
      saving={saving}
      error={error || null}
      savedMessage={saved ? 'Pipeline columns saved for your workspace.' : null}
      subject="Open req status columns"
    />
  </div>;
}
