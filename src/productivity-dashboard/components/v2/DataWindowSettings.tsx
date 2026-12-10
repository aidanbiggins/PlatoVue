/**
 * DataWindowSettings — how far back PlatoVue loads, decided by an admin with
 * the tenant's own numbers in front of them.
 *
 * The client holds every event and candidate the org has synced; on a large
 * tenant that is more than a phone's tab may hold. This panel leads with the
 * window in force (known without the estimates), then profiles the org's rows
 * (one database call) and offers each window as a radio card: what it keeps,
 * what it costs in memory on a phone and a laptop, which reports it leaves
 * complete, and what it gives up. An admin chooses and applies it through the
 * save bar. Members see the same facts and the current choice, read-only.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle } from 'lucide-react';
import { Button, Badge, Notice } from '../common/controls';
import { supabase } from '../../../lib/supabase';
import { useDashboard } from '../../hooks/useDashboardContext';
import { boundedQuery } from '../../services/boundedQuery';
import {
  assessDataWindows,
  parseProfileRows,
  dataWindowStart,
  DATA_WINDOW_OPTIONS,
  type DataWindowAdvice,
  type DataWindowAssessment,
  type DeviceFit,
} from '../../services/dataWindowService';
import { SettingsSaveBar } from './SettingsSection';
import { formatDate } from './format';

interface Props {
  orgId: string;
  canEdit: boolean;
}

const fitLabel: Record<DeviceFit, { text: string; cls: string }> = {
  comfortable: { text: 'Lower estimated load', cls: 'text-success' },
  borderline: { text: 'Elevated memory risk', cls: 'text-warning' },
  over: { text: 'High memory risk', cls: 'text-destructive' },
};
const pct = (n: number | null) => (n == null ? '—' : `${Math.round(n * 100)}%`);
const num = (n: number) => n.toLocaleString();

/** The window in force, in words, from the saved setting alone (no estimates needed). */
function currentWindowLine(days: number | null): string {
  const label = DATA_WINDOW_OPTIONS.find(option => option.days === days)?.label ?? (days ? `${days} days` : 'Everything');
  const since = dataWindowStart(days);
  return since
    ? `Current window: ${label} (candidates active since ${formatDate(since)}, plus every open req)`
    : `Current window: ${label} (all available history)`;
}

