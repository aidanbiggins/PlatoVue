import React, { useId, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ChevronDown, ChevronRight, ListFilter, MoreHorizontal } from 'lucide-react';
import type { OpenReqRow } from '../../services/openReqStatusService';
import { openReqNextAction, openReqPipelineCounts, OPEN_REQ_PIPELINE_GROUPS } from '../../services/openReqScan';
import { reportedRequisitionAge } from '../../services/openReqDiagnostics';
import type { DetailView } from './OpenReqDetail';
import type { OpenReqSort } from '../../services/openReqPresentation';
import { openReqSortChoices } from '../../services/openReqPresentation';
import type { PipelineMetric, PipelineStage, ReqPipelineEvidence } from '../../services/openReqPipelineEvidence';
import { PIPELINE_STAGES } from '../../services/openReqPipelineEvidence';
import { HEALTH_BADGE, PipelineCells } from './OpenReqPipelineIntelligence';
import type { ReqTarget } from '../../services/openReqTargets';
import { openReqPipelineHealth, pipelineNotAssessed } from '../../services/openReqPipelineHealth';
import { ReqNumberLink } from '../common/ReqNumberText';
import { Badge, Disclosure, IconButton, Select } from '../common/controls';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../../../components/ui/dropdown-menu';
import { InAppLink } from './common/InAppLink';
import { personLineProps, useReportingLinesOn } from './common/personLine';
import { SortableHeaderV2 } from './table';
import { targetSourceLabel } from './OpenReqTargetEditor';
import { linkablePersonId } from '../../routes/entityPaths';
import { useIsMobile } from '../../hooks/useIsMobile';
import { looksFinishedReason, looksFinishedLabel, LOOKS_FINISHED_ADVICE } from '../../services/enrichment/selectors';
import { useCompactPresentation } from '../../contexts/CompactPresentationContext';

/** How long a pointer rests on a hiring manager's name before their reporting line opens (focus opens it at once). */

interface OpenReqPortfolioProps {
  /** Days since a role's last candidate activity, Data health's measure; only read for roles that look finished. Without it the flag says "no recent activity". */
  idleDaysFor?: (reqId: string) => number | null | undefined;
  rows: OpenReqRow[];
  cutoff: Date;
  users: Map<string, string>;
  mask: (name: string) => string;
  onSelect: (id: string, section: DetailView) => void;
  sort?: OpenReqSort;
  onSort?: (sort: OpenReqSort) => void;
  evidenceFor?: (row: OpenReqRow) => ReqPipelineEvidence;
  visibleStages?: { key: PipelineStage; label: string }[];
  metric?: PipelineMetric;
  onStage?: (id: string, stage: PipelineStage) => void;
  targetFor?: (row: OpenReqRow) => ReqTarget;
  onTarget?: (id: string) => void;
  reviewQueueFor?: (row: OpenReqRow) => boolean;
  /**
   * Draw the pipeline column from something other than the live evidence —
   * the shared link's precomputed cells, which hold the same colours and
   * pass-through rates without the candidates behind them.
   */
  renderPipeline?: (row: OpenReqRow) => React.ReactNode;
  /**
   * The explicit "Only their roles" button beside a hiring manager or
   * recruiter name was pressed: the page narrows its master filter to that
   * person. Without it there is no such button (a shared link).
   */
  onPerson?: (kind: 'hiringManager' | 'recruiter', id: string) => void;
  /**
   * A hiring manager or recruiter name was chosen: the page opens that
   * person's page. Without it the names are plain text (a shared link).
   */
  onOpenPerson?: (kind: 'hiringManager' | 'recruiter', id: string) => void;
  /**
   * Show the "Sort by" picker above the cards below xl (where the column
   * headers are not on screen). A page that draws several tables, one per
   * group, shows it on the first only. Default true.
   */
  sortPicker?: boolean;
  /**
   * The role has a page of its own (/open-req-status/<reqId>): a "Role page"
   * link sits beside the req number. Absent on a shared link and on the landing,
   * where that page would only ask the visitor to sign in.
   */
  onOpenRole?: (id: string) => void;
}

const focus = 'rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';
const labels = [...OPEN_REQ_PIPELINE_GROUPS.map(group => group.label), 'Other'];
const shortDate = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** The number an evidence line leads with ("30 business days…") is the part a reader scans for. */
function leadNumber(text: string): React.ReactNode {
  const match = /^(\d[\d,.]*)(\s.*)$/.exec(text);
  return match ? <><strong className="font-semibold text-foreground">{match[1]}</strong>{match[2]}</> : text;
}

/**
 * A phone card's More menu: the links and filters a wide row shows beside
 * the role and its people. An action that opens a panel waits for the menu
 * to close and hand focus back first, as the page's Tools menu does.
 */
