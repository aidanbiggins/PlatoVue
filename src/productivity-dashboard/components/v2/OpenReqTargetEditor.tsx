import React, { useEffect, useRef, useState } from 'react';
import type { ReqTarget, ReqTargetVersion } from '../../services/openReqTargets';
import { validTargetDate } from '../../services/openReqTargets';
import { GlassDrawer } from '../common/overlay/GlassDrawer';
import { Button, Input, Notice } from '../common/controls';
import { formatDate } from './format';

/** A target's source in plain words, for display; the source ids themselves stay as the service names them. */
export function targetSourceLabel(source: ReqTarget['source']): string {
  switch (source) {
    case 'Source target': return 'from ATS';
    case 'TTF SLA': return 'time-to-fill goal';
    case 'Shared override': return 'set by your team';
    default: return source;
  }
}

/** The automatic target in words for its button: the date it would use and where that date comes from. */
function automaticLabel(target: ReqTarget): string {
  return target.date ? `${formatDate(new Date(`${target.date}T12:00:00`))} · ${targetSourceLabel(target.source)}` : targetSourceLabel(target.source);
}

export function OpenReqTargetEditor({ title, target, automatic, version, ready, loadError, open, onReload, onSave, onClose, onAfterClose }: {
  title: string; target: ReqTarget; version?: ReqTargetVersion; ready: boolean; loadError: string | null; open: boolean;
  /** The target with no shared override (resolveReqTarget without one), named on the button that clears the override. */
  automatic?: ReqTarget;
  onReload: () => void; onSave: (revision: number, date: string | null) => Promise<unknown>; onClose: () => void; onAfterClose?: () => void;
}) {
  const [date, setDate] = useState(target.date || '');
  const [revision, setRevision] = useState(version?.revision || 0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // The drawer stays mounted between openings so it can animate out, so each
  // opening must start from the shared target as it is now, not as it was
  // when the editor first mounted (a saved revision would otherwise read as
  // "a newer shared target" and lock the Save button).
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) { setDate(target.date || ''); setRevision(version?.revision || 0); setError(''); }
    wasOpen.current = open;
  }, [open, target.date, version?.revision]);
  const changed = (version?.revision || 0) !== revision;
  const save = async (value: string | null) => {
    if (saving) return;
    setSaving(true); setError('');
    try { await onSave(revision, value); onClose(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Save was not confirmed.'); onReload(); } finally { setSaving(false); }
  };
  return <GlassDrawer open={open} onClose={() => { if (!saving) onClose(); }} onAfterClose={onAfterClose} title="Set the target start" subtitle={title} size="md">
    <p className="text-sm text-muted-foreground">One shared target for everyone in this workspace. Your override survives Greenhouse refreshes and SLA changes. Every saved revision is retained.</p>
    <div className="rounded-xl border border-brand/20 bg-brand/5 p-4"><p className="text-sm text-foreground">{(() => { const label = targetSourceLabel(target.source); return label.charAt(0).toUpperCase() + label.slice(1); })()}{target.days ? ` · ${target.days} calendar days after opening` : ''}</p><p className="mt-2 text-xs text-muted-foreground">A target date is a planning target, not a prediction of when someone will actually start.</p>{version && <p className="mt-2 text-xs text-muted-foreground">Revision {version.revision} · Saved {new Date(version.updated_at).toLocaleString()}</p>}</div>
    <label className="block space-y-2 text-sm text-foreground">Target start date<Input type="date" min="2000-01-01" max="2200-12-31" value={date} onChange={event => setDate(event.target.value)} disabled={saving} /></label>
    {(error || loadError || changed) && <Notice tone="danger" role="alert">{changed ? 'A newer shared target is available. Close and reopen this editor before saving.' : error || loadError}</Notice>}
    {!ready && <Button onClick={onReload}>Reload shared targets</Button>}
    <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={!ready || changed || saving || !validTargetDate(date)} onClick={() => void save(date)}>{saving ? 'Saving…' : 'Save for everyone'}</Button>{version?.target_date && <Button disabled={!ready || changed || saving} onClick={() => void save(null)}>{automatic ? `Use automatic target (${automaticLabel(automatic)})` : 'Use automatic target'}</Button>}<Button variant="ghost" disabled={saving} onClick={onClose}>Cancel</Button></div>
  </GlassDrawer>;
}