export function DataWindowSettings({ orgId, canEdit }: Props) {
  const { state, updateConfig } = useDashboard();
  const current = state.dataStore.config.dataWindowDays ?? null;
  const [profile, setProfile] = useState<{ orgId: string; advice: DataWindowAdvice | null; error: string | null }>({ orgId, advice: null, error: null });
  const [retry, setRetry] = useState(0);
  const advice = profile.orgId === orgId ? profile.advice : null;
  const error = profile.orgId === orgId ? profile.error : null;
  const [saveError, setSaveError] = useState<string | null>(null);
  const [choice, setChoice] = useState<number | null>(current);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // The window just applied, until the config in context catches up with it.
  const [applied, setApplied] = useState<{ days: number | null } | null>(null);
  const baseline = applied ? applied.days : current;
  const lastConfirmed = useRef<{ orgId: string; days: number | null } | null>(null);
  const scopeRef = useRef({ orgId, saving: false, active: true });
  if (scopeRef.current.orgId !== orgId) scopeRef.current = { orgId, saving: false, active: true };

  useEffect(() => {
    setChoice(current);
    setApplied(null);
    setSaveError(null);
    if (lastConfirmed.current?.orgId !== orgId || lastConfirmed.current.days !== current) setSaved(false);
  }, [current, orgId]);

  useEffect(() => {
    const scope = scopeRef.current;
    scope.active = true;
    setSaving(false);
    return () => { scope.active = false; };
  }, [orgId]);

  useEffect(() => {
    let cancelled = false;
    setProfile({ orgId, advice: null, error: null });
    (async () => {
      try {
        if (!supabase) throw new Error('Database unavailable');
        const { data, error: rpcError } = await boundedQuery(supabase.rpc('data_window_profile', { p_org: orgId }), 'Data window profile');
        if (cancelled) return;
        if (rpcError) throw rpcError;
        if (!Array.isArray(data) || DATA_WINDOW_OPTIONS.some(option => data.filter(row => row?.window_days === option.days).length !== 1) || data.some(row =>
          !row || row.events == null || row.candidates == null ||
          !Number.isSafeInteger(Number(row.events)) || Number(row.events) < 0 ||
          !Number.isSafeInteger(Number(row.candidates)) || Number(row.candidates) < 0 ||
          [row.oldest_event, row.oldest_application, row.computed_at].some(date => date != null && !Number.isFinite(new Date(date).getTime())))) throw new Error('Invalid data window profile');
        setProfile({ orgId, advice: assessDataWindows(parseProfileRows(data)), error: null });
      } catch {
        if (!cancelled) setProfile({ orgId, advice: null, error: 'We couldn’t load the data-window estimates. Your current setting has not changed.' });
      }
    })();
    return () => { cancelled = true; };
  }, [orgId, retry]);

  const selected: DataWindowAssessment | undefined = useMemo(
    () => advice?.assessments.find(a => a.option.days === choice),
    [advice, choice]
  );

  const save = async () => {
    const scope = scopeRef.current;
    if (!canEdit || !advice || scope.saving || choice === baseline) return;
    scope.saving = true;
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    try {
      const result = await updateConfig({ ...state.dataStore.config, dataWindowDays: choice });
      if (!scope.active || scopeRef.current !== scope) return;
      if (!result?.saved) {
        setSaveError(result?.error || 'The data window could not be saved. Your previous setting is still in effect.');
        return;
      }
      lastConfirmed.current = { orgId, days: choice };
      setApplied({ days: choice });
      setSaved(true);
    } catch {
      if (scope.active && scopeRef.current === scope) setSaveError('The data window could not be saved. Check your connection and try again.');
    } finally {
      scope.saving = false;
      if (scope.active && scopeRef.current === scope) setSaving(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="data-window-settings">
      {/* What a window trades (load time against lookback) and that it
          applies to everyone are in the page's help. */}
      <p className="text-sm font-medium text-foreground">{currentWindowLine(current)}</p>

      {error && (
        <Notice tone="danger" action={<Button onClick={() => setRetry(value => value + 1)}>Retry estimates</Button>}>
          {error}
        </Notice>
      )}
      {!advice && !error && <p role="status" className="text-sm text-muted-foreground">Profiling this organization's data…</p>}

      {advice && (
        <>
          <p className="text-xs text-muted-foreground tabular-nums">
            {num(advice.facts.events)} events and {num(advice.facts.candidates)} candidates
            {advice.facts.oldestEvent ? `, back to ${formatDate(advice.facts.oldestEvent)}` : ''}
            {advice.facts.computedAt ? `, counted nightly (last ${formatDate(advice.facts.computedAt)})` : ', counted just now'}.
          </p>

          <div role="radiogroup" aria-label="Compare data windows" className="grid gap-3 lg:grid-cols-2">
            {advice.assessments.map(a => {
              const active = a.option.days === choice;
              return (
                <label
                  key={a.option.label}
                  className={`block cursor-pointer rounded-xl border p-3 md:p-4 space-y-2 ${active ? 'border-primary/40 bg-primary/5' : 'border-border/50 bg-muted/20'} ${!canEdit || saving ? 'cursor-not-allowed' : ''}`}
                >
                  <span className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1">
                    <input
                      type="radio"
                      name={`data-window-${orgId}`}
                      aria-label={a.option.label}
                      checked={active}
                      disabled={!canEdit || saving}
                      onChange={() => { setChoice(a.option.days); setSaved(false); setSaveError(null); }}
                      className="h-4 w-4 accent-primary"
                    />
                    <span className="text-sm font-medium text-foreground">{a.option.label}</span>
                    {a.recommended && <Badge tone="success">Recommended</Badge>}
                    {a.option.days === current && <Badge tone="neutral">Current</Badge>}
                  </span>
                  <span className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                    <span><span className="text-foreground">{num(a.candidates)}</span> candidates {pct(a.candidatesShare)}</span>
                    <span><span className="text-foreground">{num(a.events)}</span> events {pct(a.eventsShare)}</span>
                    <span className="col-span-2">Estimated memory: ~{num(a.estimatedMb)} MB</span>
                    <span className={fitLabel[a.phone].cls}>Phone: {fitLabel[a.phone].text}</span>
                    <span className={fitLabel[a.laptop].cls}>Laptop: {fitLabel[a.laptop].text}</span>
                    <span className="col-span-2">
                      Reports: {a.notCovered.length === 0 ? 'all listed lookbacks' : `${a.covered.length} of ${a.covered.length + a.notCovered.length} lookbacks`}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>

          <div className="p-3 rounded-lg bg-muted/30 border border-border/50 text-sm">
            <div className="flex gap-2">
              <CheckCircle className="w-4 h-4 text-success shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-foreground">{advice.recommendation.reason}</p>
            </div>
          </div>

          {selected && (
            <div className="text-sm">
              <div className="text-foreground mb-1">
                {selected.option.label}
                {selected.since ? ` — retains candidates active from ${formatDate(selected.since)}, plus open reqs` : ' — loads all available history'}
              </div>
              {/* What the window gives up, if anything, each report that reaches
                  further back among it; "loads all available history" above
                  already says the whole history gives up nothing. */}
              {selected.givesUp.length > 0 && (
                <ul className="space-y-1">
                  {selected.givesUp.map((g, i) => (
                    <li key={i} className="flex gap-2 text-xs text-muted-foreground">
                      <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{g}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {canEdit ? (
            <SettingsSaveBar
              dirty={choice !== baseline}
              onSave={() => { void save(); }}
              onDiscard={() => { setChoice(baseline); setSaveError(null); }}
              saving={saving}
              error={saveError}
              savedMessage={saved ? 'Saved.' : null}
              saveLabel="Apply data window"
              subject="the data window"
            />
          ) : (
            <p className="text-xs text-muted-foreground">Only an organization admin can change this.</p>
          )}
        </>
      )}
    </div>
  );
}