function CardMenu({ title, sections }: { title: string; sections: Array<{ heading?: string; items: Array<{ label: string; run: () => void }> }> }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<(() => void) | null>(null);
  const filled = sections.filter(section => section.items.length > 0);
  if (!filled.length) return null;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><IconButton ref={trigger} aria-label={`More for ${title}`} className="-mr-2 shrink-0"><MoreHorizontal className="h-5 w-5" aria-hidden="true" /></IconButton></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-64" onCloseAutoFocus={event => { const run = pending.current; pending.current = null; if (run) { event.preventDefault(); trigger.current?.focus(); run(); } }}>
      {filled.map((section, index) => <React.Fragment key={section.heading ?? index}>
        {index > 0 && <DropdownMenuSeparator />}
        {section.heading && <DropdownMenuLabel className="font-normal text-muted-foreground">{section.heading}</DropdownMenuLabel>}
        {section.items.map(item => <DropdownMenuItem key={item.label} className="min-h-11" onSelect={() => { pending.current = item.run; }}>{item.label}</DropdownMenuItem>)}
      </React.Fragment>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

/**
 * A phone's card, answer first: the role (its More menu beside it) and the
 * next step; then the pipeline, headed by the role's coverage, its openings
 * and the Details switch, which swaps the strip of boxes for the full cells
 * (one stage per row) without moving itself; then the reference lines.
 */
function PhoneRoleCard({ title, onOpen, menu, next, summary, pipeline, meta }: {
  title: string;
  onOpen: (event: React.MouseEvent<HTMLButtonElement>) => void;
  menu: React.ReactNode;
  next: React.ReactNode;
  /** The pipeline's heading: coverage and the openings it has to fill. */
  summary: React.ReactNode;
  /** The live strip and its full cells, or a fixed pipeline (a shared link's cells) with no switch. */
  pipeline: ((variant: 'strip' | 'full') => React.ReactNode) | React.ReactNode;
  meta: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const switchable = typeof pipeline === 'function';
  return <tr className="block space-y-1 px-4 py-3 transition-colors hover:bg-muted/15">
    <td className="block min-w-0">
      <div className="flex items-start">
        <button type="button" className={`${focus} min-h-11 min-w-0 flex-1 py-1 text-left text-sm font-semibold leading-snug text-foreground hover:text-primary`} onClick={onOpen}>{title}</button>
        {menu}
      </div>
      {next}
    </td>
    <td className="block min-w-0">
      <div className="flex flex-wrap items-center gap-x-1.5">
        {summary}
        {/* One word that never changes, so the row keeps its shape when the details open. */}
        {switchable && <button type="button" aria-expanded={open} aria-controls={regionId} aria-label={`${open ? 'Hide' : 'Show'} pipeline details for ${title}: rates, waits and gaps`} onClick={() => setOpen(value => !value)} className={`${focus} -mr-1 ml-auto inline-flex min-h-11 items-center gap-1 px-1 text-xs font-medium text-muted-foreground hover:text-foreground`}>
          Details<ChevronDown className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>}
      </div>
      <div id={regionId}>{switchable ? pipeline(open ? 'full' : 'strip') : pipeline}</div>
    </td>
    <td className="block min-w-0 pt-0.5">{meta}</td>
  </tr>;
}

export function OpenReqPortfolio({ idleDaysFor, rows, cutoff, users, mask, onSelect, sort, onSort, evidenceFor, visibleStages, metric = 'current', onStage, targetFor, onTarget, reviewQueueFor, renderPipeline, onPerson, onOpenPerson, sortPicker = true, onOpenRole }: OpenReqPortfolioProps) {
  const linesOn = useReportingLinesOn();
  const stageColumns: Array<{ key: string | null; label: string }> = evidenceFor || visibleStages
    ? (visibleStages || [...PIPELINE_STAGES, { key: 'Other' as PipelineStage, label: 'Unmapped' }]).map(stage => ({ key: stage.key, label: stage.label }))
    : labels.map(label => ({ key: null, label }));
  // Live evidence carries the applications behind every box, so a stage can
  // order the table and the pending starts get their own column.
  const live = !!evidenceFor;
  const stageSort = (key: string | null) => (live && onSort && key && key !== 'Other' ? `stage:${key}` as OpenReqSort : null);
  const earliest = (dates: Array<Date | null>) => dates.filter((date): date is Date => !!date).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  // The last stage before Other hands over to an accepted offer, so its header
  // says so once instead of every row repeating it.
  const acceptedKey = live ? [...stageColumns].reverse().find(stage => stage.key && stage.key !== 'Other')?.key ?? null : null;
  // The public landing's example: the pipeline open on a phone, and only the
  // lines that say something (no reported age, no "nothing flagged" line).
  const compact = useCompactPresentation();
  // On a phone (below 768, the app's phone; the landing's example keeps its
  // own 640) the six boxes fold behind one line, so a role card stays a
  // card. The cells keep the columns' order at every width, so tabbing
  // through a card follows what the eye reads.
  const phone = useIsMobile(compact ? 640 : undefined);
  // Row ids come from the table instance and the row's place in it: a req
  // can appear in two tables on one page, and ids must stay unique.
  const idBase = useId();
  // Every sortable column header is the shared SortableHeaderV2, controlled by
  // the page's sort; a count column and Next step sort in the one direction they have.
  const heading = (label: string, value: OpenReqSort, className: string, title?: string) => (
    <SortableHeaderV2
      column={value}
      label={label}
      sortable={!!onSort}
      sortColumn={sort ?? ''}
      sortDirection={value === 'title' ? 'asc' : 'desc'}
      onSort={column => onSort?.(column as OpenReqSort)}
      className={`!whitespace-normal !px-3 !py-2 ${className}`}
      title={title}
    />
  );
  // Below xl the headers are not on screen (the rows are cards), so the
  // sort is a "Sort by" picker above them.
  const sortChoices = openReqSortChoices(live, stageColumns);
  const sortPickerId = `${idBase}-sort-by`;
  return <>
    {onSort && sortPicker && <div className="flex items-center gap-2 border-b border-border px-4 py-2 xl:hidden">
      <span id={sortPickerId} className="shrink-0 text-xs text-muted-foreground">Sort by</span>
      <Select id={`${sortPickerId}-select`} labelledBy={sortPickerId} className="min-w-[10rem] flex-1 sm:flex-none" value={sort ?? 'priority'} onChange={value => onSort(value as OpenReqSort)} options={sortChoices} />
    </div>}
    <table className="block w-full xl:table xl:table-fixed" aria-label="Compare open requisitions">
    <thead className="sr-only xl:not-sr-only xl:sticky xl:top-[var(--filter-bar-h,0px)] xl:z-10 xl:table-header-group xl:bg-card">
      <tr className="border-b border-border bg-background/25 text-left text-xs text-muted-foreground">
        {heading('Role & team', 'title', `!px-5 ${live ? 'xl:w-[22%] 2xl:w-[20%]' : 'xl:w-[25%] 2xl:w-[23%]'}`)}
        {heading('To fill', 'openings', `${live ? 'xl:w-[6%]' : 'xl:w-[7%]'}`)}
        {live && heading('Pending starts', 'starts', 'xl:w-[7%]', 'Accepted offers whose start date is still ahead')}
        <th scope="col" aria-sort={sort?.startsWith('stage:') ? 'descending' : undefined} className={`px-3 ${compact ? 'py-2' : 'py-3'} font-medium ${live ? 'xl:w-[35%] 2xl:w-[38%]' : 'xl:w-[37%] 2xl:w-[40%]'}`}>
          {/* The landing's example names the stages only, so its header is one line shorter. */}
          <span className={compact ? 'sr-only' : 'mb-2 block text-center'}>{evidenceFor ? 'Pipeline' : 'Active pipeline'}</span>
          <span className="grid gap-1 text-center" style={{ gridTemplateColumns: `repeat(${Math.max(1, stageColumns.length)}, minmax(0, 1fr))` }}>
            {stageColumns.map(stage => {
              const value = stageSort(stage.key);
              const text = stage.key && stage.key === acceptedKey ? <span className="flex flex-col items-center">{stage.label}<span className="whitespace-nowrap font-normal text-muted-foreground">→ accepted</span></span> : stage.label;
              if (!value) return <span className="min-w-0 break-words" key={stage.label}>{text}</span>;
              const active = sort === value;
              // Below xl the header is read by a screen reader only, so the
              // label is plain text there, as heading() does; the sort button
              // is the wide table's.
              return (
                <React.Fragment key={stage.label}>
                <span className="min-w-0 break-words xl:hidden">{text}</span>
                <button
                  type="button"
                  onClick={() => onSort!(value)}
                  aria-pressed={active}
                  title={`Roles with the most applications at ${stage.label} first`}
                  className={`${focus} hidden min-h-11 min-w-0 items-center justify-center gap-0.5 break-words px-0.5 text-xs font-medium xl:inline-flex ${active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  {text}{active && <ArrowDown className="h-3 w-3 shrink-0" aria-hidden="true" />}
                </button>
                </React.Fragment>
              );
            })}
          </span>
        </th>
        {heading('Latest activity', 'activity', `${live ? 'xl:w-[14%]' : 'xl:w-[15%]'}`)}
        {heading('Next step', 'priority', '!px-4 xl:w-[16%] 2xl:w-[15%]', 'Needs attention first')}
      </tr>
    </thead>
    <tbody className="block divide-y divide-border xl:table-row-group">
      {rows.map((row, rowIndex) => {
        const reviewQueue = reviewQueueFor?.(row) || false;
        const pipeline = openReqPipelineCounts(row);
        const evidence = evidenceFor?.(row);
        const target = targetFor?.(row);
        const action = reviewQueue ? { label: 'Explore review queue', section: 'pipeline' as const, attention: false, evidence: 'Not a hiring role · excluded from forecasts' } : openReqNextAction(row);
        const age = reportedRequisitionAge(row.req, cutoff);
        // One entry per name shown: two manager ids under one name read once
        // (both kept, so the reporting line can come from whichever is in the chart).
        const managers = row.managerIds.reduce<Array<{ id: string; ids: string[]; name: string }>>((list, id) => {
          const name = mask(users.get(id) || id);
          const same = list.find(item => item.name === name);
          if (same) same.ids.push(id);
          else list.push({ id, ids: [id], name });
          return list;
        }, []);
        const recruiterId = row.req.recruiter_id || null;
        const recruiter = recruiterId ? mask(users.get(recruiterId) || recruiterId) : null;
        // A name opens that person's page; the filter icon beside it is the
        // explicit "Only their roles" (it narrows the master filter).
        // Either name shows that person's reporting line on hover or focus
        // (common/ReportingLineHover). A name that opens their page keeps its
        // tap on a touch screen; a plain name takes focus, so a keyboard or a
        // tap can show the line too.
        const person = (kind: 'hiringManager' | 'recruiter', id: string, name: string, ids: string[] = [id]) => {
          const linked = !!onOpenPerson && linkablePersonId(id);
          const line = personLineProps(ids.filter(linkablePersonId), linesOn);
          const label = linked && onOpenPerson
            ? <InAppLink {...line} title={line['data-person-line'] ? undefined : `Open ${name}'s page`} aria-label={`${name}: open their page`} onClick={() => onOpenPerson(kind, id)}>{name}</InAppLink>
            : <span {...line} tabIndex={line['data-person-line'] ? 0 : undefined} className={[onPerson ? 'inline-flex min-h-11 items-center' : '', line['data-person-line'] ? 'rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50' : ''].filter(Boolean).join(' ') || undefined}>{name}</span>;
          if (!onPerson) return <React.Fragment key={id}>{label}</React.Fragment>;
          return <span key={id} className="inline-flex items-center">
            {label}
            <IconButton aria-label={`Only ${name}'s roles`} title={`Show only roles with ${name} as ${kind === 'recruiter' ? 'recruiter' : 'hiring manager'}`} onClick={() => onPerson(kind, id)} className="shrink-0">
              <ListFilter className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </span>;
        };
        const open = (event: React.MouseEvent<HTMLButtonElement>, section: DetailView) => { event.currentTarget.focus(); onSelect(row.req.req_id, section); };
        const pipelineCell = renderPipeline ? renderPipeline(row) : evidence ? <PipelineCells evidence={evidence} metric={metric} roleTitle={row.req.req_title} health={reviewQueue ? undefined : openReqPipelineHealth(evidence.projection, row.remaining, row.condition === 'Paused')} assessGaps={!pipelineNotAssessed(row.remaining, row.condition === 'Paused')} onSelect={stage => onStage ? onStage(row.req.req_id, stage) : onSelect(row.req.req_id, 'pipeline')} /> : null;
        const targetDate = target?.date ? shortDate(new Date(`${target.date}T12:00:00`)) : null;
        // Accepted offers whose start date is still ahead: the offer is done,
        // the person has not started yet.
        const starts = live ? evidence?.upcomingStarts ?? [] : [];
        const nextStart = earliest(starts.map(journey => journey.plannedStart));
        const reqLabel = row.req.req_number || row.req.req_id;
        // The ATS still says Open but enrichment sees every opening hired or no
        // activity for the stale window: counted as open, flagged to close.
        const finished = looksFinishedReason(row.req);
        // Days since the last candidate activity, as Data health measures it
        // (a stage entry or an event); not the row's own last-activity line,
        // which also counts applications received.
        const idleDays = finished === 'idle' ? idleDaysFor?.(row.req.req_id) ?? null : null;
        const finishedText = finished ? looksFinishedLabel(finished, idleDays) : '';
        const ageText = age === null ? 'Open: age unknown' : `Open ${age} ${age === 1 ? 'day' : 'days'}`;
        // The target, once, for the table's cell and the phone's one line.
        const targetNode = reviewQueue ? null : target?.source === 'Not loaded' || target?.source === 'Loading'
          // Targets not read yet, or the read failed: not "no target", and
          // not editable blind over a target that may already exist.
          ? <p className={`${phone ? '' : 'mt-2 '}text-xs text-muted-foreground`}>{target.source === 'Loading' ? 'Target loading…' : 'Target not loaded'}</p>
          : target && onTarget
          ? <button type="button" className={`${focus} ${phone ? 'inline-flex items-center' : 'mt-1'} min-h-11 text-left text-xs ${targetDate ? 'text-foreground decoration-border underline-offset-4 hover:underline' : 'text-muted-foreground hover:text-foreground'}`} onClick={event => { event.currentTarget.focus(); onTarget(row.req.req_id); }} aria-label={`Edit shared target for ${reqLabel}`}>
            {targetDate ? <>Target {targetDate}<span className="text-muted-foreground"> · {targetSourceLabel(target.source)}</span></> : 'Set target start'}
          </button>
          // Nothing to edit here (no shared targets in this workspace): the
          // target as it stands, or that none is known.
          : target
          ? <p className={`${phone ? '' : 'mt-2 '}text-xs text-muted-foreground`}>{targetDate ? <><span className="text-foreground">Target {targetDate}</span> · {targetSourceLabel(target.source)}</> : 'No target start'}</p>
          : <p className={`${phone ? '' : 'mt-2 '}text-xs text-muted-foreground`}>Target start · {row.req.target_start_date && Number.isFinite(row.req.target_start_date.getTime()) ? shortDate(row.req.target_start_date) : 'Not supplied'}</p>;
        // A phone's card answers the page's question first: the role, its
        // counts and people in short lines, the next step, then the pipeline
        // as one strip of boxes (the full cells one switch away). The links
        // and filters a wide row shows beside the names are in its More menu.
        if (phone && !compact) {
          const health = !reviewQueue && evidence ? openReqPipelineHealth(evidence.projection, row.remaining, row.condition === 'Paused') : undefined;
          // The role's coverage, shown where the cells show it: on Current.
          const coverageBadge = health && health.tone !== 'neutral' && metric === 'current' ? <Badge tone={HEALTH_BADGE[health.tone]} title={health.detail}><span className="sr-only">Role coverage · </span>{health.label}</Badge> : null;
          const targetText = reviewQueue ? null
            : !target ? `Target start · ${row.req.target_start_date && Number.isFinite(row.req.target_start_date.getTime()) ? shortDate(row.req.target_start_date) : 'Not supplied'}`
            : target.source === 'Loading' ? 'Target loading…'
            : target.source === 'Not loaded' ? 'Target not loaded'
            : targetDate ? `Target ${targetDate} · ${targetSourceLabel(target.source)}` : 'No target start';
          const canEditTarget = !reviewQueue && !!target && !!onTarget && target.source !== 'Loading' && target.source !== 'Not loaded';
          const personItems = (kind: 'hiringManager' | 'recruiter', id: string, name: string) => [
            ...(onOpenPerson && linkablePersonId(id) ? [{ label: `Open ${name}'s page`, run: () => onOpenPerson(kind, id) }] : []),
            ...(onPerson ? [{ label: `Only ${name}'s roles`, run: () => onPerson(kind, id) }] : []),
          ];
          const menu = <CardMenu title={row.req.req_title} sections={[
            { items: [
              ...(onOpenRole ? [{ label: 'Role page', run: () => onOpenRole(row.req.req_id) }] : []),
              ...(canEditTarget ? [{ label: targetDate ? `Edit target start (${targetDate})` : 'Set target start', run: () => onTarget!(row.req.req_id) }] : []),
            ] },
            ...managers.map(manager => ({ heading: `Hiring manager · ${manager.name}`, items: personItems('hiringManager', manager.id, manager.name) })),
            ...(recruiterId && recruiter ? [{ heading: `Recruiter · ${recruiter}`, items: personItems('recruiter', recruiterId, recruiter) }] : []),
          ]} />;
          const pipelineFor = evidence && !renderPipeline
            ? (variant: 'strip' | 'full') => <PipelineCells evidence={evidence} metric={metric} roleTitle={row.req.req_title} health={health} assessGaps={!pipelineNotAssessed(row.remaining, row.condition === 'Paused')} onSelect={stage => onStage ? onStage(row.req.req_id, stage) : onSelect(row.req.req_id, 'pipeline')} variant={variant} coverageShown={!!coverageBadge} />
            : pipelineCell ? <Disclosure summary={`Pipeline · ${row.applications.length.toLocaleString()} active ${row.applications.length === 1 ? 'application' : 'applications'}`}>{pipelineCell}</Disclosure>
            : <button type="button" aria-label={`Pipeline for ${reqLabel}: ${labels.map((label, index) => `${label} ${pipeline[index]}`).join(', ')}`} onClick={event => open(event, 'pipeline')} className={`${focus} block min-h-11 w-full text-left`}>
              <span className="grid grid-cols-5 gap-1" aria-hidden="true">{pipeline.map((count, index) => <span key={labels[index]} className="min-w-0 text-center">
                <span className={`flex h-9 items-center justify-center rounded-lg text-sm font-semibold tabular-nums ${count ? index === 3 ? 'border border-brand/25 bg-brand/10 text-warning' : 'bg-muted/60 text-foreground' : 'bg-muted/15 text-muted-foreground'}`}>{count.toLocaleString()}</span>
                <span className="mt-1 block text-micro text-muted-foreground">{labels[index]}</span>
              </span>)}</span>
            </button>;
          // The openings it has to fill, and the starts already accepted: each opens the openings view, as on a wide row.
          const summary = <>
            {coverageBadge}
            {reviewQueue
              ? <span className="inline-flex min-h-11 items-center text-xs text-muted-foreground">Talent pool / review queue</span>
              : <button type="button" aria-label={`Opening evidence for ${reqLabel}`} onClick={event => open(event, 'openings')} className={`${focus} inline-flex min-h-11 min-w-11 items-center text-left text-xs font-semibold text-foreground hover:text-primary`}>
                {row.remaining === null ? 'Openings unknown' : `${row.remaining.toLocaleString()} to fill`}
              </button>}
            {!reviewQueue && starts.length > 0 && <>
              <span aria-hidden="true" className="text-xs text-muted-foreground">·</span>
              <button type="button" onClick={event => open(event, 'openings')} aria-label={`${starts.length} pending ${starts.length === 1 ? 'start' : 'starts'} for ${reqLabel}${nextStart ? `, first on ${shortDate(nextStart)}` : ''}`} className={`${focus} inline-flex min-h-11 min-w-11 items-center text-left text-xs text-success hover:text-foreground`}>
                {starts.length === 1 ? '1 starting' : `${starts.length.toLocaleString()} starting, first`}{nextStart ? ` ${shortDate(nextStart)}` : ''}
              </button>
            </>}
          </>;
          const meta = <>
            <div className="text-xs leading-[1.125rem] text-muted-foreground">
              {/* Each part stays whole; a narrow screen breaks between parts. */}
              <p className="break-words"><ReqNumberLink req={row.req} />{row.req.function && <> · <span className="whitespace-nowrap">{row.req.function}</span></>}</p>
              <p className="break-words"><span className="whitespace-nowrap">HM {managers.length ? managers.map(manager => manager.name).join(', ') : 'not supplied'}</span> · <span className="whitespace-nowrap">Rec {recruiter ?? 'not supplied'}</span></p>
              <p className="break-words"><span className="whitespace-nowrap"><span className="text-foreground">{row.lastActivity ? shortDate(row.lastActivity.at) : 'No activity recorded'}</span>{row.lastActivity ? ` · ${row.lastActivity.label}` : ''}</span> · <span className="whitespace-nowrap">{ageText}</span>{targetText && <> · <span className="whitespace-nowrap">{targetText}</span></>}</p>
            </div>
            {!reviewQueue && finished && <p className="mt-1 text-xs text-warning" title={`${finishedText}. ${LOOKS_FINISHED_ADVICE}.`}>{finishedText}. {LOOKS_FINISHED_ADVICE}.</p>}
          </>;
          const next = <button type="button" aria-label={action.label} aria-describedby={`${idBase}-next-${rowIndex}`} onClick={event => open(event, action.section)} className={`${focus} group flex min-h-11 w-full items-start justify-between gap-2 py-1 text-left`}>
            <span className="min-w-0">
              <span className="flex items-start gap-1.5 text-xs font-semibold text-foreground">{action.attention && <span aria-hidden="true" className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />}{action.label}</span>
              <span id={`${idBase}-next-${rowIndex}`} className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{action.attention && <span className="sr-only">Flagged: </span>}{action.evidence.split(' · ').map((part, index) => <React.Fragment key={index}>{index > 0 && ' · '}<span className="whitespace-nowrap">{index === 0 ? leadNumber(part) : part}</span></React.Fragment>)}</span>
            </span>
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" aria-hidden="true" />
          </button>;
          return <PhoneRoleCard key={row.req.req_id} title={row.req.req_title} onOpen={event => open(event, 'overview')} menu={menu} next={next} summary={summary} pipeline={pipelineFor} meta={meta} />;
        }
        // Below xl the row is a card: the role with its two counts beside it,
        // then the pipeline, the activity and the next step. On a phone the
        // card is one column of short lines: the role, "3 to fill · 1 starting
        // Nov 1", the people on one wrapped line, the pipeline, the activity,
        // and the next step last. xl is a real table row, where none of the
        // grid applies.
        return <tr key={row.req.req_id} className={`grid ${phone ? 'grid-cols-1' : live ? 'grid-cols-[auto_auto_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_auto_auto]' : 'grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_auto]'} items-start gap-x-6 gap-y-2 p-4 transition-colors hover:bg-muted/15 sm:gap-x-3 sm:gap-y-4 sm:p-5 xl:table-row xl:p-0`}>
          <td className="col-span-full block min-w-0 align-top sm:col-span-1 xl:table-cell xl:px-5 xl:py-4">
            <button type="button" className={`${focus} min-h-11 text-left text-sm font-semibold leading-snug text-foreground hover:text-primary`} onClick={event => open(event, 'overview')}>{row.req.req_title}</button>
            <div className="flex flex-wrap items-center gap-x-3">
              <p className="break-words text-xs text-muted-foreground"><ReqNumberLink req={row.req} />{row.req.function ? ` · ${row.req.function}` : ''}</p>
              {onOpenRole && <button type="button" onClick={() => onOpenRole(row.req.req_id)} aria-label={`Role page for ${row.req.req_title}`} className={`${focus} inline-flex min-h-11 items-center gap-1 text-xs text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-current md:min-h-0 xl:mt-1`}>Role page<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></button>}
            </div>
            {reviewQueue && <span className="mt-1 inline-block rounded bg-muted px-2 py-1 text-xs text-muted-foreground">Talent pool / review queue</span>}
            {!reviewQueue && finished && <span className="mt-1 block text-xs text-warning" title={`${finishedText}. ${LOOKS_FINISHED_ADVICE}.`}>{finishedText}. {LOOKS_FINISHED_ADVICE}.</span>}
            {phone && !reviewQueue && (
              <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                <button type="button" aria-label={`Opening evidence for ${reqLabel}`} onClick={event => open(event, 'openings')} className={`${focus} min-h-11 text-left font-semibold text-foreground hover:text-primary`}>
                  {row.remaining === null ? 'Openings unknown' : `${row.remaining.toLocaleString()} to fill`}
                </button>
                {starts.length > 0 && <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={event => open(event, 'openings')}
                    aria-label={`${starts.length} pending ${starts.length === 1 ? 'start' : 'starts'} for ${reqLabel}${nextStart ? `, first on ${shortDate(nextStart)}` : ''}`}
                    className={`${focus} min-h-11 text-left text-success hover:text-foreground`}
                  >
                    {starts.length === 1 ? '1 starting' : `${starts.length.toLocaleString()} starting, first`}{nextStart ? ` ${shortDate(nextStart)}` : ''}
                  </button>
                </>}
              </p>
            )}
            {/* Role first, then the name, in two aligned columns: a name never
                wraps into its own label. On a phone, one wrapped line. */}
            {phone ? (
              <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                <span>HM</span>
                {managers.length ? managers.map((manager, index) => <React.Fragment key={manager.id}>{index > 0 && <span aria-hidden="true">,</span>}<span className="text-foreground/80">{person('hiringManager', manager.id, manager.name, manager.ids)}</span></React.Fragment>) : <span>not supplied</span>}
                <span aria-hidden="true">·</span>
                <span>Rec</span>
                {recruiterId && recruiter ? <span className="text-foreground/80">{person('recruiter', recruiterId, recruiter)}</span> : <span>not supplied</span>}
              </p>
            ) : (
              <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
                <dt className={`text-muted-foreground ${onPerson ? 'self-center' : ''}`}>HM</dt><dd className="min-w-0 break-words text-foreground/80">{managers.length ? managers.map((manager, index) => <React.Fragment key={manager.id}>{index > 0 && ', '}{person('hiringManager', manager.id, manager.name, manager.ids)}</React.Fragment>) : 'Not supplied'}</dd>
                <dt className={`text-muted-foreground ${onPerson ? 'self-center' : ''}`}>Recruiter</dt><dd className="min-w-0 break-words text-foreground/80">{recruiterId && recruiter ? person('recruiter', recruiterId, recruiter) : 'Not supplied'}</dd>
              </dl>
            )}
          </td>
          {!phone && <td className="block text-left align-top sm:text-center xl:table-cell xl:px-2 xl:py-4">
            <button type="button" aria-label={`Opening evidence for ${reqLabel}`} onClick={event => open(event, 'openings')} className={`${focus} min-h-11 min-w-11 text-left text-xl font-semibold tabular-nums text-foreground hover:text-primary sm:px-1 sm:text-center`}>
              {reviewQueue ? <span className="text-sm text-muted-foreground" title="Review queues are not counted as hiring openings">—</span> : row.remaining === null ? <span className="text-sm text-muted-foreground">Unknown</span> : row.remaining.toLocaleString()}
            </button>
            <span className="block text-xs text-muted-foreground xl:sr-only">to fill</span>
          </td>}
          {live && !phone && (
            <td className="block text-left align-top sm:text-center xl:table-cell xl:px-2 xl:py-4">
              {starts.length ? (
                <button
                  type="button"
                  onClick={event => open(event, 'openings')}
                  aria-label={`${starts.length} pending ${starts.length === 1 ? 'start' : 'starts'} for ${reqLabel}${nextStart ? `, first on ${shortDate(nextStart)}` : ''}`}
                  className={`${focus} min-h-11 min-w-11 text-left text-success hover:text-foreground sm:px-1 sm:text-center`}
                >
                  <span className="block text-xl font-semibold tabular-nums">{starts.length.toLocaleString()}</span>
                  {nextStart && <span className="block text-xs text-muted-foreground">{shortDate(nextStart)}</span>}
                </button>
              ) : (
                // A true zero, kept quiet: the loudest number in the row
                // should be one that says something.
                <span className="inline-flex min-h-11 items-center text-sm tabular-nums text-muted-foreground">0</span>
              )}
              <span className="block text-xs text-muted-foreground sm:mx-auto sm:max-w-[4.5rem] xl:sr-only">pending {starts.length === 1 ? 'start' : 'starts'}</span>
            </td>
          )}
          <td className="col-span-full block min-w-0 align-top xl:table-cell xl:px-3 xl:py-4">
            {renderPipeline || evidence
              ? pipelineCell && phone && !compact ? <Disclosure summary={`Pipeline · ${row.applications.length.toLocaleString()} active ${row.applications.length === 1 ? 'application' : 'applications'}`}>{pipelineCell}</Disclosure> : pipelineCell
              : <button type="button" aria-label={`Pipeline for ${reqLabel}: ${labels.map((label, index) => `${label} ${pipeline[index]}`).join(', ')}`} onClick={event => open(event, 'pipeline')} className={`${focus} block min-h-11 w-full text-left`}>
                <span className="mb-2 block text-xs text-muted-foreground xl:sr-only">Active pipeline</span>
                <span className="grid grid-cols-5 gap-1" aria-hidden="true">{pipeline.map((count, index) => <span key={labels[index]} className="min-w-0 text-center">
                  <span className={`flex h-9 items-center justify-center rounded-lg text-sm font-semibold tabular-nums ${count ? index === 3 ? 'border border-brand/25 bg-brand/10 text-warning' : 'bg-muted/60 text-foreground' : 'bg-muted/15 text-muted-foreground'}`}>{count.toLocaleString()}</span>
                  <span className="mt-1 block text-xs text-muted-foreground xl:hidden">{labels[index]}</span>
                </span>)}</span>
                <span className="mt-2 block text-xs text-muted-foreground">{row.applications.length.toLocaleString()} active applications</span>
              </button>}
          </td>
          <td className="col-span-full block min-w-0 align-top xl:table-cell xl:px-3 xl:py-4">
            {phone ? (
              // Latest activity, age and target on one wrapped line.
              <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                <span className="text-xs font-medium text-foreground">{row.lastActivity ? shortDate(row.lastActivity.at) : 'No activity recorded'}</span>
                {row.lastActivity && <span>· {row.lastActivity.label}</span>}
                {!compact && <span>· {ageText}</span>}
                {targetNode && <><span aria-hidden="true">·</span>{targetNode}</>}
              </div>
            ) : <>
              <p className="text-xs font-medium text-foreground">{row.lastActivity ? shortDate(row.lastActivity.at) : 'No activity recorded'}</p>
              {row.lastActivity && <p className="mt-1 text-xs text-muted-foreground">{row.lastActivity.label}</p>}
              {!compact && <p className="mt-2 text-xs text-muted-foreground">{ageText}</p>}
              {targetNode}
            </>}
          </td>
          <td className="col-span-full block min-w-0 align-top xl:table-cell xl:px-4 xl:py-4">
            {/* One button for the whole step. An amber dot, not amber text,
                marks a supported attention signal, so the label stays legible
                and the number in the evidence is what the eye lands on. */}
            <button type="button" aria-label={action.label} aria-describedby={!compact ? `${idBase}-next-${rowIndex}` : undefined} onClick={event => open(event, action.section)} className={`${focus} group flex min-h-11 w-full items-start justify-between gap-2 text-left`}>
              <span className="min-w-0">
                <span className="flex items-start gap-1.5 text-xs font-semibold text-foreground">{action.attention && <span aria-hidden="true" className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />}{action.label}</span>
                {!compact && <span id={`${idBase}-next-${rowIndex}`} className="mt-1 block text-xs leading-relaxed text-muted-foreground">{action.attention && <span className="sr-only">Flagged: </span>}{leadNumber(action.evidence)}</span>}
              </span>
              <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" aria-hidden="true" />
            </button>
          </td>
        </tr>;
      })}
    </tbody>
  </table></>;
}
