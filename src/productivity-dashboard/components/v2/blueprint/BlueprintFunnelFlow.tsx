/**
 * The funnel drawn as a flow, shared by the page and the read-only link a
 * hiring manager opens. Each step's number leads (with its weekly pace and
 * the date it must be done by); between steps sits the share that went on,
 * as a true 0–100% bar, so the narrowing reads honestly without bending any
 * scale. In what-if mode each rate becomes a field in the same box, so the
 * flow never shifts; an edit names the measured rate it replaced and resets
 * in one click.
 */

import React from 'react';
import { NA } from '../format';
import { formatShortDay } from './blueprintParams';
import { CountUp, useMounted } from './motion';
import { BlueprintInlineField, INLINE_FIELD_BOX } from './BlueprintInlineField';

export interface FlowRate {
  value: number;
  measured: number | null;
  n: number;
  edited: boolean;
  /** The wider match the rate came from, when the role's own had none. */
  borrowedFrom?: string | null;
}

export interface FlowStep {
  key: string;
  label: string;
  mustEnter: number | null;
  perWeek: number | null;
  completeBy: Date | null;
  /** The share that goes on to the next step. */
  rate: FlowRate | null;
}

export const FLOW_SHORT: Record<string, string> = {
  APPLIED: 'Applications', SCREEN: 'Recruiter screens', HM_SCREEN: 'Manager interviews', ONSITE: 'Final interviews', OFFER: 'Offers',
};

interface Props {
  steps: FlowStep[];
  hires: number;
  editing?: boolean;
  onEditRate?: (key: string, rate: number | null) => void;
  onOpenRate?: (key: string) => void;
}

const percent = (rate: number) => `${Math.round(rate * 100)}%`;
/** 13,318 → 13.3k on the narrow connectors; the exact count stays in the title. */
const compact = (n: number) => n >= 10_000 ? `${(Math.round(n / 100) / 10).toLocaleString()}k` : n.toLocaleString();

export function BlueprintFunnelFlow({ steps, hires, editing = false, onEditRate, onOpenRate }: Props) {
  return (
    <>
      {/* Wide: steps left to right, the rates on the connectors. */}
      <ol className="hidden items-stretch md:flex">
        {steps.map((s, i) => (
          <React.Fragment key={s.key}>
            <li className="bp-rise min-w-0 flex-1" style={{ animationDelay: `${i * 90}ms` }}><StepFigure step={s} /></li>
            <li style={{ animationDelay: `${i * 90 + 45}ms` }} className="bp-rise flex w-14 shrink-0 flex-col items-center justify-center px-0.5 lg:w-16 2xl:w-20">
              <RateConnector step={s} editing={editing} onEditRate={onEditRate} onOpenRate={onOpenRate} />
            </li>
          </React.Fragment>
        ))}
        <li className="bp-rise min-w-0 flex-1" style={{ animationDelay: `${steps.length * 90}ms` }}>
          <div className="h-full rounded-xl border border-success/40 bg-success/5 p-3">
            <p className="min-h-[2rem] text-xs leading-4 text-muted-foreground">Hired</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{hires}</p>
            <p className="text-xs text-muted-foreground">the goal</p>
          </div>
        </li>
      </ol>
      {/* Narrow: steps down the page, the rates between them. */}
      <ol className="space-y-1 md:hidden">
        {steps.map(s => (
          <React.Fragment key={s.key}>
            <li><StepFigure step={s} row /></li>
            <li className="flex items-center gap-3 py-0.5 pl-5">
              <span className="h-7 w-px bg-border" aria-hidden="true" />
              <RateConnector step={s} editing={editing} onEditRate={onEditRate} onOpenRate={onOpenRate} row />
            </li>
          </React.Fragment>
        ))}
        <li className="flex items-baseline justify-between rounded-xl border border-success/40 bg-success/5 px-3 py-2">
          <span className="text-sm text-foreground">Hired</span>
          <span className="text-xl font-semibold tabular-nums text-foreground">{hires}</span>
        </li>
      </ol>
    </>
  );
}

