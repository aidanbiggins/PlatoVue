/**
 * RoleSourcesPanel — "Where the pipeline came from", for one role.
 *
 * Mount on the role page:
 *   <RoleSourcesPanel reqId={reqId} store={dataStore} asOf={cutoff} />
 * where `dataStore` is `storeWithReviewQueues ?? state.dataStore` and
 * `cutoff` is what `useOpenReqStatusBuild` returns (RoleDeepDiveProps).
 *
 * One row per source channel (the app's normalized channels, as Source Mix
 * and the master Source filter name them): its applications, and how many of
 * them reached the screen, the HM screen, the onsite, an offer and a hire.
 * Each bar is the share of the channel's applications that got at least that
 * far; bars compare channels within a step. A tick marks the same channel's
 * share on the role's comparison cohort, so a channel that did better or
 * worse here than it usually does is visible: from the HM screen on, a bar is
 * green above its tick and amber below it, once both sides have MIN_SAMPLE
 * applications (the screen stays neutral, as screen rate does on Compared
 * with similar roles: more screens is not plainly better). The channel the role hired from
 * is named in the headline and marked on its row. Every number opens its
 * applications in the shared evidence drawer; a step no application reached
 * is an empty track, not a 0. Every column sorts (a phone picks the order
 * above the channels): applications, most first, by default.
 */

import React, { useId, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { ArrowDownWideNarrow, ArrowUpWideNarrow, GitBranch } from 'lucide-react';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { usePhoneFold } from './usePhoneFold';
import { EmptyStateV2 } from '../EmptyStateV2';
import { InAppLink } from '../common/InAppLink';
import { TinyLabel } from '../HeadingsV2';
import { SortableHeaderV2, type SortDirection } from '../table/SortableHeaderV2';
import { Badge, IconButton, Select } from '../../common/controls';
import { buildRoleSources, type RoleSourceRow, type RoleSourceStageCell } from '../../../services/roleSourcesService';
import { ROLE_FUNNEL_STAGES } from '../../../services/roleCohortService';
import { MIN_SAMPLE } from '../../../services/expectedHiresService';
import { evidenceLookup, evidenceRowsForRefs, evidenceSection } from '../../../services/evidenceRows';
import { ROLE_PANEL_HELP } from '../../../help/pageHelp/views';
import type { EvidenceRef } from '../../../types/evidence';
import { useRoleCohort, type RoleDeepDiveProps } from './useRoleCohort';
import { useIsMobile } from '../../../hooks/useIsMobile';

const pct = (rate: number | null) => {
  if (rate === null) return '—';
  const points = rate * 100;
  return points === 0 ? '0%' : points < 1 ? `${points.toFixed(1)}%` : `${Math.round(points)}%`;
};
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
/** A step in a sentence: "the screen", "the HM screen", "an offer", "a hire". */
const stepPhrase = (label: string) => (label === 'Hired' ? 'a hire' : label === 'Offer' ? 'an offer' : `the ${label === 'HM screen' ? label : label.toLowerCase()}`);
/** A phone's five steps side by side: the short names. Display only; the steps are ROLE_FUNNEL_STAGES. */
const PHONE_STEP_LABEL: Record<string, string> = { Screen: 'Screen', 'HM screen': 'HM', Onsite: 'Onsite', Offer: 'Offer', Hired: 'Hired' };

/** Text that opens rows: underlined at rest, as a link is. */
const ROWS_LINK = 'underline decoration-muted-foreground/40 underline-offset-4 hover:text-primary hover:decoration-primary';

/**
 * Better or worse than the same channel on similar roles, where that is clear:
 * past the screen, with MIN_SAMPLE applications on each side, and different as
 * shown. Null leaves the bar neutral.
 */
function cellTone(row: RoleSourceRow, cell: RoleSourceStageCell): 'good' | 'bad' | null {
  if (cell.step === 0 || !cell.cohort || cell.rate === null) return null;
  if (row.applications < MIN_SAMPLE || cell.cohort.applications < MIN_SAMPLE) return null;
  if (pct(cell.rate) === pct(cell.cohort.rate)) return null;
  return cell.rate > cell.cohort.rate ? 'good' : 'bad';
}
const TONE_BAR = { good: 'bg-success/80', bad: 'bg-warning/80' } as const;

type SortKey = 'channel' | 'applications' | `step-${number}`;
const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'channel', label: 'Channel' },
  { value: 'applications', label: 'Applications' },
  ...ROLE_FUNNEL_STAGES.map((stage, step) => ({ value: `step-${step}` as SortKey, label: stage.label })),
];

