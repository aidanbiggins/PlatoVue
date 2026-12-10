import React, { useMemo, useState } from 'react';
import { CalendarCheck, ChevronDown, ChevronUp, Table2 } from 'lucide-react';
import { addWeeks, format } from 'date-fns';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, useChartDefaults } from '../../services/chartTheme';
import { STAGE_COLORS } from '../../chartColors';
import type { Candidate, Requisition, User } from '../../types/entities';
import type { DateRange } from '../../types/metrics';
import type { EvidenceSectionSpec } from '../../types/evidence';
import type { HiresLedgerStatus } from '../../hooks/useHiresLedger';
import type { HiresBasis } from '../../services/hiringOutcomesService';
import { startDayOf, type StartWeek, type StartWeekState, type StartsSummary } from '../../services/startsService';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../services/evidenceRows';
import { useEvidence } from './evidence';
import { CommandCenterSectionHeader } from './CommandCenterSectionHeader';
import { EmptyStateV2 } from './EmptyStateV2';
import { TableSkeletonV2 } from './ChartSkeletonV2';
import { Badge, Button, Disclosure } from '../common/controls';
import type { ControlTone } from '../common/controls/controlStyles';
import { DataTableV2, type DataTableColumn } from './table/DataTableV2';
import type { SortDirection } from './table/SortableHeaderV2';
import { NA, formatDateRange } from './format';
import { useCompactPresentation } from '../../contexts/CompactPresentationContext';
import { CandidateLabel, CandidateNamesScope } from './common/CandidateLabel';

interface StartsPanelV2Props {
  starts: StartsSummary;
  /** The Hires panel's rows (ledger-merged, master-filter-scoped): the people every number here opens. */
  candidates: Candidate[];
  requisitions: Requisition[];
  users: User[];
  /** How a hire is dated, for the "marked hired" column beside each start. */
  basis: HiresBasis;
  dateRange: DateRange;
  /** What the master filters narrow it to, named in the title as the Hires panel names it; null when unfiltered. */
  scopeLabel?: string | null;
  computing?: boolean;
  historyStatus?: HiresLedgerStatus;
  /**
   * The hires the Hires panel counted in the range. With them the panel adds
   * one line that splits those hires into started, starting later and no
   * start date, so the three figures are read against the hires total.
   */
  hiredIds?: string[];
}

/** Rows shown before the earlier weeks fold away. A display limit, not a metric. */
const VISIBLE_WEEKS = 6;

const STATE_LABEL: Record<StartWeekState, string> = { 'this-week': 'This week', upcoming: 'Upcoming', past: 'Started' };
const STATE_TONE: Record<StartWeekState, ControlTone> = { 'this-week': 'accent', upcoming: 'info', past: 'neutral' };
/** The default order: this week, then the weeks ahead soonest first, then the weeks behind latest first. */
const STATE_RANK: Record<StartWeekState, number> = { 'this-week': 0, upcoming: 1, past: 2 };

const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// The Hires chart's ink: a start that has happened is solid, one still ahead
// is the same green lighter, as an expected hire is there.
const STARTED_COLOR = STAGE_COLORS.HIRED;
// A theme-token tint with an outline in the full token colour, not a hex with
// alpha: the tint alone vanished against the dark card.
const TO_START_COLOR = 'hsl(var(--success) / 0.35)';
const TO_START_OUTLINE = 'hsl(var(--success))';

interface StartBar {
  key: string;
  label: string;
  rangeLabel: string;
  state: StartWeekState;
  started: number | null;
  toStart: number | null;
  week: StartWeek | null;
}
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function nearestFirst(a: StartWeek, b: StartWeek): number {
  const rank = STATE_RANK[a.state] - STATE_RANK[b.state];
  if (rank !== 0) return rank;
  const t = a.weekStart.getTime() - b.weekStart.getTime();
  return a.state === 'past' ? -t : t;
}

