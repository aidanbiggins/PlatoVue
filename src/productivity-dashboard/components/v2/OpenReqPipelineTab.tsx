/**
 * The role detail's Pipeline section, on the role page and in the Open req
 * status drawer. One grid, then its rows: the same stage boxes as Pipeline at
 * a glance pick a stage, a switch picks who (current, stale, added in 7 days,
 * ever reached), and the table lists them. Then the recorded-stage timings
 * (computed only once their fold opens), the active applications by source,
 * and the role's data checks when any fire. Every figure opens its rows; the
 * method sits behind each panel's ?.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { OpenReqRow } from '../../services/openReqStatusService';
import { OPEN_REQ_INVENTORY_RULE_VERSION } from '../../services/openReqStatusService';
import { activeSourceMix } from '../../services/openReqDiagnostics';
import { buildOperationalStageBaselines } from '../../services/openReqStageBaselines';
import { openReqStageLabel } from '../../services/openReqScan';
import { greenhouseApplicationUrl, greenhouseJobUrl } from '../../services/atsLinks';
import { openReqPipelineHealth, pipelineNotAssessed } from '../../services/openReqPipelineHealth';
import { isReviewQueue } from '../../services/requisitionPurpose';
import { evidenceLookup, evidenceRowOf, evidenceSection, type EvidenceLookup } from '../../services/evidenceRows';
import type { PipelineMetric, PipelineStage, ReqPipelineEvidence } from '../../services/openReqPipelineEvidence';
import type { EvidenceRequest } from '../../types/evidence';
import { dataCheckSection, roleDataChecks, type RoleDataCheck, type RoleDataSignal } from './openReqDataChecks';
import { useDashboard, useMemberAccess } from '../../hooks/dashboardContextObject';
import { canOpenPage } from '../../services/memberAccessRules';
import { ROLE_PANEL_HELP } from '../../help/pageHelp';
import { Button, Disclosure, HelpPopoverButton } from '../common/controls';
import { PanelTitle } from './HeadingsV2';
import { PipelineEvidencePanel } from './OpenReqPipelineIntelligence';
import { SourceMixBars } from './SourceMixBars';
import { DataTableV2, type DataTableColumn } from './table';
import { scrollToTopWithin } from './common/scrollWithin';
import type { SortDirection } from './table/SortableHeaderV2';
import { useEvidence, useEvidenceJump } from './evidence';
import { formatDate, NA } from './format';
import { useIsMobile } from '../../hooks/useIsMobile';
import { DEFAULT_MOBILE_PAGE_SIZE } from './table/MobileCardList';
import { formatUTCDate } from '../../types/onTrackPlanTypes';
import { CandidateLabel, CandidateNamesScope } from './common/CandidateLabel';
import { InAppLink } from './common/InAppLink';
import { relatedPagePath } from './common/RelatedPages';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { useAuth } from '../../../contexts/AuthContext';

export interface OpenReqPipelineTabProps {
  selected: OpenReqRow;
  requisitions: Requisition[];
  events: Event[];
  cutoff: Date;
  evidence?: ReqPipelineEvidence;
  /** The stage the section opens on, or 'all' for every stage (Overview's "All stages →"). */
  initialStage?: PipelineStage | 'all';
  initialMetric?: PipelineMetric;
  /** Scroll the Data checks into view on mount (an entry point opening the detail at its data, initialView 'data'). The Overview footer's "N data checks" opens the evidence drawer instead. */
  focusChecks?: boolean;
  /** The page header shows the role's On-track status: the section leaves out its Role coverage badge (one fill verdict per surface). */
  onTrackInHeader?: boolean;
}