function StepFigure({ step: s, row = false }: { step: FlowStep; row?: boolean }) {
  const pace = s.perWeek !== null && s.completeBy ? `${s.perWeek} a week · by ${formatShortDay(s.completeBy)}` : s.mustEnter === null ? 'A rate on the way is not measured' : NA;
  if (row) {
    return (
      <div className="flex items-baseline justify-between gap-3 rounded-xl border border-border bg-background/25 px-3 py-2">
        <span className="min-w-0">
          <span className="block text-sm text-foreground">{s.label}</span>
          <span className="block text-xs text-muted-foreground">{pace}</span>
        </span>
        <span className="text-xl font-semibold tabular-nums text-foreground">{s.mustEnter?.toLocaleString() ?? NA}</span>
      </div>
    );
  }
  return (
    <div className="h-full rounded-xl border border-border bg-background/25 p-3">
      <p className="line-clamp-2 min-h-[2rem] text-xs leading-4 text-muted-foreground" title={s.label}>{FLOW_SHORT[s.key] ?? s.label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{s.mustEnter === null ? NA : <CountUp value={s.mustEnter} />}</p>
      {s.perWeek !== null && s.completeBy
        ? <p className="text-xs leading-4 text-muted-foreground"><span className="block">{s.perWeek} a week</span><span className="block">by {formatShortDay(s.completeBy)}</span></p>
        : <p className="text-xs text-muted-foreground">{pace}</p>}
    </div>
  );
}

function RateConnector({ step: s, editing, onEditRate, onOpenRate, row = false }: { step: FlowStep; editing: boolean; onEditRate?: (key: string, rate: number | null) => void; onOpenRate?: (key: string) => void; row?: boolean }) {
  const r = s.rate;
  const mounted = useMounted();
  const edit = editing && !!onEditRate;
  if (!r && !edit) return <span className="text-center text-[11px] text-muted-foreground">not measured</span>;
  const value = r?.value ?? 0;
  const edited = !!r?.edited;
  // One geometry for both modes: the figure (or its field), the bar, one small line.
  const figure = edit
    ? <BlueprintInlineField value={Math.round(value * 100)} min={1} max={100} suffix="%" ariaLabel={`${s.label}: share that goes on, percent`} edited={edited} onCommit={v => onEditRate!(s.key, v / 100)} />
    : <span className={`${INLINE_FIELD_BOX} ${edited ? 'text-info' : 'text-foreground'}`}>{percent(value)}</span>;
  const bar = (
    <span className={`block h-1 overflow-hidden rounded-full bg-muted ${row ? 'w-20' : 'w-full'}`} aria-hidden="true">
      <span className={`bp-fill block h-full rounded-full ${edited ? 'bg-info' : 'bg-chart-1'}`} style={{ width: mounted ? `${Math.max(2, value * 100)}%` : '0%' }} />
    </span>
  );
  const note = edit && edited
    ? <button type="button" title="Back to your data" onClick={() => onEditRate!(s.key, null)} className="min-h-[44px] whitespace-nowrap text-[11px] text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground md:min-h-0">{r?.measured != null ? `was ${percent(r.measured)}` : 'reset'}</button>
    : <span className="whitespace-nowrap text-[11px] text-muted-foreground">{!r ? 'not measured' : edited ? 'your edit' : r.borrowedFrom ? 'wider match' : `of ${compact(r.n)}`}</span>;
  const cls = `flex ${row ? 'items-center gap-2' : 'w-full flex-col items-center gap-1'} rounded-lg px-1 py-1`;
  if (edit || !onOpenRate || !r) return <span className={cls}>{figure}{bar}{note}</span>;
  const title = `${percent(r.value)} of ${r.n.toLocaleString()} ${s.key === 'APPLIED' ? 'applicants reached a recruiter screen' : 'went on to the next step'}${r.borrowedFrom ? `, from ${r.borrowedFrom}` : ''}${r.edited ? ' (your edit)' : ''}`;
  return <button type="button" title={title} aria-label={title} onClick={() => onOpenRate(s.key)} className={`${cls} min-h-[44px] outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50`}>{figure}{bar}{note}</button>;
}