export function RoleSourcesPanel(props: RoleDeepDiveProps) {
  const { store } = props;
  const { req, cohort, role, peers } = useRoleCohort(props);
  const { openEvidence } = useEvidence();
  // A phone (below 768) reads each channel as one card: its name and count, then its five steps.
  const phone = useIsMobile();
  // On a phone it starts folded: reference, below the page's actions.
  const fold = usePhoneFold('Where the pipeline came from');
  const sortId = useId();
  const [sortColumn, setSortColumn] = useState<SortKey>('applications');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const sources = useMemo(
    () => (role ? buildRoleSources(role, peers.map(peer => peer.rows), store.config.stageMapping) : null),
    [role, peers, store.config.stageMapping],
  );
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);

  // Bars compare channels within a step: each step's scale is its largest share, here or on the cohort.
  const columnMax = useMemo(() => ROLE_FUNNEL_STAGES.map((_, step) => Math.max(0, ...(sources?.rows ?? []).flatMap(row => [row.cells[step].rate ?? 0, row.cells[step].cohort?.rate ?? 0]))), [sources]);

  // One order for both layouts. Ties keep the service's order (most applications first).
  const rows = useMemo(() => {
    const list = (sources?.rows ?? []).map((row, index) => ({ row, index }));
    const dir = sortDirection === 'asc' ? 1 : -1;
    const step = sortColumn.startsWith('step-') ? Number(sortColumn.slice(5)) : null;
    const compare = (a: RoleSourceRow, b: RoleSourceRow) => {
      if (sortColumn === 'channel') return a.source.localeCompare(b.source);
      if (step !== null) return a.cells[step].count - b.cells[step].count || (a.cells[step].rate ?? 0) - (b.cells[step].rate ?? 0);
      return a.applications - b.applications;
    };
    return list.sort((a, b) => dir * compare(a.row, b.row) || a.index - b.index).map(item => item.row);
  }, [sources, sortColumn, sortDirection]);
  // A new column starts most first (a channel A to Z); the same column again flips.
  const onSort = (column: string) => {
    const key = column as SortKey;
    if (key === sortColumn) setSortDirection(direction => (direction === 'desc' ? 'asc' : 'desc'));
    else { setSortColumn(key); setSortDirection(key === 'channel' ? 'asc' : 'desc'); }
  };

  if (!req || !role || !sources) return null;
  const title = req.req_title?.trim() || 'This role';
  const candidateById = new Map(role.candidates.map(candidate => [candidate.candidate_id, candidate]));
  const open = (label: string, description: string, refs: EvidenceRef[], dateHeader: string) => openEvidence({
    title: `${title} · ${label}`,
    description,
    sections: [evidenceSection('role-sources', label, evidenceRowsForRefs(refs, candidateById, lookup), dateHeader, 'source')],
    note: 'Source is the channel the ATS recorded, normalized as on Source Mix; Unknown means none was recorded.',
  });
  const cohortWords = cohort
    ? `${plural(sources.cohortRolesWithApplications, 'other role')} in ${cohort.label} (${plural(sources.cohortApplications, 'application')}, open at some point from ${format(cohort.periodStart, 'MMM d, yyyy')} to ${format(cohort.periodEnd, 'MMM d, yyyy')})`
    : null;
  // The cohort's count for the channel, in the drawer its applications open: it is what the tick is drawn from.
  const openApplications = (row: RoleSourceRow) => {
    const peerApplications = row.cells[0].cohort?.applications ?? 0;
    open(
      `${row.source} · Applications`,
      `${plural(row.applications, 'application')} on this role from ${row.source}.${cohortWords ? ` Similar roles: ${peerApplications ? `${plural(peerApplications, 'application')} from this channel` : 'none from this channel'}.` : ''}`,
      row.applicationRefs,
      'Applied',
    );
  };
  // How a bar is drawn, in the drawer the bar opens: the screen keeps only its legend.
  const openCell = (row: RoleSourceRow, cell: RoleSourceStageCell) => open(
    `${row.source} · ${cell.label}`,
    `${cell.count.toLocaleString()} of ${plural(row.applications, 'application')} from ${row.source} reached ${stepPhrase(cell.label)} or a later step. Dated by the first recorded entry into the step; a blank date means it was passed over or not dated. Bars compare channels within a step.${cohortWords ? ` The tick is the same channel on ${cohortWords}, the cohort the historical stage timing uses.` : ''}`,
    cell.refs,
    'Entered on',
  );

  // Every channel at the furthest step any reached, largest first: a tie names each.
  const headline = sources.hiredFrom.length
    ? `Hired from ${sources.hiredFrom.map(item => `${item.source}${sources.hiredFrom.length > 1 || item.hires > 1 ? ` (${plural(item.hires, 'hire')})` : ''}`).join(', ')}.`
    : (() => {
      const step = Math.max(-1, ...sources.rows.map(row => row.furthest?.step ?? -1));
      if (step < 0) return 'No hire yet, and no application has reached the screen.';
      const at = sources.rows.filter(row => row.cells[step].count > 0).sort((first, second) => second.cells[step].count - first.cells[step].count);
      const total = at.reduce((sum, row) => sum + row.cells[step].count, 0);
      return `No hire yet. ${total.toLocaleString()} reached ${stepPhrase(ROLE_FUNNEL_STAGES[step].label)}: ${at.map(row => `${row.source} ${row.cells[step].count.toLocaleString()}`).join(', ')}.`;
    })();

  const anyTick = sources.rows.some(row => row.cells.some(cell => columnMax[cell.step] > 0 && cell.cohort));
  const tones = new Set(sources.rows.flatMap(row => row.cells.map(cell => (cell.count > 0 ? cellTone(row, cell) : null))));
  // The bars' key. How they are counted is behind the ? and in the drawer each bar opens.
  const legend = <ul aria-hidden="true" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
    <li className="flex items-center gap-1.5"><span className="block h-2 w-5 rounded-full bg-primary/70" />Reached the step{/* caption-ok: chart legend */}</li>
    {tones.has('good') && <li className="flex items-center gap-1.5"><span className="block h-2 w-5 rounded-full bg-success/80" />Above similar roles{/* caption-ok: chart legend */}</li>}
    {tones.has('bad') && <li className="flex items-center gap-1.5"><span className="block h-2 w-5 rounded-full bg-warning/80" />Below similar roles{/* caption-ok: chart legend */}</li>}
    {anyTick && <li className="flex items-center gap-1.5"><span className="block h-3 w-0.5 rounded-full bg-foreground" />Similar roles{/* caption-ok: chart legend */}</li>}
  </ul>;

  const countButton = (row: RoleSourceRow, className: string) => <button
    type="button"
    onClick={() => openApplications(row)}
    aria-label={`${row.source}: ${plural(row.applications, 'application')}. Open the applications`}
    className={`min-h-[44px] min-w-11 rounded-md px-2 text-right text-base font-semibold tabular-nums text-foreground hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${ROWS_LINK} ${className}`}
  >{row.applications.toLocaleString()}</button>;
  const channelName = (row: RoleSourceRow) => <p className="flex flex-wrap items-center gap-2 break-words text-sm font-medium leading-tight text-foreground">
    {row.source}
    {row.hires > 0 && <Badge tone="success">Hired from · {row.hires}</Badge>}
  </p>;

  return <section aria-label="Where the pipeline came from" className="glass-panel space-y-4 p-4">
    <div className={fold.headerClass}><SectionHeaderV2 title="Where the pipeline came from" help={ROLE_PANEL_HELP.sources} actions={fold.toggle} /></div>
    {!fold.open ? null : !sources.applications ? (
      <EmptyStateV2 size="sm" icon={GitBranch} title="No applications on this role" description="No applications for this role are in the loaded data and your current Source filter." />
    ) : <>
      <div className="space-y-1">
        <p className="text-base font-medium text-foreground">{headline}</p>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <p className="text-sm text-muted-foreground">{plural(sources.applications, 'application')} from {plural(sources.rows.length, 'channel')}.</p>
          {legend}
        </div>
        {!cohort && <p className="text-xs text-muted-foreground">No function recorded, so no similar roles to compare.{/* caption-ok: scope, why there is no tick */}</p>}
      </div>
      {sources.unattributedHires.length > 0 && <p className="text-xs text-muted-foreground">
        <InAppLink onClick={() => open('Hires with no recruiting channel', 'Hires on this role that are not recruited hires (an acquisition or a transfer), so no recruiting channel can claim them, as on Source Mix.', sources.unattributedHires, 'Hired on')}>
          {plural(sources.unattributedHires.length, 'hire')}
        </InAppLink>{' '}on this role {sources.unattributedHires.length === 1 ? 'is' : 'are'} not a recruited hire and {sources.unattributedHires.length === 1 ? 'counts' : 'count'} under no channel.
      </p>}

      {phone ? <>
        <div className="flex items-center gap-2">
          <TinyLabel id={`${sortId}-label`} className="shrink-0">Sort by</TinyLabel>
          <Select id={`${sortId}-select`} labelledBy={`${sortId}-label`} value={sortColumn} onChange={value => onSort(value)} options={SORT_OPTIONS} className="min-w-0 flex-1" />
          {/* The direction, as a card list's "Sort by" row flips it. */}
          <IconButton aria-label={sortDirection === 'desc' ? 'Sort ascending' : 'Sort descending'} onClick={() => onSort(sortColumn)}>
            {sortDirection === 'desc' ? <ArrowDownWideNarrow className="h-4 w-4" /> : <ArrowUpWideNarrow className="h-4 w-4" />}
          </IconButton>
        </div>
        <ul aria-label="Applications by source channel and how far they got" className="-mx-2 space-y-2">
          {rows.map(row => <li key={row.source} data-source-row={row.source} className={`rounded-lg border px-2 py-2 ${row.hires > 0 ? 'border-success/40 bg-success/5' : 'border-transparent'}`}>
            <div className="flex min-w-0 items-start justify-between gap-x-3">
              <div className="min-w-0 flex-1 pt-3">{channelName(row)}</div>
              {countButton(row, 'shrink-0')}
            </div>
            <div className="mt-1 grid grid-cols-5 gap-1">
              {row.cells.map(cell => <StageCell key={cell.step} row={row} cell={cell} max={columnMax[cell.step]} phone onOpen={() => openCell(row, cell)} />)}
            </div>
          </li>)}
        </ul>
      </> : (
        <table aria-label="Applications by source channel and how far they got" className="-mx-2 w-[calc(100%+1rem)] table-fixed border-separate border-spacing-0">
          <colgroup>
            <col className="w-[26%]" />
            <col className="w-[11%]" />
            {ROLE_FUNNEL_STAGES.map(stage => <col key={stage.stage} />)}
          </colgroup>
          <thead>
            <tr className="bg-muted/25">
              <SortableHeaderV2 column="channel" label="Channel" sortColumn={sortColumn} sortDirection={sortDirection} onSort={onSort} className="border-b border-border" />
              <SortableHeaderV2 column="applications" label="Applications" sortColumn={sortColumn} sortDirection={sortDirection} onSort={onSort} align="right" className="border-b border-border" />
              {ROLE_FUNNEL_STAGES.map((stage, step) => <SortableHeaderV2 key={stage.stage} column={`step-${step}`} label={stage.label} sortColumn={sortColumn} sortDirection={sortDirection} onSort={onSort} className="border-b border-border" />)}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => {
              // The channel the role hired from is a green row.
              const tint = row.hires > 0 ? 'bg-success/5' : '';
              return <tr key={row.source} data-source-row={row.source}>
              <td className={`px-2 py-1 align-middle ${tint} ${tint && 'rounded-l-lg'}`}>{channelName(row)}</td>
              <td className={`px-0 text-right align-middle ${tint}`}>{countButton(row, '')}</td>
              {row.cells.map((cell, index) => <td key={cell.step} className={`px-0.5 py-1 align-middle ${tint} ${tint && index === row.cells.length - 1 ? 'rounded-r-lg' : ''}`}>
                <StageCell row={row} cell={cell} max={columnMax[cell.step]} onOpen={() => openCell(row, cell)} />
              </td>)}
            </tr>;
            })}
          </tbody>
        </table>
      )}
    </>}
  </section>;
}

