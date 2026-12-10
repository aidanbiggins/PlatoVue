/**
 * When: the plan and the past on one day axis.
 *
 * Top, the plan: today to the plan's end, the stretch before the eventual
 * hire is first screened drawn light, each step a dot labelled on the track
 * (placed back from the plan's end by gaps measured on past hires' own
 * paths; a step whose gap is not measured is left off rather than guessed).
 * Below, on the same axis, every past hire like this as one dot at the days
 * it took, with P25–P75 shaded and the chosen confidence marked, so the plan
 * reads against the fills it came from. Hires whose opening was created
 * after they applied are drawn hollow: they count from their application
 * (owner decision, 2026-10-22).
 * The steps' numbers sit in a table under the chart; in what-if mode the
 * gaps become inputs.
 */

import React, { useMemo, useState } from 'react';
import type { BlueprintPlan, BlueprintMilestone } from '../../../services/blueprint/blueprintPlan';
import type { BlueprintStep, HireRecord } from '../../../services/blueprint/hireIndex';
import { Badge, Disclosure } from '../../common/controls';
import { BlueprintInlineField, INLINE_FIELD_BOX } from './BlueprintInlineField';
import { PanelTitle } from '../HeadingsV2';
import { NA } from '../format';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import { formatShortDay } from './blueprintParams';

const DAY_MS = 86_400_000;
const SHORT: Record<string, string> = { SCREEN: 'Screen', HM_SCREEN: 'HM interview', ONSITE: 'Final', OFFER: 'Offer', HIRED: 'Hired' };
const TICK_STEPS = [7, 14, 30, 60, 90, 120, 180, 365];
const STRIP_MAX = 120;

interface Props {
  plan: BlueprintPlan;
  /** The cohort's hire records: one dot each. */
  records: HireRecord[];
  confidence: 50 | 75 | 90;
  editing: boolean;
  onEditGap: (step: BlueprintStep, days: number | null) => void;
  onOpenHires: (filter?: 'opening-after-applied') => void;
  onOpenGap: (m: BlueprintMilestone) => void;
}

/** Spread labels in one row so none sits closer than `gap` percent to the last. */
function spread(xs: number[], gap: number): number[] {
  const out = [...xs];
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + gap);
  const over = out.length ? out[out.length - 1] - 100 : 0;
  if (over > 0) for (let i = out.length - 1; i >= 0; i--) out[i] = Math.max(0, i === out.length - 1 ? 100 : Math.min(out[i] - over, out[i + 1] - gap));
  return out;
}

