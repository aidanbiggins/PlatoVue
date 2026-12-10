import React, { useCallback, useEffect, useRef, useState } from 'react';
import { loadOpenReqSchedule, saveOpenReqSchedule } from '../../services/openReqScheduleService';
import type { OpenReqSchedule as Schedule } from '../../services/openReqScheduleService';
import { Button, Disclosure, Input, Select } from '../common/controls';
import { PanelTitle } from './HeadingsV2';
import { formatDateTime } from './format';

export function OpenReqSchedule({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const [settings, setSettings] = useState<Schedule | null>(null);
  const [draft, setDraft] = useState<Schedule | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const generation = useRef(0);
  const saving = useRef(false);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const reload = useCallback(async () => {
    const request = ++generation.current;
    setPending(true); setError(''); setMessage(''); setSettings(null); setDraft(null);
    try {
      const response = await loadOpenReqSchedule(orgId);
      if (request === generation.current) { setSettings(response); setDraft(response); }
    } catch (failure) { if (request === generation.current) setError(failure instanceof Error ? failure.message : 'Could not load the schedule.'); }
    finally { if (request === generation.current) setPending(false); }
  }, [orgId]);
  useEffect(() => { void reload(); return invalidate; }, [reload, invalidate]);
  const save = async () => {
    if (!draft || !settings || !canEdit || saving.current) return;
    const request = generation.current;
    saving.current = true; setPending(true); setError(''); setMessage('');
    try {
      const response = await saveOpenReqSchedule(orgId, draft);
      if (request === generation.current) { setSettings(response); setDraft(response); setMessage(response.enabled ? 'Weekly captures enabled for this workspace.' : 'Weekly captures turned off. Saved history is unchanged.'); }
    } catch (failure) { if (request === generation.current) setError(failure instanceof Error ? failure.message : 'Schedule was not confirmed. Reload before retrying.'); }
    finally { saving.current = false; if (request === generation.current) setPending(false); }
  };
  return <section className="space-y-4" aria-label="Weekly capture schedule">
    <PanelTitle>A weekly record, without leaving a laptop open</PanelTitle>
    <p className="text-sm text-muted-foreground">Off until an administrator enables it. Captures cover the entire authorized workspace, not the filters on this page. Nothing is emailed or sent outside PlatoVue.</p>
    {settings && draft && <>
      {!settings.workerAvailable && <p role="status" className="text-sm text-muted-foreground">The server worker is not installed or enabled. Manual captures remain available; weekly scheduling cannot be enabled yet.</p>}
      {canEdit ? <>
        <label className="flex min-h-11 items-center gap-3 text-sm text-foreground"><input type="checkbox" checked={draft.enabled} disabled={pending || (!settings.workerAvailable && !draft.enabled)} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />Capture automatically every week</label>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><label htmlFor="capture-timezone" className="mb-2 block text-sm text-foreground">Reporting timezone</label><Input id="capture-timezone" value={draft.timezone} disabled={pending} maxLength={120} onChange={event => setDraft({ ...draft, timezone: event.target.value })} /><p className="mt-2 text-xs text-muted-foreground">For example, America/Los_Angeles or UTC. The schedule follows that timezone’s daylight-saving rules.</p></div>
          <div><label id="capture-weekday-label" className="mb-2 block text-sm text-foreground">Day of the week</label><Select id="capture-weekday" labelledBy="capture-weekday-label" value={String(draft.weekday)} disabled={pending} onChange={value => setDraft({ ...draft, weekday: Number(value) })} options={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, index) => ({ value: String(index), label: day }))} /></div>
          <div><label htmlFor="capture-hour" className="mb-2 block text-sm text-foreground">Hour · 24-hour clock</label><Input id="capture-hour" type="number" min={0} max={23} step={1} value={Number.isNaN(draft.hour) ? '' : draft.hour} disabled={pending} onChange={event => setDraft({ ...draft, hour: event.target.value === '' ? NaN : Number(event.target.value) })} /></div>
        </div>
        <Button variant="secondary" disabled={pending || !draft.timezone.trim() || !Number.isInteger(draft.hour) || draft.hour < 0 || draft.hour > 23 || (draft.enabled && !settings.workerAvailable)} onClick={() => void save()}>Save weekly schedule</Button>
      </> : <p className="text-sm text-foreground">{settings.enabled ? `Enabled · ${settings.timezone} · ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][settings.weekday]} at ${String(settings.hour).padStart(2, '0')}:00` : 'Weekly captures are off.'} An administrator can change this schedule.</p>}
      <div className="space-y-2 text-xs text-muted-foreground"><p>Next scheduled time: {settings.enabled && settings.nextRunAt ? formatDateTime(new Date(settings.nextRunAt)) : 'Not scheduled'}</p><p>Last successful capture: {settings.lastSuccessAt ? formatDateTime(new Date(settings.lastSuccessAt)) : 'None yet'}</p><p>Last attempt: {settings.lastAttemptAt ? formatDateTime(new Date(settings.lastAttemptAt)) : 'None yet'}</p><p>These status timestamps use your device’s timezone. The worker checks every ten minutes and may capture later while a sync finishes.</p></div>
      {settings.lastError && <p role="status" className="text-sm text-muted-foreground">{settings.lastError}</p>}
    </>}
    <Disclosure variant="inline" size="sm" className="text-muted-foreground" summary="Missed runs and retention"><p>If a run is missed, the next attempt captures current state once, using the actual capture time. It never invents snapshots for past weeks. Failed runs retry after an hour. At 365 total captures or more than 10,000 requisitions, scheduling pauses for administrator review. Existing history is never automatically deleted.</p></Disclosure>
    <Button variant="ghost" disabled={pending} onClick={() => void reload()}>Reload schedule</Button>
    {pending && <p role="status" className="text-sm text-muted-foreground">Checking the weekly schedule…</p>}{error && <p role="alert" className="text-sm text-destructive">{error}</p>}{message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
  </section>;
}