function StageCell({ row, cell, max, phone = false, onOpen }: { row: RoleSourceRow; cell: RoleSourceStageCell; max: number; phone?: boolean; onOpen: () => void }) {
  const width = max > 0 && cell.rate !== null ? Math.min(100, cell.rate / max * 100) : 0;
  const tick = max > 0 && cell.cohort ? Math.min(100, cell.cohort.rate / max * 100) : null;
  const cohortText = cell.cohort ? ` Similar roles: ${pct(cell.cohort.rate)} (${cell.cohort.count.toLocaleString()} of ${plural(cell.cohort.applications, 'application')}).` : '';
  const tone = cellTone(row, cell);
  const toneText = tone === 'good' ? ' Above similar roles.' : tone === 'bad' ? ' Below similar roles.' : '';
  const said = `${row.source}, ${cell.label}: ${cell.count.toLocaleString()} of ${plural(row.applications, 'application')} (${pct(cell.rate)}).${cohortText}${toneText}`;
  const furthest = row.furthest?.step === cell.step;
  const label = phone && <span className="truncate whitespace-nowrap text-xs leading-none text-muted-foreground">{PHONE_STEP_LABEL[cell.label] ?? cell.label}</span>;
  const track = <span aria-hidden="true" className="relative block h-2 w-full rounded-full bg-muted">
    {width > 0 && <span data-bar-tone={tone ?? 'neutral'} className={`absolute inset-y-0 left-0 rounded-full ${tone ? TONE_BAR[tone] : 'bg-primary/70'}`} style={{ width: `${width}%` }} />}
    {tick !== null && <span data-cohort-tick className="absolute -top-1 h-4 w-0.5 -translate-x-1/2 rounded-full bg-foreground" style={{ left: `${tick}%` }} />}
  </span>;
  const box = 'flex min-h-[44px] w-full min-w-0 flex-col justify-center gap-1 rounded-md px-1.5 py-1 text-left';
  // None reached the step: nothing to open, so an empty track and no 0. A screen reader still hears the zero.
  if (cell.count === 0 && cell.refs.length === 0) return <div data-stage-cell={cell.label} data-empty-cell className={box}>
    <span className="sr-only">{said}</span>
    <span aria-hidden="true" className="contents">
      {label}
      <span className="h-3.5" />
      {track}
    </span>
  </div>;
  return <button
    type="button"
    onClick={onOpen}
    aria-label={`${said} Open the applications`}
    title={said}
    data-stage-cell={cell.label}
    className={`${box} hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50`}
  >
    {label}
    <span className="flex flex-wrap items-baseline gap-x-1 leading-none">
      <span className={`text-sm tabular-nums text-foreground ${furthest ? 'font-semibold' : 'font-medium'}`}>{cell.count.toLocaleString()}</span>
      {!phone && <span className="text-xs tabular-nums text-muted-foreground">{pct(cell.rate)}</span>}
    </span>
    {track}
  </button>;
}

export default RoleSourcesPanel;