/** One bold figure that opens its people. A zero has no one to open, so it is not a button. */
function Figure({ label, value, detail, onOpen, ariaLabel, testId }: { label: string; value: number; detail: string; onOpen: () => void; ariaLabel: string; testId: string }) {
  return (
    <div className="min-w-0">
      <div className="text-sm font-medium leading-snug text-muted-foreground">{label}</div>
      <button
        type="button"
        onClick={onOpen}
        disabled={value === 0}
        aria-label={ariaLabel}
        data-testid={testId}
        className="text-2xl font-semibold tracking-tight text-foreground tabular-nums leading-none rounded-sm min-h-[44px] min-w-[44px] text-left hover:text-primary disabled:cursor-default disabled:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {value.toLocaleString()}
      </button>
      <div className="text-xs text-muted-foreground">{detail}</div>
    </div>
  );
}

export function StartsPanelV2({ starts, candidates, requisitions, users, basis, dateRange, scopeLabel = null, computing = false, historyStatus = 'ready', hiredIds }: StartsPanelV2Props) {
  const { openEvidence } = useEvidence();
  // The public landing's example: weeks in calendar order, without the method lines.
  const compact = useCompactPresentation();
  const [sortColumn, setSortColumn] = useState<string>(compact ? 'week' : 'state');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [showEarlier, setShowEarlier] = useState(false);
  const [showTable, setShowTable] = useState(false);

  const rangeLabel = formatDateRange(dateRange.startDate, dateRange.endDate);
  const { thisWeek, pending, startedInRange, noStartDate } = starts;

  // ── The drawer: every number and every row opens its people ──
  const byId = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  // The hires in the range, split by what their start date says. Each hire
  // lands in exactly one part, so the parts add up to the hires; a hire whose
  // row is not loaded is the remainder, named rather than dropped.
  const hireSplit = useMemo(() => {
    if (!hiredIds || hiredIds.length === 0) return null;
    const ahead = new Set(starts.pending.ids);
    let started = 0;
    let later = 0;
    let none = 0;
    let missing = 0;
    for (const id of hiredIds) {
      const c = byId.get(id);
      if (!c) { missing++; continue; }
      if (!startDayOf(c.planned_start_at)) none++;
      else if (ahead.has(id)) later++;
      else started++;
    }
    return { total: hiredIds.length, started, later, none, missing };
  }, [hiredIds, byId, starts.pending.ids]);
  const hiredHeader = basis === 'accepted' ? 'Marked hired' : 'Hired on';
  // Each row is dated by its start day (local noon, so it never shows as the
  // day before), with the hire date beside it.
  const startsSection = (key: string, label: string, ids: string[]): EvidenceSectionSpec => ({
    ...evidenceSection(key, label, evidenceRowsForIds(ids, byId, lookup, c => startDayOf(c.planned_start_at)).map(row => {
      const hiredAt = byId.get(row.candidateId)?.hired_at ?? null;
      return { ...row, measure: { value: hiredAt ? hiredAt.getTime() : null, text: hiredAt ? day(hiredAt) : NA } };
    }), 'Starts on', 'hire'),
    measureHeader: hiredHeader,
  });
  const splitSections = (startedIds: string[], toStartIds: string[]) => [
    ...(startedIds.length ? [startsSection('started', 'Started', startedIds)] : []),
    ...(toStartIds.length ? [startsSection('to-start', 'Still to start', toStartIds)] : []),
  ];

  const openThisWeek = () => openEvidence({
    title: `Starting this week · ${thisWeek.label}`,
    description: `${plural(thisWeek.count, 'start date falls', 'start dates fall')} in this week: ${thisWeek.startedIds.length.toLocaleString()} already started, ${thisWeek.toStartIds.length.toLocaleString()} still to start.`,
    sections: splitSections(thisWeek.startedIds, thisWeek.toStartIds),
  });
  const openPending = () => openEvidence({
    title: 'Pending starts',
    description: `${plural(pending.count, 'accepted offer whose start date is', 'accepted offers whose start date is')} still ahead${pending.lastDate ? `, the last on ${day(pending.lastDate)}` : ''}.`,
    sections: [startsSection('pending', 'Still to start', pending.ids)],
  });
  const openStartedInRange = () => openEvidence({
    title: `Started · ${rangeLabel}`,
    description: `${plural(startedInRange.count, 'start date', 'start dates')} in the selected range, up to today.`,
    sections: [startsSection('started', 'Started', startedInRange.ids)],
  });
  const openNoStartDate = () => openEvidence({
    title: 'No start date recorded',
    description: `${plural(noStartDate.count, 'hire', 'hires')} in ${rangeLabel} whose accepted offer carries no start date. They are in no week above.`,
    sections: [evidenceSection('no-start', 'No start date recorded', evidenceRowsForIds(noStartDate.ids, byId, lookup, c => c.hired_at ?? null), hiredHeader, 'hire')],
  });
  const openWeek = (week: StartWeek) => {
    if (week.state === 'this-week') { openThisWeek(); return; }
    openEvidence({
      title: `Starts · ${week.label}`,
      description: `${plural(week.count, 'start date falls', 'start dates fall')} in this week${week.state === 'past' ? ` (inside ${rangeLabel})` : ''}.`,
      sections: [startsSection(week.state === 'past' ? 'started' : 'to-start', week.state === 'past' ? 'Started' : 'Still to start', week.ids)],
    });
  };

  // ── The weekly table: this week and the weeks ahead first; the earliest
  //    weeks behind fold away past six rows ──
  const { tableRows, foldable } = useMemo(() => {
    const ahead = starts.weeks.filter(w => w.state !== 'past').length;
    const behind = starts.weeks.filter(w => w.state === 'past').sort((a, b) => b.weekStart.getTime() - a.weekStart.getTime());
    // The landing's example opens on this week and the weeks ahead; every week behind is one tap away.
    const earlier = behind.slice(compact ? 0 : Math.max(0, VISIBLE_WEEKS - ahead)).map(w => w.key);
    const hidden = new Set(showEarlier ? [] : earlier);
    const dir = sortDirection === 'asc' ? 1 : -1;
    const chronological = (a: StartWeek, b: StartWeek) => a.weekStart.getTime() - b.weekStart.getTime();
    const compare = (a: StartWeek, b: StartWeek): number => {
      switch (sortColumn) {
        case 'week': return chronological(a, b) * dir;
        case 'starts': return (a.count - b.count) * dir || nearestFirst(a, b);
        default: return nearestFirst(a, b) * dir;
      }
    };
    return { tableRows: starts.weeks.filter(w => !hidden.has(w.key)).sort(compare), foldable: earlier.length };
  }, [starts.weeks, showEarlier, sortColumn, sortDirection, compact]);

  const columns: DataTableColumn<StartWeek>[] = [
    { key: 'week', header: 'Week', sortable: true, render: w => <span className="text-foreground">{w.label}</span> },
    { key: 'starts', header: 'Starts', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums', render: w => w.count.toLocaleString() },
    { key: 'state', header: 'Status', sortable: true, width: '130px', render: w => <Badge tone={STATE_TONE[w.state]}>{STATE_LABEL[w.state]}</Badge> },
  ];

  // ── The chart: every week from the first with a start to the last, in
  //    order, weeks with none drawn empty so the time axis stays true ──
  const bars: StartBar[] = useMemo(() => {
    if (starts.weeks.length === 0) return [];
    const byKey = new Map(starts.weeks.map(w => [w.key, w]));
    const first = starts.weeks[0].weekStart;
    const last = starts.weeks[starts.weeks.length - 1].weekStart;
    const thisKey = format(starts.thisWeek.weekStart, 'yyyy-MM-dd');
    const out: StartBar[] = [];
    for (let d = first; d.getTime() <= last.getTime(); d = addWeeks(d, 1)) {
      const key = format(d, 'yyyy-MM-dd');
      const week = byKey.get(key) ?? null;
      const state: StartWeekState = key === thisKey ? 'this-week' : d.getTime() < starts.thisWeek.weekStart.getTime() ? 'past' : 'upcoming';
      const started = state === 'this-week' ? starts.thisWeek.startedIds.length : state === 'past' ? week?.count ?? 0 : 0;
      const toStart = state === 'this-week' ? starts.thisWeek.toStartIds.length : state === 'upcoming' ? week?.count ?? 0 : 0;
      out.push({
        key,
        label: format(d, 'MMM d'),
        rangeLabel: week?.label ?? formatDateRange(d, addWeeks(d, 1)),
        state,
        started: started || null,
        toStart: toStart || null,
        week,
      });
    }
    return out;
  }, [starts.weeks, starts.thisWeek]);
  const chartDefaults = useChartDefaults(bars.length);
  const openBar = (data: unknown) => {
    const bar = (data as { key?: string } | null) ?? null;
    const row = bar?.key ? bars.find(b => b.key === bar.key) : undefined;
    if (!row) return;
    if (row.state === 'this-week') { if (starts.thisWeek.count > 0) openThisWeek(); return; }
    if (row.week) openWeek(row.week);
  };
  const totalShown = bars.reduce((n, b) => n + (b.started ?? 0) + (b.toStart ?? 0), 0);
  const chart = !compact && bars.length > 0 ? (
    <div className="mt-4">
      <figure role="group" aria-label={`Starts per week: ${totalShown.toLocaleString()} start dates from ${bars[0].rangeLabel} to ${bars[bars.length - 1].rangeLabel}. Select a bar, or a row of the table below it, to see who.`} className="m-0">
        <ResponsiveContainer width="100%" height={chartDefaults.isMobile ? chartDefaults.height : 220}>
          <BarChart data={bars} barCategoryGap="20%">
            <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
            <XAxis {...CHART_AXIS_PROPS} dataKey="label" {...(chartDefaults.isMobile ? chartDefaults.xAxisProps : { interval: 'preserveStartEnd' as const, minTickGap: 24 })} />
            <YAxis {...CHART_AXIS_PROPS} allowDecimals={false} width={32} axisLine={false} />
            <Tooltip
              filterNull
              separator=": "
              cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
              labelFormatter={(_label, payload) => {
                const row = payload?.[0]?.payload as StartBar | undefined;
                return row ? `${row.rangeLabel}${row.state === 'this-week' ? ' · this week' : ''}` : String(_label);
              }}
              formatter={(value, name) => [typeof value === 'number' ? value.toLocaleString() : String(value), name === 'started' ? 'Started' : 'Still to start']}
            />
            <Bar dataKey="started" stackId="s" fill={STARTED_COLOR} maxBarSize={40} onClick={openBar} cursor="pointer" />
            <Bar dataKey="toStart" stackId="s" fill={TO_START_COLOR} radius={[3, 3, 0, 0]} maxBarSize={40} onClick={openBar} cursor="pointer">
              {/* Every bar still to start is outlined, so it holds its edge on a dark card; this week's carries a heavier ring, so today reads at a glance. */}
              {bars.map(b => <Cell key={b.key} fill={TO_START_COLOR} stroke={b.state === 'this-week' ? STARTED_COLOR : TO_START_OUTLINE} strokeWidth={b.state === 'this-week' ? 2 : 1} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </figure>
      <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: STARTED_COLOR }} />
          Started
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: TO_START_COLOR, border: `1px solid ${TO_START_OUTLINE}` }} />
          Still to start
        </span>
        <Button variant="ghost" size="sm" icon={Table2} onClick={() => setShowTable(v => !v)} className="ml-auto text-muted-foreground" aria-expanded={showTable}>
          {showTable ? 'Hide table' : 'Show as table'}
        </Button>
      </div>
    </div>
  ) : null;

  const footnote = [
    historyStatus === 'loading' ? 'Loading hires from before the data window.' : null,
    historyStatus === 'error' ? 'Hires from before the data window could not be loaded, so earlier weeks may be incomplete.' : null,
  ].filter((s): s is string => s !== null);

  const thisWeekFigure = (
    <Figure
      label="Starting this week"
      value={thisWeek.count}
      detail={compact
        ? `${thisWeek.startedIds.length.toLocaleString()} past the start date · ${thisWeek.label}`
        : `${thisWeek.startedIds.length.toLocaleString()} already started · ${thisWeek.label}`}
      onOpen={openThisWeek}
      ariaLabel={`${plural(thisWeek.count, 'start', 'starts')} this week, ${thisWeek.label}, ${thisWeek.startedIds.length} already started: see who`}
      testId="starts-this-week"
    />
  );
  const pendingFigure = (
    <Figure
      label="Pending starts"
      value={pending.count}
      detail={pending.lastDate ? `Through ${day(pending.lastDate)}` : 'None ahead'}
      onOpen={openPending}
      ariaLabel={`${plural(pending.count, 'pending start', 'pending starts')}${pending.lastDate ? ` through ${day(pending.lastDate)}` : ''}: see who`}
      testId="starts-pending"
    />
  );
  // The weekly table, with the earlier weeks folded under it.
  const weeks = (
    <>
      <div className="mt-3" id="starts-weeks">
        <DataTableV2<StartWeek>
          columns={columns}
          data={tableRows}
          keyExtractor={w => w.key}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={(c, d) => { setSortColumn(c); setSortDirection(d); }}
          onRowClick={openWeek}
          density="compact"
          caption="Starts per week, by the start date on the accepted offer; select a row to see who"
          rowLabel={w => w.label}
          emptyState={<EmptyStateV2 size="sm" title="No starts to show" description="No start date falls this week, ahead, or in the selected range." />}
          mobileCards={{ titleKey: 'week', badgeKey: 'state', primaryKeys: ['starts'], mobilePageSize: compact ? 3 : VISIBLE_WEEKS }}
        />
      </div>
      {foldable > 0 && (
        <Button
          variant="ghost"
          size="sm"
          icon={showEarlier ? ChevronUp : ChevronDown}
          onClick={() => setShowEarlier(v => !v)}
          aria-expanded={showEarlier}
          aria-controls="starts-weeks"
          className="mt-1 text-muted-foreground"
        >
          {showEarlier ? 'Hide earlier weeks' : `Show earlier weeks (${foldable.toLocaleString()})`}
        </Button>
      )}
    </>
  );
  // The landing's example lists who is still to start beside the figure, soonest
  // first; each line opens that person's row. The app keeps them in the drawer.
  const pendingPeople = compact && pending.ids.length > 0 ? (
    <CandidateNamesScope candidateIds={pending.ids} notice={false}>
      <ul className="mt-3 hidden divide-y divide-border/60 border-y border-border/60 sm:block" aria-label="Pending starts, soonest first">
        {pending.ids
          .map(id => byId.get(id))
          .filter((c): c is Candidate => !!c)
          .sort((a, b) => (startDayOf(a.planned_start_at)?.getTime() ?? Infinity) - (startDayOf(b.planned_start_at)?.getTime() ?? Infinity))
          .map(c => {
            const starts = startDayOf(c.planned_start_at);
            const role = lookup.reqById.get(c.req_id)?.req_title ?? null;
            return (
              <li key={c.candidate_id}>
                <button
                  type="button"
                  onClick={() => openEvidence({
                    title: 'Pending start',
                    description: `Accepted offer, starting ${starts ? day(starts) : NA}.`,
                    sections: [startsSection('pending', 'Still to start', [c.candidate_id])],
                  })}
                  className="flex min-h-[44px] w-full items-center justify-between gap-3 px-1 text-left text-sm outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground"><CandidateLabel candidateId={c.candidate_id} atsCandidateId={c.ats_candidate_id ?? null} /></span>
                    {role && <span className="block truncate text-xs text-muted-foreground">{role}</span>}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{starts ? day(starts) : NA}</span>
                </button>
              </li>
            );
          })}
      </ul>
    </CandidateNamesScope>
  ) : null;

  return (
    <div data-testid="starts-panel">
      <CommandCenterSectionHeader
        icon={CalendarCheck}
        title={scopeLabel ? `Starts · ${scopeLabel}` : 'Starts'}
        // How a start is dated and how a week runs: here, not over the figures.
        help={<p>Who starts this week and in the weeks ahead, by the start date on the accepted offer; weeks run Monday to Sunday. Greenhouse does not record who showed up, so started means that date has passed.</p>}
      />
    <div className="glass-panel">
      <div className="p-4">
        {!starts.recordsStartDates ? (
          computing || historyStatus === 'loading' ? (
            <TableSkeletonV2 rows={3} />
          ) : (
            <EmptyStateV2 size="sm" title="This data records no start dates" />
          )
        ) : (
          <>
            {/* Three bold figures, then the weeks as bars: the week, what is ahead, what the range holds. */}
            {/* The landing's example keeps two: this week and what is ahead. Started in
                range sat beside the hires total and read as a second count of it. */}
            {compact ? (
              // Two columns from a small screen up: this week over the weeks, and what
              // is ahead over who starts when. A phone keeps the two figures.
              <div className="grid grid-cols-2 gap-3 sm:gap-6">
                <div className="min-w-0">
                  {thisWeekFigure}
                  <div className="hidden sm:block">{weeks}</div>
                </div>
                <div className="min-w-0">
                  {pendingFigure}
                  {pendingPeople}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {thisWeekFigure}
                {pendingFigure}
                <Figure
                  label="Started in range"
                  value={startedInRange.count}
                  // Counted by start date, so it holds people hired before the range
                  // too: said here, beside the hires split below that it differs from.
                  detail={`${rangeLabel} · hired any time`}
                  onOpen={openStartedInRange}
                  ariaLabel={`${plural(startedInRange.count, 'start', 'starts')} in ${rangeLabel}, up to today: see who`}
                  testId="starts-in-range"
                />
              </div>
            )}

            {!compact && hireSplit && (
              <p className="mt-3 text-xs text-muted-foreground" data-testid="starts-hire-split">
                Of the {hireSplit.total.toLocaleString()} hired in range (the Hires total): {hireSplit.started.toLocaleString()} {hireSplit.started === 1 ? 'has' : 'have'} started, {hireSplit.later.toLocaleString()} start later
                {hireSplit.none > 0 && `, ${hireSplit.none.toLocaleString()} ${hireSplit.none === 1 ? 'has' : 'have'} no start date recorded`}
                {hireSplit.missing > 0 && `, ${hireSplit.missing.toLocaleString()} not in the loaded rows`}.
              </p>
            )}

            {noStartDate.count > 0 && (
              <Button variant="ghost" size="sm" onClick={openNoStartDate} className="mt-2 -ml-3 text-muted-foreground" data-testid="starts-no-date">
                {plural(noStartDate.count, 'hire', 'hires')} in this range {noStartDate.count === 1 ? 'has' : 'have'} no start date recorded
              </Button>
            )}

            {!compact && (bars.length > 0 ? <>{chart}{showTable && weeks}</> : weeks)}
            {footnote.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{footnote.join(' ')}</p>}
            {/* The method, one tap away, as under the Hires chart: read once,
                not the first line of the card on every visit. */}
            {!compact && (
              <Disclosure summary="How this counts" variant="inline" size="sm" keepMounted className="mt-1">
                <p data-testid="starts-caption">
                  {basis === 'accepted' ? 'Greenhouse' : 'The data'} does not record who actually showed up, so “started” means the start date on the accepted offer has passed. Started in range counts start dates inside the range, whenever the person was hired; the line under the figures counts the people hired inside it.
                </p>
              </Disclosure>
            )}
          </>
        )}
      </div>
    </div>
    </div>
  );
}
