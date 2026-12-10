import React, { useCallback, useMemo } from 'react';
import type { OpenReqRow, StageAgingEvidence } from '../../services/openReqStatusService';
import { stageAgingChartModel, type AgingRow } from '../../services/openReqStageAgingChart';
import { evidenceRowOf, evidenceSection, type EvidenceLookup } from '../../services/evidenceRows';
import type { EvidenceRow } from '../../types/evidence';
import { useEvidence } from './evidence';
import { formatUTCDate } from '../../types/onTrackPlanTypes';

const days = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(1);
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
/** A usual time in days: "1 day", "1.5 days", "6.3 days". */
const usualTime = (value: number) => `${days(value)} ${value === 1 ? 'day' : 'days'}`;

export interface StageAgingFinding {
  aging: StageAgingEvidence;
  /** The finding's own application count, as its sentence says it. */
  count: number | null;
}

/**
 * The flagged stages of one role, one line each, the way an ATS lists the
 * candidates that need attention: the stage and its usual time, a bar of the
 * applications waiting (amber: past the investigation ratio times the usual
 * time; grey: within it; all rows on one count scale), and the numbers: how
 * many are waiting too long and the median wait. The stage opens every
 * waiting application in the shared drawer, longest first; "n too long"
 * opens only those. Where the cohort's usual time comes from is in the drawer.
 * The caller passes the findings in the order to draw them (the role detail:
 * pipeline order, as the cells below it).
 *
 * `booked` names the applications with a future interview booked. Past the
 * line with one booked is not "too long", as the stale count leaves it out:
 * its part of the bar is a paler amber, and "n too long" counts and opens
 * only the rest, so the two counts agree.
 */