const PAGE = 25;
/** The source an application counts under in the source bars: activeSourceMix's own rule, so a bar's rows add up to its count. */
const sourceOf = (candidate: Candidate) => (typeof candidate.source === 'string' && candidate.source.trim() ? candidate.source.trim() : 'Unknown');
const counted = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** The recorded-stage timings. Mounted only once its fold opens, so a switch to Pipeline runs no whole-history pass. */
function RecordedStageTimings({ selected, requisitions, events, cutoff }: Pick<OpenReqPipelineTabProps, 'selected' | 'requisitions' | 'events' | 'cutoff'>) {
  const stageBaseline = useMemo(() => buildOperationalStageBaselines(requisitions, events, cutoff), [requisitions, events, cutoff]);
  return <ul className="space-y-2">{selected.stages.map(stage => {
    const baseline = stageBaseline(selected.req, stage.name);
    return <li key={stage.name} className="rounded-md bg-muted/30 px-4 py-3">
      <p className="text-sm font-medium text-foreground">{openReqStageLabel(stage.name) === openReqStageLabel(stage.canonical) ? openReqStageLabel(stage.name) : `${openReqStageLabel(stage.name)} → ${openReqStageLabel(stage.canonical)}`} · {counted(stage.count, 'application', 'applications')}</p>
      <p className="mt-1 text-xs tabular-nums text-muted-foreground">Median age {stage.medianAge === null ? NA : `${stage.medianAge} days`} · oldest {stage.oldestAge === null ? NA : `${stage.oldestAge} days`} · ages known for {stage.knownAgeCount} of {stage.count}</p>{/* caption-ok: figure, the stage's ages and their coverage */}
      {baseline
        ? <Disclosure variant="inline" size="sm" className="mt-1 text-muted-foreground" summary={`Usual ${baseline.medianDays.toFixed(1)} days · ${counted(baseline.sampleSize, 'finished wait', 'finished waits')}`}><p>{baseline.cohort} · {formatUTCDate(new Date(baseline.periodStart))} – {formatUTCDate(new Date(baseline.periodEnd))}. {baseline.basis}</p></Disclosure>
        : <p className="mt-1 text-xs text-muted-foreground">No usual time yet: it needs 30 finished waits in this exact stage.</p>/* caption-ok: state, why this stage has no usual time */}
    </li>;
  })}</ul>;
}

/**
 * The fix for unmapped stages, for someone who can open Settings › Stage
 * mapping; nobody else gets a link to a page they cannot open. `onLeave` runs
 * before the move (the evidence drawer closes first, so it never sits over the page).
 */
function StageMappingFix({ onLeave }: { onLeave?: () => void }) {
  const inRouter = useInRouterContext();
  const { canManageMembers } = useAuth();
  return inRouter && canManageMembers ? <StageMappingLink onLeave={onLeave} /> : null;
}
function StageMappingLink({ onLeave }: { onLeave?: () => void }) {
  const navigate = useNavigate();
  return <InAppLink tone="primary" onClick={() => { onLeave?.(); navigate('/settings/stage-mapping'); }}>Open Settings › Stage mapping</InAppLink>;
}
/** Stage history coverage on Data health (its panel's id is stage-history-coverage): how much of each stage's movement the data records. */
function StageHistoryFix({ onLeave }: { onLeave?: () => void }) {
  const inRouter = useInRouterContext();
  const access = useMemberAccess();
  return inRouter && canOpenPage(access, 'diagnose:data-health') ? <StageHistoryLink onLeave={onLeave} /> : null;
}
function StageHistoryLink({ onLeave }: { onLeave?: () => void }) {
  const navigate = useNavigate();
  return <InAppLink tone="primary" onClick={() => { onLeave?.(); navigate(`${relatedPagePath('diagnose:data-health')}#stage-history-coverage`); }}>Open Data health › Stage history coverage</InAppLink>;
}
/** Where a check is put right: Stage mapping for unmapped stages; Data health and the job in Greenhouse, where its journeys are recorded, for partial movement history. */
function DataCheckFixes({ signal, jobUrl, onLeave }: { signal: RoleDataSignal; jobUrl: string | null; onLeave?: () => void }) {
  if (signal.id === 'stage-unmapped') return <StageMappingFix onLeave={onLeave} />;
  if (signal.id === 'movement-history-partial') return <div className="flex flex-wrap gap-x-4">
    <StageHistoryFix onLeave={onLeave} />
    {jobUrl && <a className="inline-flex min-h-11 items-center text-primary underline md:min-h-0" href={jobUrl} target="_blank" rel="noopener noreferrer">Open the job in Greenhouse</a>}
  </div>;
  return null;
}

/** Why a check's count opens nothing: its applications are not the ones a list here holds. */
const CHECK_NOT_LISTED = 'These applications are not listed on this page';