export function BlueprintTimeline({ plan, records, confidence, editing, onEditGap, onOpenHires, onOpenGap }: Props) {
  const { timing, target, milestones } = plan;
  const [hover, setHover] = useState<string | null>(null);
  const [stepsOpen, setStepsOpen] = useState(false);
  const kickoffMs = timing.date.getTime() - timing.days * DAY_MS;
  const end = milestones[milestones.length - 1].day ?? timing.days;
  const chosenDays = timing.days;
  const reach = Math.max(end, chosenDays, target?.daysAvailable ?? 0, timing.p90 ?? timing.p75, 1);
  const tickStep = TICK_STEPS.find(s => reach / s <= 6) ?? 365;
  const axisMax = Math.ceil((reach * 1.05) / tickStep) * tickStep;
  const x = (day: number) => Math.min(100, Math.max(0, (day / axisMax) * 100));
  const ticks = Array.from({ length: Math.floor(axisMax / tickStep) + 1 }, (_, i) => i * tickStep);

  const placed = milestones.filter(m => m.day !== null);
  const first = placed[0];
  // Days before the latest kickoff that still makes the start date: slack.
  const spare = target && target.meets ? Math.max(0, Math.min(first?.day ?? 0, target.daysAvailable - timing.days)) : 0;
  // Labels alternate above and below the track, then spread so none collide.
  const labels = useMemo(() => {
    const rows: Array<{ m: BlueprintMilestone; at: number; row: 0 | 1 }> = placed.map((m, i) => ({ m, at: x(m.day!), row: (i % 2) as 0 | 1 }));
    for (const row of [0, 1] as const) {
      const inRow = rows.filter(r => r.row === row);
      const moved = spread(inRow.map(r => r.at), 14);
      inRow.forEach((r, i) => { r.at = moved[i]; });
    }
    return rows;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, axisMax]);

  // Past hires as stacked dots, binned to the axis. The dot shrinks as the
  // tallest stack grows (8px down to 4px), then stacks two abreast, so a
  // 300-hire role stays inside a fixed strip instead of growing towers.
  const bins = 72;
  const { dots, dot, cols, stripHeight, beyond } = useMemo(() => {
    const inAxis = records.filter(r => r.fillDays <= axisMax);
    const height = new Map<number, number>();
    const placedDots = [...inAxis].sort((a, b) => a.fillDays - b.fillDays).map(r => {
      const bin = Math.min(bins - 1, Math.floor((r.fillDays / axisMax) * bins));
      const level = height.get(bin) ?? 0;
      height.set(bin, level + 1);
      return { r, bin, level };
    });
    const tallest = Math.max(1, ...height.values());
    const fit = Math.floor((STRIP_MAX - 14) / tallest) - 2;
    const twoAbreast = fit < 4;
    const size = twoAbreast ? 4 : Math.min(8, fit);
    const rows = twoAbreast ? Math.ceil(tallest / 2) : tallest;
    return { dots: placedDots, dot: size, cols: twoAbreast ? 2 : 1, stripHeight: Math.max(56, rows * (size + 2) + 14), beyond: records.length - inAxis.length };
  }, [records, axisMax]);
  const flagged = records.filter(r => r.openingAfterApplied).length;
  const confidenceWord = `${confidence}% date`;

  const rows = milestones.filter(m => m.step !== 'HIRED');
  const columns: DataTableColumn<BlueprintMilestone>[] = [
    { key: 'label', header: 'Step', render: m => <span className="text-sm text-foreground">{m.label}</span> },
    { key: 'date', header: 'Date', render: m => <span className="tabular-nums">{m.date ? formatShortDay(m.date) : NA}{m.day !== null && <span className="ml-1.5 text-xs text-muted-foreground">day {m.day}</span>}</span> },
    { key: 'gap', header: 'Then, to the next step', render: m => !m.gap ? <span className="text-xs text-muted-foreground">Not measured</span> : (
      // One box in both modes, so What if never moves a row.
      <span className="inline-flex items-center gap-2" onClick={editing ? e => e.stopPropagation() : undefined}>
        {editing
          ? <BlueprintInlineField value={m.gap.value} min={0} max={365} suffix="days" ariaLabel={`Days from ${m.label.toLowerCase()} to the next step`} edited={m.gap.edited} onCommit={v => onEditGap(m.step as BlueprintStep, v)} />
          : <span className={`${INLINE_FIELD_BOX} ${m.gap.edited ? 'text-info' : 'text-foreground'}`}>{m.gap.value} days</span>}
        {m.gap.edited && (editing
          ? <button type="button" title="Back to your data" className="min-h-[44px] text-xs text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground md:min-h-0" onClick={() => onEditGap(m.step as BlueprintStep, null)}>{m.gap.measured !== null ? `was ${m.gap.measured}` : 'reset'}</button>
          : <Badge tone="info">your edit</Badge>)}
      </span>
    ) },
    { key: 'basis', header: 'Measured on', render: m => !m.gap ? <span className="text-xs text-muted-foreground">{NA}</span> : (
      <span className="text-xs text-muted-foreground">{m.gap.edited && m.gap.measured === null ? 'your edit' : `${m.gap.n} past ${m.gap.n === 1 ? 'hire' : 'hires'}${m.gap.borrowed ? `, ${m.gap.from}` : ''}`}</span>
    ) },
  ];

  return (
    <section aria-label="When" className="glass-panel space-y-5 p-5 md:p-6">
      <PanelTitle>When</PanelTitle>

      <div className="overflow-x-auto">
        <div className="min-w-[600px] px-3"><div className="relative">
          {/* Plan: labels above (row 0), the track, labels below (row 1). */}
          <div className="relative h-10">
            {labels.filter(l => l.row === 0).map(l => <StepLabel key={l.m.step} l={l} hover={hover} setHover={setHover} />)}
          </div>
          <div className="relative h-5 rounded-full bg-muted">
            {/* The plan draws from today on first view; afterwards its parts glide. */}
            <div className="bp-grow-x absolute inset-0">
            {/* With time to spare, the days before the latest kickoff are slack, not search. */}
            {spare > 0 && (
              <div className="bp-glide absolute inset-y-0 left-0 flex items-center overflow-hidden rounded-l-full pl-3" style={{ width: `${x(spare)}%`, backgroundImage: 'repeating-linear-gradient(135deg, hsl(var(--muted-foreground) / 0.2) 0 6px, transparent 6px 12px)' }}>
                {x(spare) > 16 && <span className="truncate whitespace-nowrap text-[11px] text-muted-foreground">To spare · {spare} days · kick off by {target ? formatShortDay(target.latestKickoff) : ''}</span>}
              </div>
            )}
            {first && first.day! > spare && (
              <div className={`bp-glide absolute inset-y-0 flex items-center overflow-hidden bg-chart-1/25 pl-3 ${spare > 0 ? '' : 'rounded-l-full'}`} style={{ left: `${x(spare)}%`, width: `${x(first.day!) - x(spare)}%` }}>
                {x(first.day!) - x(spare) > 16 && <span className="truncate whitespace-nowrap text-[11px] text-foreground/80">Finding the hire · {first.day! - spare} days</span>}
              </div>
            )}
            {first && <div className="bp-glide absolute inset-y-0 bg-chart-1/70" style={{ left: `${x(first.day!)}%`, width: `${x(end) - x(first.day!)}%` }} />}
            </div>
            {placed.map((m, i) => (
              <span key={m.step} className={`bp-glide bp-pop absolute top-1/2 block h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background ${m.step === 'HIRED' ? 'bg-success' : 'bg-foreground'} ${hover === m.step ? 'scale-125' : ''}`} style={{ left: `${x(m.day!)}%`, animationDelay: `${450 + i * 90}ms` }} aria-hidden="true" />
            ))}
          </div>
          <div className="relative h-10">
            {labels.filter(l => l.row === 1).map(l => <StepLabel key={l.m.step} l={l} hover={hover} setHover={setHover} below />)}
          </div>
          <div className="h-3" />

          {/* Past hires on the same axis. */}
          <div className="relative border-t border-border/60" style={{ height: stripHeight + 22 }}>
            {/* P25–P75 as a band under the dots, P50 as a notch on it. */}
            <div className="bp-glide bp-fade absolute h-1.5 rounded-full bg-chart-1/35" style={{ animationDelay: '500ms', left: `${x(timing.p25)}%`, width: `${Math.max(0.5, x(timing.p75) - x(timing.p25))}%`, bottom: 22 - 3 }} aria-hidden="true" />
            <div className="bp-glide bp-fade absolute w-0.5 rounded-full bg-foreground/70" style={{ animationDelay: '600ms', left: `${x(timing.p50)}%`, height: 10, bottom: 22 - 5 }} aria-hidden="true" />
            {dots.map(({ r, bin, level }) => {
              const col = cols === 2 ? level % 2 : 0;
              const row = cols === 2 ? Math.floor(level / 2) : level;
              const offset = cols === 2 ? (col === 0 ? -(dot + 1) : 1) : -dot / 2;
              return (
                <span
                  key={r.candidateId}
                  title={`${r.fillDays} days${r.openingAfterApplied ? ' · counted from the application: the opening was created after they applied' : ''}`}
                  className={`bp-glide bp-drop absolute rounded-full ${r.openingAfterApplied ? 'border border-chart-1 bg-background' : 'bg-chart-1'}`}
                  style={{ width: dot, height: dot, left: `calc(${(bin + 0.5) / bins * 100}% + ${offset}px)`, bottom: 22 + 8 + row * (dot + 2), animationDelay: `${150 + bin * 9 + row * 25}ms` }}
                  aria-hidden="true"
                />
              );
            })}
            {/* The chosen confidence and the start date. */}
            <Marker at={x(chosenDays)} label={`${confidenceWord} · ${chosenDays} d`} tone="chart" height={stripHeight} />
            {/* Close to the confidence marker, the start date's label drops a line so the two never overlap. */}
            {target && <Marker at={x(target.daysAvailable)} label={`Start ${formatShortDay(target.date)}`} tone="foreground" height={stripHeight} row={Math.abs(x(target.daysAvailable) - x(chosenDays)) < 12 ? 1 : 0} />}
            {/* Ticks */}
            {ticks.map(t => (
              <span key={t} className={`absolute bottom-0 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground ${t === 0 ? '' : x(t) > 96 ? '-translate-x-full' : '-translate-x-1/2'}`} style={{ left: `${x(t)}%` }}>
                {t === 0 ? 'Today' : formatShortDay(new Date(kickoffMs + t * DAY_MS))}
              </span>
            ))}
          </div>

        </div></div>
      </div>

      {first && first.day! > spare && x(first.day!) - x(spare) <= 16 && (
        <p className="text-xs text-muted-foreground">
          <span className="mr-1.5 inline-block h-2 w-4 rounded-sm bg-chart-1/25 align-middle" aria-hidden="true" />
          Finding the hire: about {first.day! - spare} days before they are first screened, then {end - first.day!} from screen to hire.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-chart-1" aria-hidden="true" />A past hire</span>
          {flagged > 0 && (
            <button type="button" onClick={() => onOpenHires('opening-after-applied')} className="inline-flex min-h-[44px] items-center gap-1.5 underline decoration-dotted underline-offset-4 hover:text-foreground md:min-h-0">
              <span className="h-2 w-2 rounded-full border border-chart-1" aria-hidden="true" />{flagged} counted from the application
            </button>
          )}
          <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-4 rounded-full bg-chart-1/35" aria-hidden="true" />Middle half</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-0.5 rounded-full bg-foreground/70" aria-hidden="true" />Median</span>
          {beyond > 0 && <span>{beyond} took longer than the chart shows</span>}
        </div>
        <button type="button" onClick={() => onOpenHires()} className="min-h-[44px] tabular-nums underline decoration-dotted underline-offset-4 hover:text-foreground md:min-h-0">
          {records.length} past hires · P25 {timing.p25} · P50 {timing.p50} · P75 {timing.p75}{timing.p90 !== null ? ` · P90 ${timing.p90}` : ''} days
        </button>
      </div>

      <Disclosure
        variant="inline"
        size="sm"
        open={stepsOpen}
        onOpenChange={setStepsOpen}
        summary={<span className="inline-flex items-center gap-2">Step dates and the gaps between them{editing && <Badge tone="info">editable</Badge>}</span>}
      >
      <DataTableV2
        columns={columns}
        data={rows}
        keyExtractor={m => m.step}
        onRowClick={m => { if (m.gap && !editing) onOpenGap(m); }}
        density="compact"
        caption="The plan's steps, with the days to the next step"
        rowLabel={m => m.label}
        mobileCards={{ titleKey: 'label', primaryKeys: ['date', 'gap', 'basis'], mobilePageSize: 0 }}
        minWidth="560px"
      />
      </Disclosure>
      {milestones.some(m => m.atKickoff) && <p className="text-xs text-warning">Past hires took longer from the first step than this plan allows, so it starts today.</p>}
    </section>
  );
}

function StepLabel({ l, hover, setHover, below = false }: { l: { m: BlueprintMilestone; at: number }; hover: string | null; setHover: (s: string | null) => void; below?: boolean }) {
  const align = l.at < 6 ? 'translate-x-0 text-left' : l.at > 94 ? '-translate-x-full text-right' : '-translate-x-1/2 text-center';
  return (
    <div
      className={`bp-glide bp-fade absolute ${below ? 'top-1' : 'bottom-1'} ${align} whitespace-nowrap leading-tight`}
      style={{ left: `${l.at}%`, animationDelay: '600ms' }}
      onMouseEnter={() => setHover(l.m.step)}
      onMouseLeave={() => setHover(null)}
      title={l.m.label}
    >
      <span className={`block text-[11px] ${hover === l.m.step ? 'text-foreground' : 'text-muted-foreground'}`}>{SHORT[l.m.step]}</span>
      <span className="block text-xs font-medium tabular-nums text-foreground">{l.m.date ? formatShortDay(l.m.date) : NA}</span>
    </div>
  );
}

function Marker({ at, label, tone, height, row = 0 }: { at: number; label: string; tone: 'chart' | 'foreground'; height: number; row?: 0 | 1 }) {
  return (
    <div className={`bp-glide bp-fade pointer-events-none absolute top-0 w-px ${tone === 'chart' ? 'bg-chart-1' : 'bg-foreground/60'}`} style={{ left: `${at}%`, height, animationDelay: '750ms' }} aria-hidden="true">
      <span className={`absolute whitespace-nowrap rounded bg-background/90 px-1 text-[11px] font-medium ${row === 1 ? 'top-5' : 'top-0.5'} ${tone === 'chart' ? 'text-chart-1' : 'text-foreground'} ${at > 80 ? 'right-1' : 'left-1'}`}>{label}</span>
    </div>
  );
}