export function OpenReqStageAgingChart({ row, findings, lookup, booked }: { row: OpenReqRow; findings: StageAgingFinding[]; lookup: EvidenceLookup; booked?: ReadonlySet<string> }) {
  const { openEvidence } = useEvidence();
  const model = useMemo(() => stageAgingChartModel(findings), [findings]);
  const ratio = findings[0]?.aging.ratio;
  const isBooked = useCallback((index: number) => !!booked && booked.has(row.applications[index]?.candidate_id ?? ''), [booked, row.applications]);

  const open = useCallback((stage: AgingRow, pastOnly = false) => {
    const finding = findings.find(item => item.aging.stage === stage.stage)?.aging;
    if (!finding) return;
    // Without loaded ages the stage's applications still open, just undated.
    const entries = finding.applications ?? row.applications.flatMap((candidate, index) => (candidate.current_stage || 'Unknown stage') === stage.stage ? [{ index, age: null, enteredAt: null }] : []);
    const chosen = (pastOnly ? entries.filter(entry => entry.age !== null && entry.age > stage.thresholdDays && !isBooked(entry.index)) : entries)
      .slice().sort((first, second) => (second.age ?? -1) - (first.age ?? -1) || first.index - second.index);
    const rows = chosen.flatMap((entry): EvidenceRow[] => {
      const candidate = row.applications[entry.index];
      if (!candidate) return [];
      const base = evidenceRowOf(candidate, lookup, { at: entry.enteredAt ? new Date(entry.enteredAt) : null, stage: stage.label });
      return [stage.agesLoaded ? { ...base, measure: { value: entry.age, text: entry.age === null ? 'Unknown' : `${entry.age} days` } } : base];
    });
    const usual = usualTime(stage.usualDays);
    openEvidence({
      title: `${stage.label} · ${pastOnly ? 'waiting too long' : row.req.req_title}`,
      subtitle: 'Time waiting in stage',
      description: `${plural(rows.length, 'application')} waiting in ${stage.label}${pastOnly ? ` past ${days(stage.thresholdDays)} days with no interview booked` : ''}, longest first. The usual time here is ${usual} (the median of ${stage.sampleSize.toLocaleString()} completed waits in ${stage.cohort}); past ${days(stage.thresholdDays)} days (${stage.ratio}×) is worth a look.`,
      sections: [{ ...evidenceSection('waiting', 'Waiting in stage', rows, 'Entered stage', 'people'), ...(stage.agesLoaded ? { measureHeader: 'Days in stage' } : {}) }],
      note: `Applications, not unique people. An unknown stage entry is left blank, never counted as zero days. Usual time from ${formatUTCDate(new Date(stage.periodStart))} to ${formatUTCDate(new Date(stage.periodEnd))}. Waits still running and finished waits are different groups; a long wait is a reason to talk, not proof of fault. Names stay in Greenhouse unless the ATS supplied them.`,
    });
  }, [findings, isBooked, lookup, openEvidence, row.applications, row.req.req_title]);

  const maxCount = Math.max(1, ...model.rows.map(stage => stage.count ?? 0));
  const anyBooked = model.rows.some(stage => stage.agesLoaded && stage.dots.some(dot => dot.pastThreshold && isBooked(dot.index)));

  if (!model.rows.length) return null;
  return <figure className="m-0 space-y-2" aria-label="Applications waiting in each flagged stage, against the usual time">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <figcaption className="text-sm font-semibold tracking-wide text-foreground">Waiting in stage</figcaption>
      <ul aria-hidden="true" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <li className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-warning" />Past {ratio}× the usual time</li>
        {anyBooked && <li className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-warning/40" />Past it, interview booked</li>}
        <li className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-muted-foreground/40" />Within it</li>
      </ul>
    </div>
    <ul className="divide-y divide-border/50" data-testid="stage-aging-rows">
      {model.rows.map(stage => {
        const past = stage.dots.filter(dot => dot.pastThreshold && !isBooked(dot.index)).length;
        const pastBooked = stage.dots.filter(dot => dot.pastThreshold && isBooked(dot.index)).length;
        const total = stage.count ?? stage.dots.length + stage.unknown;
        const within = Math.max(0, total - past - pastBooked);
        const medianLong = stage.medianAge > stage.thresholdDays;
        const coverage = stage.agesLoaded ? (stage.unknown ? ` · ${stage.unknown} with unknown age` : '') : ' · individual ages not loaded';
        return <li key={stage.stage} data-stage-row={stage.stage} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,9rem)]">
          <button type="button" onClick={() => open(stage)}
            aria-label={`${stage.label}: ${stage.count ?? 'unknown number of'} waiting, median ${stage.medianAge} days, ${stage.multiple}× the usual ${usualTime(stage.usualDays)}${coverage}. View the applications`}
            className="-mx-2 min-h-11 min-w-0 rounded-lg px-2 py-1 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <span className="block break-words text-sm font-medium text-foreground">{stage.label}</span>
            <span className="block text-xs text-muted-foreground">usual {usualTime(stage.usualDays)}</span>
          </button>
          {/* One count scale for every stage: the bar's length is how many wait, amber how many too long. */}
          <div aria-hidden="true" className="col-span-2 row-start-2 h-2.5 overflow-hidden rounded-full bg-muted sm:col-span-1 sm:col-start-2 sm:row-start-1">
            <div data-testid="stage-aging-bar" className="flex h-full" style={{ width: `${Math.max(2, total / maxCount * 100)}%` }}>
              {stage.agesLoaded && past > 0 && <span data-testid="stage-aging-past" className="h-full bg-warning" style={{ width: `${past / Math.max(1, total) * 100}%` }} />}
              {stage.agesLoaded && pastBooked > 0 && <span data-testid="stage-aging-booked" className="h-full bg-warning/40" style={{ width: `${pastBooked / Math.max(1, total) * 100}%` }} />}
              {within > 0 && <span className="h-full flex-1 bg-muted-foreground/40" />}
            </div>
          </div>
          <div className="text-right text-sm tabular-nums sm:col-start-3">
            {stage.agesLoaded && past > 0
              ? <button type="button" onClick={() => open(stage, true)} aria-label={`${stage.label}: ${past} of ${total} waiting past ${days(stage.thresholdDays)} days with no interview booked. View them`}
                className="-mr-2 min-h-11 rounded-md px-2 font-medium text-warning underline decoration-warning/40 underline-offset-4 hover:decoration-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:min-h-0">
                {past} of {total} too long
              </button>
              : <span className="text-foreground">{stage.count === null ? 'Count unknown' : `${total.toLocaleString()} waiting`}</span>}
            <span className={`block text-xs ${medianLong ? 'text-warning' : 'text-muted-foreground'}`}>median {plural(stage.medianAge, 'day')} · {stage.multiple}×</span>
          </div>
        </li>;
      })}
    </ul>
  </figure>;
}