/** The evidence drawer's list of the role's data checks: each one's count (a jump to its rows below), what it means, what to do and where. */
function DataChecksSummary({ checks, jobUrl }: { checks: RoleDataCheck[]; jobUrl: string | null }) {
  const jump = useEvidenceJump();
  const { closeEvidence } = useEvidence();
  return <ul aria-label="Data checks" className="divide-y divide-border/60">{checks.map(({ signal, countText, opens }) => <li key={signal.id} data-rule-id={`${signal.id} · ${OPEN_REQ_INVENTORY_RULE_VERSION}`} className="space-y-2 py-3 first:pt-0 last:pb-0">
    <div className="flex items-start justify-between gap-3">
      <p className="min-w-0 text-sm font-medium text-foreground">{signal.title}</p>
      {countText && (opens
        ? <button type="button" onClick={() => jump(signal.id)} aria-label={`${signal.title}: ${countText}. Go to the applications`} className="inline-flex min-h-11 shrink-0 items-center rounded px-1 text-sm tabular-nums text-foreground underline decoration-dotted underline-offset-4 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{countText}</button>
        : <span title={CHECK_NOT_LISTED} data-no-evidence={CHECK_NOT_LISTED} className="inline-flex min-h-11 shrink-0 items-center text-sm tabular-nums text-muted-foreground">{countText}</span>)}
    </div>
    <p className="text-sm text-muted-foreground">{signal.detail}</p>
    <p className="text-sm text-foreground">{signal.action}</p>
    <DataCheckFixes signal={signal} jobUrl={jobUrl} onLeave={closeEvidence} />
  </li>)}</ul>;
}

/**
 * Every data check on the role in the shared evidence drawer (the Overview
 * footer's "N data checks"): the checks listed with their counts and fixes,
 * then a section of rows for each check whose count the pipeline lists. The
 * same counts as Pipeline's Data checks section, from the same rule.
 */
export function dataChecksRequest(checks: RoleDataCheck[], { roleTitle, lookup, jobUrl }: { roleTitle: string; lookup: EvidenceLookup; jobUrl: string | null }): EvidenceRequest {
  return {
    title: `Data checks · ${checks.length.toLocaleString()}`,
    subtitle: roleTitle,
    description: `The data checks on ${roleTitle}: what each counts, its applications where the pipeline lists them, and where to fix it.`,
    summary: <DataChecksSummary checks={checks} jobUrl={jobUrl} />,
    sections: checks.filter(check => check.opens).map(check => dataCheckSection(check, lookup)),
  };
}

/** Without pipeline evidence: the active applications themselves, sortable, 25 a page (10 on a phone, whose cards are taller). */
function ActiveApplicationsTable({ applications }: { applications: Candidate[] }) {
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'applied', direction: 'asc' });
  const [page, setPage] = useState(0);
  const pageSize = useIsMobile() ? DEFAULT_MOBILE_PAGE_SIZE : PAGE;
  const sorted = useMemo(() => {
    const value = (candidate: Candidate): number | string => sort.column === 'stage' ? openReqStageLabel(candidate.current_stage) : sort.column === 'source' ? sourceOf(candidate) : candidate.applied_at?.getTime() ?? Number.POSITIVE_INFINITY;
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...applications].sort((a, b) => { const x = value(a); const y = value(b); return (typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number)) * dir; });
  }, [applications, sort]);
  const safePage = Math.min(page, Math.max(0, Math.ceil(sorted.length / pageSize) - 1));
  const shown = sorted.slice(safePage * pageSize, safePage * pageSize + pageSize);
  const columns: DataTableColumn<Candidate>[] = [
    { key: 'candidate', header: 'Candidate', render: candidate => <CandidateLabel candidateId={candidate.candidate_id} atsCandidateId={candidate.ats_candidate_id ?? null} /> },
    { key: 'stage', header: 'Stage', sortable: true, render: candidate => <span className="text-foreground">{openReqStageLabel(candidate.current_stage)}</span> },
    { key: 'source', header: 'Source', sortable: true, render: candidate => <span className="text-muted-foreground">{sourceOf(candidate)}</span> },
    { key: 'applied', header: 'Applied', sortable: true, render: candidate => <span className={candidate.applied_at ? 'tabular-nums text-foreground' : 'text-muted-foreground'}>{formatDate(candidate.applied_at)}</span> },
    { key: 'ats', header: 'Greenhouse', render: candidate => { const url = greenhouseApplicationUrl(candidate); return url ? <a className="inline-flex min-h-11 items-center text-primary underline" href={url} target="_blank" rel="noopener noreferrer">Open in Greenhouse</a> : <span className="text-muted-foreground">{NA}</span>; } },
  ];
  return <CandidateNamesScope candidateIds={shown.map(candidate => candidate.candidate_id)}>
    <DataTableV2
      columns={columns}
      data={shown}
      keyExtractor={candidate => candidate.candidate_id}
      sortColumn={sort.column}
      sortDirection={sort.direction}
      onSort={(column, direction) => { setSort({ column, direction }); setPage(0); }}
      density="compact"
      caption="Active applications on this role"
      rowLabel={candidate => candidate.candidate_id}
      noEvidence="Each row is one application; its name opens the candidate."
      pagination={sorted.length > pageSize ? { page: safePage, pageSize, totalItems: sorted.length, onPageChange: setPage } : undefined}
      // One paging control: the pager, at every width (the cards' own Show more is off).
      mobileCards={{ titleKey: 'candidate', subtitleKey: 'stage', primaryKeys: ['source', 'applied', 'ats'], mobilePageSize: 0 }}
    />
  </CandidateNamesScope>;
}

export function OpenReqPipelineTab({ selected, requisitions, events, cutoff, evidence, initialStage, initialMetric, focusChecks = false, onTrackInHeader = false }: OpenReqPipelineTabProps) {
  const { openEvidence } = useEvidence();
  const { state, storeWithReviewQueues } = useDashboard();
  const store = storeWithReviewQueues ?? state.dataStore;
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);
  const roleTitle = selected.req.req_title;
  const paused = selected.condition === 'Paused';
  // The same coverage and gap rule Pipeline at a glance colours its boxes by.
  const reviewQueue = !!store.config && isReviewQueue(selected.req.req_id, store.config);
  const health = evidence && !reviewQueue ? openReqPipelineHealth(evidence.projection, selected.remaining, paused) : undefined;
  const [sourcePage, setSourcePage] = useState(0);
  const sources = useMemo(() => activeSourceMix(selected.applications), [selected.applications]);
  const sourceTotal = sources.reduce((total, source) => total + source.count, 0);
  const safeSourcePage = Math.min(sourcePage, Math.max(0, Math.ceil(sources.length / PAGE) - 1));
  const openAllSources = () => openEvidence({
    title: `Active applications by source · ${sourceTotal.toLocaleString()}`,
    subtitle: roleTitle,
    description: `The active applications on ${roleTitle}, by recorded source. Accepted offers are excluded.`,
    sections: sources.map(source => evidenceSection(`source:${source.source}`, source.source, selected.applications.filter(candidate => sourceOf(candidate) === source.source).map(candidate => evidenceRowOf(candidate, lookup, { at: candidate.applied_at ?? null })), 'Applied', 'source')),
  });
  const openSource = (name: string) => {
    const rows = selected.applications.filter(candidate => sourceOf(candidate) === name);
    openEvidence({
      title: `${name} · ${counted(rows.length, 'active application', 'active applications')}`,
      subtitle: roleTitle,
      description: `The active applications on ${roleTitle} whose recorded source is ${name}. Accepted offers are excluded.`,
      sections: [evidenceSection('source', name, rows.map(candidate => evidenceRowOf(candidate, lookup, { at: candidate.applied_at ?? null })), 'Applied', 'source')],
    });
  };
  const dataChecks = roleDataChecks(selected, evidence);
  // Where a check is looked into: the job in Greenhouse, where its journeys are recorded.
  const jobUrl = greenhouseJobUrl(selected.req);
  const checksRef = useRef<HTMLElement | null>(null);
  // Only the box the detail scrolls in moves (a drawer's body, or the page):
  // scrollIntoView would also scroll every box around it, a phone sheet's
  // fixed shell included, and take its title, close button and tabs away.
  useEffect(() => {
    const target = checksRef.current;
    if (focusChecks && target) scrollToTopWithin(target, { gap: 16, behavior: 'smooth' });
  }, [focusChecks]);
  return <div className="space-y-6">
    {evidence && <PipelineEvidencePanel evidence={evidence} initialStage={initialStage} initialMetric={initialMetric} roleTitle={roleTitle} health={health} coverageInHeader={onTrackInHeader} assessGaps={!pipelineNotAssessed(selected.remaining, paused)} />}
    {!evidence && <section className="space-y-3"><PanelTitle>Active applications</PanelTitle><ActiveApplicationsTable applications={selected.applications} /></section>}
    <Disclosure summary="Recorded-stage timing & historical baselines"><RecordedStageTimings selected={selected} requisitions={requisitions} events={events} cutoff={cutoff} /></Disclosure>
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-2"><PanelTitle>Active applications by source</PanelTitle>{sourceTotal > 0
        ? <button type="button" onClick={openAllSources} aria-label={`${counted(sourceTotal, 'active application', 'active applications')} by source. View the applications`} className="inline-flex min-h-11 items-center rounded px-1 text-sm tabular-nums text-muted-foreground underline decoration-dotted underline-offset-4 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-8">{sourceTotal.toLocaleString()}</button>
        : <span className="text-sm tabular-nums text-muted-foreground">0</span>}</div>
      {sources.length > 0
        ? <SourceMixBars sources={sources.slice(safeSourcePage * PAGE, safeSourcePage * PAGE + PAGE).map(source => ({ name: source.source, count: source.count }))} total={sourceTotal} maximum={sources[0]?.count} onSelect={openSource} actionLabel="View the applications" />
        : <p className="text-sm text-muted-foreground">No active applications on this role.</p>}
      {sources.length > PAGE && <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">Sources page {safeSourcePage + 1} of {Math.ceil(sources.length / PAGE)}</span><Button disabled={safeSourcePage === 0} onClick={() => setSourcePage(safeSourcePage - 1)}>Previous sources</Button><Button disabled={(safeSourcePage + 1) * PAGE >= sources.length} onClick={() => setSourcePage(safeSourcePage + 1)}>Next sources</Button></div>}
    </section>
    {dataChecks.length > 0 && <section ref={checksRef} id="role-data-checks" className="space-y-2" aria-labelledby="role-data-checks-title">
      <div className="flex flex-wrap items-center gap-x-2"><PanelTitle id="role-data-checks-title">Data checks</PanelTitle><HelpPopoverButton help={ROLE_PANEL_HELP.dataChecks} label="What the data checks are" /></div>
      <ul className="divide-y divide-border/60">{dataChecks.map(check => {
        const { signal, countText, opens } = check;
        // The rule and its version stay off the screen; support reads them from the element.
        return <li key={signal.id} data-rule-id={`${signal.id} · ${OPEN_REQ_INVENTORY_RULE_VERSION}`} className="flex items-start gap-3 py-1">
          <Disclosure variant="inline" size="sm" className="min-w-0 flex-1" summaryClassName="text-sm text-foreground hover:text-foreground" summary={signal.title}>
            <div className="space-y-2 pb-2 text-sm">
              <p className="text-muted-foreground">{signal.detail}</p>
              <p className="text-foreground">{signal.action}</p>
              <DataCheckFixes signal={signal} jobUrl={jobUrl} />
            </div>
          </Disclosure>
          {countText && (opens
            ? <button type="button" onClick={() => openEvidence({ title: `${signal.title} · ${countText}`, subtitle: roleTitle, description: signal.detail, sections: [dataCheckSection(check, lookup)] })} aria-label={`${signal.title}: ${countText}. View the applications`} className="inline-flex min-h-11 shrink-0 items-center rounded px-1 text-sm tabular-nums text-foreground underline decoration-dotted underline-offset-4 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-9">{countText}</button>
            : <span title={CHECK_NOT_LISTED} className="inline-flex min-h-11 shrink-0 items-center text-sm tabular-nums text-muted-foreground md:min-h-9">{countText}</span>)}
        </li>;
      })}</ul>
    </section>}
  </div>;
}

export default OpenReqPipelineTab;
