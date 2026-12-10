import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Building2, ChevronDown, Database, History, Inbox, Link2, ListChecks, Search, MoreHorizontal, Info, PauseCircle, Scale } from 'lucide-react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useOrgStructure } from '../../hooks/useOrgStructure';
import { useDataMasking } from '../../contexts/DataMaskingContext';
import { summarizeReportedAge } from '../../services/openReqDiagnostics';
import { hasOpenReqDataGaps, matchesOpenReqDimensions, openReqSort, openReqSortChoices, openReqView, selectOpenReqRows } from '../../services/openReqPresentation';
import { orgMatchIds, orgScopeNodeIds } from '../../services/orgStructureParser';
import { createOpenReqViewSearch } from '../../utils/openReqViewState';
import { buildOpenReqReconciliation } from '../../services/openReqReconciliation';
import type { OpenReqReconciliation as ReconciliationReport } from '../../services/openReqReconciliation';
import type { OrgScopeDepth } from '../../types/orgStructure';
import { Button, Input, Notice, Segmented, Select, Toggle } from '../common/controls';
import { KPICardV2 } from './KPICardV2';
import { OPEN_REQ_STATUS_TILE_HELP } from './kpiTileHelp';
import { looksFinishedReason, LOOKS_FINISHED_ADVICE } from '../../services/enrichment/selectors';
import { assessAllReqHealth } from '../../services/reqHealthService';
import { DEFAULT_HYGIENE_SETTINGS } from '../../types/dataHygieneTypes';
import { MobileKpiGrid } from './MobileKpiGrid';
import { PhoneStatStrip } from './PhoneStatStrip';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuSeparator, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '../../../components/ui/dropdown-menu';
import { HelpDrawer } from '../common/HelpDrawer';
import { TablePagination } from './table';
import { useRetainedOverlayValue } from '../common/overlay/useRetainedOverlayValue';
import { OpenReqPortfolio } from './OpenReqPortfolio';
import type { DetailView } from './OpenReqDetail';
import { lowerFirst, openReqBoxesWords, openReqSortWords, OPENINGS_NO_ROWS } from './openReqWords';
import { SectionTitle } from './HeadingsV2';
import { SubViewHeader, type SubViewHelpContent } from './SubViewHeader';
import { TableSkeletonV2 } from './ChartSkeletonV2';
import { useIsMobile } from '../../hooks/useIsMobile';
import { EmptyStateV2 } from './EmptyStateV2';
import { OpenReqHistory } from './OpenReqHistory';
import { OpenReqDetail } from './OpenReqDetail';
import { OpenReqReconciliation } from './OpenReqReconciliation';
import { OpenReqNextSteps } from './OpenReqNextSteps';
import { openReqSortCount, PIPELINE_METRICS, timingCoverage } from '../../services/openReqPipelineEvidence';
import { pipelineEvidenceFrom } from '../../services/openReqBuild';
import { useOpenReqStatusBuild } from '../../hooks/useOpenReqBuild';
import { rowsScopeKey } from '../../services/sourceFilter';
import { useAssessmentClock } from '../../hooks/useAssessmentClock';
import { groupOpenReqRows, openReqGroupSummary, OPEN_REQ_GROUP_OPTIONS, parseOpenReqGroupBy } from '../../services/openReqGrouping';
import type { PipelineMetric, PipelineStage } from '../../services/openReqPipelineEvidence';
import { PipelineLegend, pipelineMetricDescription } from './OpenReqPipelineIntelligence';
import { PIPELINE_COLUMNS } from '../../services/openReqStageVisibility';
import { PIPELINE_STAGES } from '../../services/openReqPipelineEvidence';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from './common/ViewSheet';
import { useFlashStatus } from './common/FlashStatus';
import { SharedTargetsNotice } from './common/SharedTargetsNotice';
import { hiringManagerPath, linkablePersonId, recruiterPath, rolePath } from '../../routes/entityPaths';
import { personLineProps, useReportingLinesOn } from './common/personLine';
import { useOpenReqTargets } from '../../hooks/useOpenReqTargets';
import { useAtsSyncStatus } from '../../hooks/useAtsSyncStatus';
import { resolveReqTarget } from '../../services/openReqTargets';
import type { OpenReqRow } from '../../services/openReqStatusService';
import { OpenReqTargetEditor } from './OpenReqTargetEditor';
import { hiringRequisitions, isReviewQueue } from '../../services/requisitionPurpose';
import { OpenReqPurposeEditor } from './OpenReqPurposeEditor';
import { OpenReqReviewQueues } from './OpenReqReviewQueues';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../services/evidenceRows';
import { useEvidence } from './evidence';
import type { Requisition } from '../../types/entities';
import { formatDateTime } from './format';
import { availableRelatedPages } from './pageMeta';
import { useAuth } from '../../../contexts/AuthContext';
import { OPEN_REQ_STATUS_HELP } from '../../help/pageHelp';

/** Stand-ins while the build runs; the page shows its skeleton, not these. */
const NO_ROWS: OpenReqRow[] = [];
const NO_EVIDENCE = pipelineEvidenceFrom(new Map(), []);

/** The toolbar switches at the 44px height of the Group by and search fields beside them. */
const TOOLBAR_SEGMENTED = 'max-w-full';
/** The sort choices in the Tools menu, in the words the menu uses. */
const SORT_OPTIONS: Array<[string, string]> = [['priority', 'Needs attention first'], ['title', 'Role name'], ['openings', 'Most openings'], ['activity', 'Latest activity']];
/** The sort on screen, named for the Tools menu's group label. Stage and pending-start sorts come from the table's column headers. */
const sortLabel = (sort: string) => SORT_OPTIONS.find(([value]) => value === sort)?.[1]
  ?? (sort === 'starts' ? 'Pending starts' : PIPELINE_COLUMNS.find(column => `stage:${column.key}` === sort)?.label ?? 'Needs attention first');
/** A dash drawn as a sample chip, the way the pipeline key draws its 3/10, so it reads as a cell value and not as punctuation. */
const DASH_SAMPLE = <span className="inline-block rounded-md bg-muted/50 px-1.5 text-xs font-semibold tabular-nums text-foreground">&mdash;</span>;

/** The account a hiring-manager or recruiter group is keyed by ('hm:<id>' / 'rec:<id>'), for the reporting-line card. */
function groupPersonId(key: string): string | null {
  if (!key.startsWith('hm:') && !key.startsWith('rec:')) return null;
  const id = key.slice(key.indexOf(':') + 1);
  return id !== 'none' && linkablePersonId(id) ? id : null;
}

export default function OpenReqStatus() {
  const { state, updateConfig, updateFilters, storeWithReviewQueues } = useDashboard();
  // A phone (below 768, where the shell shows its phone chrome): the page's
  // tools in the header's one More menu, three counts in one row, then search
  // and one View button over a sheet that holds which roles are listed and how.
  const phone = useIsMobile();
  const linesOn = useReportingLinesOn();
  const navigate = useNavigate();
  // Review queues are out of every other screen's rows; this page lists them
  // behind its toggle and restores them, so it reads the store that keeps them.
  const dataStore = storeWithReviewQueues ?? state.dataStore;
  const structure = useOrgStructure();
  const { canManageMembers } = useAuth();
  const { mask } = useDataMasking();
  const [params, setParams] = useSearchParams();
  const rootId = params.get('orgRoot') || '';
  const requestedWorkspace = params.get('workspace');
  const invalidSharedView = params.has('reqView') && (params.get('reqView') !== '1' || !requestedWorkspace);
  const wrongWorkspace = !!requestedWorkspace && requestedWorkspace !== structure.orgId;
  const requestedDepth = params.get('orgDepth');
  const depth: OrgScopeDepth = requestedDepth === 'own' || requestedDepth === 'direct' ? requestedDepth : 'all';
  const search = params.get('reqSearch') || '';
  const showPaused = params.get('paused') === '1';
  const showReviewQueues = params.get('reviewQueues') === '1';
  const [purposeMessage, setPurposeMessage] = useState('');
  const [undoReqId, setUndoReqId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState('');
  const restoreRequest = useRef<object | null>(null);
  // Restore/undo state belongs to one workspace. A fresh scope token is
  // minted in the render where the workspace changes, so a restore that
  // resolves late is ignored and the banner, error and pending request are
  // cleared before anything from the old workspace can be reused.
  const [purposeScope, setPurposeScope] = useState(() => ({ orgId: structure.orgId }));
  if (purposeScope.orgId !== structure.orgId) setPurposeScope({ orgId: structure.orgId });
  const latestPurposeScope = useRef(purposeScope);
  latestPurposeScope.current = purposeScope;
  useEffect(() => { setPurposeMessage(''); setUndoReqId(null); setRestoringId(null); setRestoreError(''); restoreRequest.current = null; }, [purposeScope]);
  useEffect(() => () => { restoreRequest.current = null; }, []);
  const reviewQueues = useMemo(() => dataStore.requisitions.filter(req => isReviewQueue(req.req_id, dataStore.config)).sort((first, second) => first.req_title.localeCompare(second.req_title) || first.req_id.localeCompare(second.req_id)), [dataStore.requisitions, dataStore.config]);
  const undoReq = reviewQueues.find(req => req.req_id === undoReqId);
  const restoreHiring = async (req: Requisition): Promise<boolean> => {
    if (restoreRequest.current || wrongWorkspace || invalidSharedView || !reviewQueues.some(queue => queue.req_id === req.req_id)) return false;
    const request = {};
    restoreRequest.current = request;
    const current = () => latestPurposeScope.current === purposeScope && restoreRequest.current === request;
    setRestoringId(req.req_id); setRestoreError('');
    try {
      const config = dataStore.config;
      const result = await updateConfig({ ...config, requisitionPurposes: { ...config.requisitionPurposes, [req.req_id]: 'hiring' }, lastUpdated: new Date() });
      if (!current()) return false;
      if (!result.saved) { setRestoreError(result.error || 'Could not restore this requisition. Please retry.'); return false; }
      // A phone says it in a moment's flash over the tab bar, not a notice above the list.
      if (phone) { setPurposeMessage(''); flash('Restored to hiring'); }
      else setPurposeMessage(`${req.req_title} restored to hiring for your workspace. It counts in the hiring portfolio and benchmarks again; existing portfolio filters still apply.`);
      setUndoReqId(null);
      return true;
    } catch {
      if (current()) setRestoreError('Restore was not confirmed. Please retry; this queue has not been removed from the list.');
      return false;
    } finally {
      if (current()) { restoreRequest.current = null; setRestoringId(null); }
    }
  };
  // Called only after the editor confirmed the save. The banner keeps the
  // role's name; Undo appears for a review-queue save and reuses the same
  // shared-config restore path as the Review queues list.
  const onPurposeSaved = (req: Requisition, reviewQueue: boolean) => {
    setDetailOpen(false); setSelectedId(null);
    setRestoreError('');
    setUndoReqId(reviewQueue ? req.req_id : null);
    // A phone: a save that can be undone stays as one short line above the
    // totals (it answers the reader's last action); a plain save is a flash.
    if (phone && !reviewQueue) { setPurposeMessage(''); flash('Saved as a hiring role'); return; }
    setPurposeMessage(reviewQueue
      ? phone
        ? `${req.req_title} is now a review queue, out of hiring totals. Undo, or restore it later from More › Review queues.`
        : `${req.req_title} saved for your workspace as a talent pool / review queue. It is out of the hiring portfolio and benchmarks. Undo here, or restore it any time from Review queues at the top of the page.`
      : `${req.req_title} saved for your workspace as a hiring role. It counts in the hiring portfolio and benchmarks again.`);
  };
  const view = openReqView(params.get('view'));
  const sort = openReqSort(params.get('sort'));
  const [page, setPage] = useState(0);
  // A new page starts at its first row: the portfolio's top comes into view
  // under the sticky filter bar instead of leaving you at the bottom.
  const portfolioTop = useRef<HTMLElement | null>(null);
  const goToPage = (next: number) => { setPage(next); portfolioTop.current?.scrollIntoView?.({ block: 'start' }); };
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailView, setDetailView] = useState<DetailView>('overview');
  const pipelineMetric: PipelineMetric = PIPELINE_METRICS.find(item => item.value === params.get('pipeline'))?.value || 'current';
  const [detailStage, setDetailStage] = useState<PipelineStage | undefined>();
  const [notesOpen, setNotesOpen] = useState(false);
  // A phone's View options sheet, and its review queues list (opened from More).
  const [viewSheetOpen, setViewSheetOpen] = useState(false);
  const [queuesOpen, setQueuesOpen] = useState(false);
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  const pendingTool = useRef<(() => void) | null>(null);
  useEffect(() => { pendingTool.current = null; }, [structure.orgId]);
  const afterToolsClose = (action: () => void) => { pendingTool.current = action; };
  const [shared, setShared] = useState('');
  // The explicit "Only their roles" button says what it did (this page has no toast).
  const [personFilterMessage, setPersonFilterMessage] = useState('');
  const [shareFallback, setShareFallback] = useState('');
  // A phone says a copy worked in a moment's flash over the tab bar, not a notice above the list.
  const flash = useFlashStatus();
  useEffect(() => { setShared(''); setShareFallback(''); }, [params, state.filters]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  useEffect(() => { setStepsOpen(false); }, [structure.orgId]);
  const [reconciliation, setReconciliation] = useState<ReconciliationReport | null>(null);
  const [reconciliationOpen, setReconciliationOpen] = useState(false);
  useEffect(() => { setReconciliation(null); setReconciliationOpen(false); }, [structure.orgId]);
  // The assessment clock: set when the page opens and again when new data
  // loads. Read straight from the load, not set by an effect after mount,
  // which made every visit build the whole inventory twice.
  const clock = useAssessmentClock(dataStore.lastImportAt);
  const hiringReqs = useMemo(() => hiringRequisitions(dataStore.requisitions, dataStore.config), [dataStore.requisitions, dataStore.config]);
  // The inventory and every role's pipeline evidence are whole-dataset
  // builds; they run in the Open Req build worker and the page shows its
  // skeleton until the first is back. A rebuild keeps the last one on screen
  // with the clock it was built at.
  const { build, cutoff, refreshing } = useOpenReqStatusBuild(dataStore, dataStore.config, clock, rowsScopeKey(state.filters, state.datasetEpoch));
  const inventory = build?.inventory ?? NO_ROWS;
  const pipelineEvidence = build?.pipelineEvidence ?? NO_EVIDENCE;
  const targets = useOpenReqTargets(build ? structure.orgId : undefined, inventory.map(row => row.req.req_id));
  const [targetId, setTargetId] = useState<string | null>(null);
  useEffect(() => { setTargetId(null); }, [structure.orgId]);
  // The editor keeps its last record while it animates out, so closing it does
  // not make the panel disappear mid-transition. `open` follows the live
  // selection; the retained record only supplies what is still on screen.
  const targetRow = inventory.find(row => row.req.req_id === targetId) || null;
  const retainedTargetRow = useRetainedOverlayValue(targetRow);
  // Shared targets live in the workspace. Without one (a local import) the
  // row shows the source or SLA target and nothing to edit; with one, a row
  // waits for the read, and a failed read says so once, above the table.
  const sharedTargets = !!structure.orgId;
  const targetFor = (row: OpenReqRow) => !sharedTargets
    ? resolveReqTarget(row.req, dataStore.config, undefined)
    : targets.ready ? resolveReqTarget(row.req, dataStore.config, targets.values.get(row.req.req_id))
    : { date: null, source: targets.error ? 'Not loaded' as const : 'Loading' as const };
  const nodes = structure.version?.payload.nodes;
  const root = nodes?.find(node => node.id === rootId);
  const scopeIds = useMemo(() => nodes && rootId ? orgScopeNodeIds(nodes, rootId, depth) : null, [nodes, rootId, depth]);
  const scopedManagers = useMemo(() => new Set(Object.entries(structure.version?.payload.matches || {}).filter(([nodeId]) => scopeIds?.has(nodeId)).flatMap(([, accountIds]) => orgMatchIds(accountIds))), [structure.version, scopeIds]);
  const scoped = useMemo(() => inventory.filter(row => {
    if (!showReviewQueues && isReviewQueue(row.req.req_id, dataStore.config)) return false;
    if (wrongWorkspace || invalidSharedView || !matchesOpenReqDimensions(row, state.filters)) return false;
    if (rootId && (!root || !row.ownershipVerified || !row.managerIds.some(id => scopedManagers.has(id)))) return false;
    return `${row.req.req_title} ${row.req.req_number || ''} ${row.req.req_id}`.toLowerCase().includes(search.toLowerCase());
  }), [inventory, state.filters, rootId, root, scopedManagers, search, wrongWorkspace, invalidSharedView, showReviewQueues, dataStore.config]);
  const visible = useMemo(() => selectOpenReqRows(scoped, view, showPaused, sort, (row, by) => openReqSortCount(pipelineEvidence(row), by, pipelineMetric)), [scoped, view, showPaused, sort, pipelineEvidence, pipelineMetric]);
  const active = scoped.filter(row => row.condition !== 'Paused' && !isReviewQueue(row.req.req_id, dataStore.config));
  const queueCount = visible.filter(row => isReviewQueue(row.req.req_id, dataStore.config)).length;
  const ageSummary = useMemo(() => summarizeReportedAge(scoped.filter(row => !isReviewQueue(row.req.req_id, dataStore.config)), cutoff), [scoped, cutoff, dataStore.config]);
  const known = active.filter(row => row.remaining !== null);
  const attentionCount = active.filter(row => row.condition === 'Needs attention').length;
  const pausedCount = scoped.filter(row => row.condition === 'Paused' && !isReviewQueue(row.req.req_id, dataStore.config)).length;
  const dataCount = active.filter(hasOpenReqDataGaps).length;
  // ATS-Open roles that look finished (all openings hired, or long idle): still counted as open.
  const finishedCount = active.filter(row => looksFinishedReason(row.req) !== null).length;
  // Days since last candidate activity for the roles that look idle, by Data health's measure.
  const idleDaysByReq = useMemo(() => {
    const idle = scoped.filter(row => looksFinishedReason(row.req) === 'idle').map(row => row.req);
    if (idle.length === 0) return new Map<string, number | null>();
    return new Map(assessAllReqHealth(idle, dataStore.candidates, dataStore.events, DEFAULT_HYGIENE_SETTINGS, cutoff).map(a => [a.reqId, a.daysSinceLastActivity] as const));
  }, [scoped, dataStore.candidates, dataStore.events, cutoff]);
  const matchedAccounts = useMemo(() => new Set(Object.values(structure.version?.payload.matches || {}).flatMap(orgMatchIds)), [structure.version]);
  const unresolvedScope = rootId ? inventory.filter(row => !row.ownershipVerified || !row.managerIds.some(id => matchedAccounts.has(id))).length : 0;
  const selected = visible.find(row => row.req.req_id === selectedId);
  const users = useMemo(() => new Map(dataStore.users.map(user => [user.user_id, user.name])), [dataStore.users]);
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(dataStore.requisitions, dataStore.users), [dataStore.requisitions, dataStore.users]);
  // The open-role count opens the requisitions it counted, each beside the
  // active applications recorded on it — the same rows the portfolio counted,
  // never re-derived. Openings are requisition records, so the openings number
  // beside it has no rows to open and says so in its own words instead.
  const openRoles = () => openEvidence({
    title: 'Open roles',
    subtitle: 'Open req status',
    description: `The ${active.length.toLocaleString()} open ${active.length === 1 ? 'requisition' : 'requisitions'} in this scope, with the active applications recorded on each. Paused roles and review queues are excluded.`,
    sections: [{
      ...evidenceSection('roles', 'Open roles', active.flatMap(row => row.applications.map(candidate => evidenceRowOf(candidate, lookup, { at: candidate.applied_at ?? null }))), 'Applied', 'reqSummary'),
      requisitions: active.map(row => ({ reqId: row.req.req_id, reqNumber: row.req.req_number ?? null, reqTitle: row.req.req_title ?? null })),
      countHeader: 'Active applications',
    }],
    note: 'The total counts requisitions. Applications are supporting context, not openings or hires; a role with no recorded application still counts as open.',
  });
  const openingsPartial = known.length > 0 && known.length < active.length;
  const openingsLabel = openingsPartial ? `Known openings · ${known.length} of ${active.length} roles` : 'Openings to fill';
  const openingsKnown = Boolean(known.length || !active.length);
  const openingsValue = openingsKnown ? known.reduce((sum, row) => sum + (row.remaining || 0), 0).toLocaleString() : 'Unknown';
  const openOpenings = () => openEvidence({
    title: openingsLabel,
    subtitle: 'Open req status',
    description: OPENINGS_NO_ROWS,
    sections: [],
    // A phone's drawer folds its description away, so the reason there are no rows leads the drawer instead.
    ...(phone ? { summary: <p className="text-sm text-muted-foreground">{OPENINGS_NO_ROWS}</p> } : {}),
  });
  const update = (key: string, value: string) => {
    setParams(current => { const next = new URLSearchParams(current); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
    setPage(0); setShared('');
  };
  // The help, with this scope's live numbers under the rules: one source for
  // the header's "?" and for Tools › How to read this view.
  const help: SubViewHelpContent = {
    ...OPEN_REQ_STATUS_HELP,
    howItWorks: (
      <>
        <p>{OPEN_REQ_STATUS_HELP.howItWorks}</p>
        <p className="mt-3"><span className="font-medium">Reading the pipeline boxes. </span></p>
        <PipelineLegend className="mt-2 flex-col !items-start" />
        <p className="mt-3">
          <span className="font-medium">This scope. </span>
          Opening states are resolved for {known.length} of {active.length} open roles.
          {' '}Reported role age: median {ageSummary.median === null ? 'unknown' : `${ageSummary.median} calendar days`}; {ageSummary.eligible} of {ageSummary.total} non-paused roles have a usable open date. UTC calendar days; historical holds are not deducted, and source job dates can move, so this is not verified active-open age or time to fill.
          {rootId && ` ${scopedManagers.size} linked Greenhouse accounts in this branch; ${unresolvedScope} inventory records have unresolved ownership or hierarchy linkage and are not silently assigned here.`}
          {rootId && !root && ' This link’s leader is not in the current structure. No other leader has been substituted.'}
          {structure.version && ` Structure version ${structure.version.revision} · Export as of ${structure.version.payload.asOf}.`}
          {structure.error && ` ${structure.error}`}
          {' '}Assessed {formatDateTime(cutoff)} from loaded data. Roles where some checks are unavailable are listed under {phone ? 'View › Show › Data gaps' : 'Tools › Data gaps'}.
        </p>
      </>
    ),
  };
  // Group by (the Leader view's choices): rows keep the chosen sort inside
  // each group, and a page shows the headings of the groups it holds.
  const groupBy = parseOpenReqGroupBy(params.get('group'));
  const groups = useMemo(() => groupOpenReqRows(visible, groupBy, {
    nameOf: id => { const name = users.get(id); return name ? mask(name) : null; },
    evidenceFor: pipelineEvidence,
  }), [visible, groupBy, users, mask, pipelineEvidence]);
  const ordered = useMemo(() => groups.flatMap(group => group.rows), [groups]);
  const groupOf = useMemo(() => new Map(groups.flatMap(group => group.rows.map(row => [row.req.req_id, group] as const))), [groups]);
  const totalPages = Math.max(1, Math.ceil(ordered.length / 25));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = useMemo(() => ordered.slice(safePage * 25, safePage * 25 + 25), [ordered, safePage]);
  const pageSegments = useMemo(() => {
    const segments: Array<{ group: (typeof groups)[number]; rows: typeof pageRows }> = [];
    for (const row of pageRows) {
      const group = groupOf.get(row.req.req_id)!;
      const last = segments[segments.length - 1];
      if (last && last.group === group) last.rows.push(row); else segments.push({ group, rows: [row] });
    }
    return segments;
  }, [pageRows, groupOf]);
  // Stale is a waiting time, so it needs a verified stage-entry date. While
  // Greenhouse's stage-entry backfill is still running most applications have
  // none, every stale cell renders a dash, and the table reads as if nothing
  // is happening. Count the gap over exactly the rows on screen and say it.
  const timingMetric = pipelineMetric === 'stale';
  const coverage = useMemo(() => timingMetric ? timingCoverage(pageRows.map(row => pipelineEvidence(row))) : null, [timingMetric, pageRows, pipelineEvidence]);
  const timingIncomplete = !!coverage && coverage.current > 0 && coverage.assessed < coverage.current;
  // Polled only while that gap is on screen, so the page adds no background
  // query to a view whose timing is already complete.
  const sync = useAtsSyncStatus(structure.orgId ?? null, timingIncomplete);
  const stageDatesSyncing = sync.inProgress && sync.active?.resource === 'application_stages';
  const selectRole = (id: string, section: DetailView = 'overview') => { setSelectedId(id); setDetailStage(undefined); setDetailView(section); setDetailOpen(true); };
  const share = async () => {
    setShareFallback('');
    if (!structure.orgId || wrongWorkspace || invalidSharedView) {
      setShared('Choose the matching workspace and a valid view before sharing.');
      return;
    }
    const url = new URL(window.location.href);
    // The router's params are the view on screen — including the pipeline
    // metric — so the link is built from them, not from the address bar.
    url.search = createOpenReqViewSearch(params.toString(), state.filters, structure.orgId);
    url.hash = '';
    try {
      await navigator.clipboard.writeText(url.toString());
      if (phone) flash('Link copied');
      else setShared('Live view copied, including organization scope, dimension filters and search. Sign-in and workspace access are required; this is not a frozen snapshot.');
    } catch { setShareFallback(url.toString()); setShared('Automatic copying is unavailable. Select and copy this complete view link instead. Workspace access is still required.'); }
  };
  // The no-scope case is "Whole workspace" here as on Leader View and Ask PlatoVue: one phrase for one set.
  const scopeLabel = root ? `${mask(root.name)} · ${depth === 'all' ? 'full reporting chain' : depth === 'direct' ? 'own + direct reports' : 'own requisitions'}` : rootId ? 'Reporting leader unavailable' : state.filters.hiringManagerIds?.length ? 'Selected hiring managers and teams' : 'Whole workspace';
  const initialLoading = (state.isLoading && !dataStore.requisitions.length) || !build;
  const sortChoices = openReqSortChoices(true, pipelineEvidence.visibleStages ?? PIPELINE_STAGES);
  // The sheet and the menu-opened list are a phone's; a screen that grows past one drops them.
  useEffect(() => { if (!phone) { setViewSheetOpen(false); setQueuesOpen(false); } }, [phone]);
  // What the View sheet is set to, always said in one line under the toolbar:
  // a choice changes the words in place and never moves the list.
  // Whose roles these are: one hiring manager by name, else the scope.
  const scopeText = state.filters.hiringManagerIds?.length === 1 && !rootId ? mask(users.get(state.filters.hiringManagerIds[0]) || 'Selected hiring manager') : scopeLabel;
  const shownLabel = { all: 'All roles', attention: 'Needs attention', data: 'Data gaps', paused: 'Paused roles' }[view];
  // Paused roles are listed only where the list can hold them (All roles, Data gaps).
  const pausedListed = showPaused && (view === 'all' || view === 'data');
  const included = [pausedListed ? ' + paused' : '', showReviewQueues ? ` + ${queueCount.toLocaleString()} review ${queueCount === 1 ? 'queue' : 'queues'}` : ''].join('');
  // On a phone this line is the page's one statement of what the list holds:
  // whose roles (only when narrowed), which ones, then sort, group and what
  // the boxes count when that is not the default. Short words, so a long
  // state still fits its two lines at 360px ("most at HM screen first").
  const viewState = [
    // Several managers are "Selected hiring managers" here, as on Leader View: the short form keeps the line to two lines.
    rootId || (state.filters.hiringManagerIds?.length ?? 0) <= 1 ? (scopeText === 'Whole workspace' ? '' : scopeText) : 'Selected hiring managers',
    `${shownLabel}${included}`,
    openReqSortWords(sort, sortChoices.find(choice => choice.value === sort)?.label ?? (PIPELINE_COLUMNS.some(column => `stage:${column.key}` === sort) ? `Most at ${sortLabel(sort)}` : sortLabel(sort))),
    groupBy !== 'none' ? `grouped by ${lowerFirst(OPEN_REQ_GROUP_OPTIONS.find(option => option.value === groupBy)?.label ?? groupBy)}` : '',
    openReqBoxesWords(pipelineMetric, PIPELINE_METRICS.find(item => item.value === pipelineMetric)?.label ?? pipelineMetric),
  ].filter(Boolean).join(' · ');
  const relatedIds = availableRelatedPages('tab:open-req-status', { onTrackPlan: !!dataStore.config.featureFlags?.onTrackPlanV1, funnelReport: canManageMembers && !!structure.version?.payload });
  // A link under the list switches the list, then brings its top into view.
  const showView = (next: string) => { update('view', next); if (phone) portfolioTop.current?.scrollIntoView?.({ block: 'start' }); };
  // A dash in the key is the stale cell's own mark, drawn as a sample.
  const legend = pipelineMetric === 'current' ? <PipelineLegend brief /> : <p className="text-xs leading-relaxed text-muted-foreground">{pipelineMetricDescription[pipelineMetric].split('—').map((part, index) => <React.Fragment key={index}>{index > 0 && DASH_SAMPLE}{part}</React.Fragment>)}</p>;
  const reconcile = () => {
    if (!structure.orgId || wrongWorkspace || invalidSharedView || state.isLoading) return;
    setReconciliation(buildOpenReqReconciliation(visible, {
      workspaceId: structure.orgId,
      assessedAt: cutoff.toISOString(),
      loadedAt: dataStore.lastImportAt?.toISOString() || null,
      preparedAt: new Date().toISOString(),
      scope: `${scopeLabel} · ${{ all: 'All roles', attention: 'Needs attention', data: 'Data gaps', paused: 'Paused roles' }[view]} · ${view === 'paused' ? 'Paused roles only' : showPaused ? 'Paused roles included' : 'Paused roles excluded'}`,
      viewDefinition: createOpenReqViewSearch(params.toString(), state.filters, structure.orgId),
      structureRevision: structure.version?.revision ?? null,
      freshness: state.freshness.state,
    }));
    setReconciliationOpen(true);
  };
  return <div className="mx-auto max-w-[1600px] space-y-4 pb-16">
    {/* The subtitle says what the page is for; who it covers is the scope
        line under it, as the scope is stated on every page. */}
    <SubViewHeader
      title="Open req status"
      navId="tab:open-req-status"
      // A phone states the scope in the line under the search (only when it
      // is narrowed); its page tools and the related pages are the header's
      // one ⋯ menu.
      notice={<p className="text-xs text-muted-foreground">Scope: {scopeText}</p>}
      phoneNotice={null}
      related={relatedIds}
      helpContent={help}
      moreRef={toolsTrigger}
      moreItems={[
        { label: 'Next useful steps', icon: <ListChecks aria-hidden="true" />, onSelect: () => setStepsOpen(true), disabled: initialLoading || wrongWorkspace || invalidSharedView },
        { label: 'Inventory history', icon: <History aria-hidden="true" />, onSelect: () => setHistoryOpen(true) },
        { label: 'Reconcile counts', icon: <Scale aria-hidden="true" />, onSelect: reconcile, disabled: state.isLoading || !structure.orgId || wrongWorkspace || invalidSharedView },
        ...(reviewQueues.length > 0 ? [{ label: `Review queues (${reviewQueues.length.toLocaleString()})`, icon: <Inbox aria-hidden="true" />, onSelect: () => setQueuesOpen(true), disabled: wrongWorkspace || invalidSharedView }] : []),
        // Copied inside the tap itself: Safari allows the clipboard only there.
        { label: 'Copy link to this view', icon: <Link2 aria-hidden="true" />, onSelect: () => void share(), immediate: true },
      ]}
      phoneActions={null}
      actions={<div className="flex flex-wrap items-center gap-1">
        <OpenReqReviewQueues key={structure.orgId || 'no-workspace'} queues={wrongWorkspace || invalidSharedView ? [] : reviewQueues} savingId={restoringId} error={restoreError} disabled={wrongWorkspace || invalidSharedView} onRestore={restoreHiring} />
        <Button variant="ghost" icon={Link2} onClick={() => void share()}><span className="sr-only sm:not-sr-only">Copy link</span></Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button ref={toolsTrigger} variant="secondary" aria-label="Portfolio tools"><MoreHorizontal className="h-5 w-5" aria-hidden="true" /><span className="sr-only sm:not-sr-only">Tools</span><ChevronDown className="hidden h-4 w-4 sm:block" aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64" onCloseAutoFocus={event => { const action = pendingTool.current; pendingTool.current = null; if (action) { event.preventDefault(); toolsTrigger.current?.focus(); action(); } }}>
            <DropdownMenuItem className="min-h-11" onSelect={() => afterToolsClose(() => setStepsOpen(true))} disabled={initialLoading || wrongWorkspace || invalidSharedView}><ListChecks aria-hidden="true" />Next useful steps</DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onSelect={() => afterToolsClose(() => setHistoryOpen(true))}><History aria-hidden="true" />Inventory history</DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" disabled={state.isLoading || !structure.orgId || wrongWorkspace || invalidSharedView} onSelect={() => afterToolsClose(reconcile)}><Scale aria-hidden="true" />Reconcile counts</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="min-h-11" onSelect={() => update('view', 'data')}><Database aria-hidden="true" />Data gaps</DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onSelect={() => update('view', 'paused')}><PauseCircle aria-hidden="true" />Paused roles</DropdownMenuItem>
            <DropdownMenuCheckboxItem className="min-h-11" checked={showPaused} disabled={view === 'paused'} onCheckedChange={checked => update('paused', checked ? '1' : '')}>Include paused</DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="min-h-11" onSelect={() => afterToolsClose(() => setNotesOpen(true))}><Info aria-hidden="true" />How to read this view</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Sort: {sortLabel(sort)}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={sort} onValueChange={value => update('sort', value)} aria-label="Sort requisitions">
              {SORT_OPTIONS.map(([value, label]) => <DropdownMenuRadioItem key={value} value={value} className="min-h-11">{label}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>}
    />
    {shared && <Notice action={<Button variant="ghost" onClick={() => { setShared(''); setShareFallback(''); }}>Dismiss</Button>}>{shareFallback ? <><span className="block">{shared}</span><Input className="mt-2" aria-label="Shared view link" readOnly value={shareFallback} onFocus={event => event.currentTarget.select()} /></> : shared}</Notice>}
    {/* These answer the reader's last action (or block the page), so they stay
        above the totals on a phone too; there each is one compact line. */}
    {personFilterMessage && <Notice role="status" compact={phone} action={<Button variant="ghost" onClick={() => setPersonFilterMessage('')}>Dismiss</Button>}>{personFilterMessage}</Notice>}
    {purposeMessage && <Notice compact={phone} action={undoReq && !wrongWorkspace && !invalidSharedView ? <Button variant="secondary" disabled={!!restoringId} aria-label={`Undo: restore ${undoReq.req_title} to hiring`} onClick={() => void restoreHiring(undoReq)}>{restoringId === undoReq.req_id ? 'Undoing…' : 'Undo'}</Button> : undefined}>{purposeMessage}</Notice>}
    {restoreError && undoReq && <Notice tone="danger">{restoreError}</Notice>}
    {sharedTargets && targets.error && (phone
      ? <SharedTargetsNotice onRetry={targets.reload} />
      : <Notice tone="warning" title="Shared target dates did not load" action={<Button variant="secondary" onClick={() => void targets.reload()}>Retry</Button>}>Each role shows "Target not loaded" until they do; nothing has been changed.</Notice>)}
    {invalidSharedView && <Notice tone="warning" role="alert">This shared view is incomplete or uses an unsupported version. Ask its sender to copy a new link; no substitute inventory is shown.</Notice>}
    {wrongWorkspace && <Notice tone="warning" role="alert">This link belongs to a different workspace. Switch to that workspace using your account menu; this page will not substitute another organization’s inventory.</Notice>}
    {initialLoading ? <div className="space-y-4" aria-busy="true">
      <div aria-hidden="true" className="glass-panel grid animate-pulse grid-cols-3 divide-x divide-border py-3 md:w-[30rem]">{[0, 1, 2].map(cell => <div key={cell} className="space-y-2 px-4 md:px-5"><div className="h-3 w-20 rounded bg-muted" /><div className="h-7 w-12 rounded bg-muted" /></div>)}</div>
      <div className="glass-panel"><TableSkeletonV2 rows={6} /></div>
    </div> : <>
      {/* One metric group: three stats, one recipe, label over value. The
          note beside it names what the totals leave out, so this count and
          Leader View's (which keeps on-hold roles) can both be right. */}
      {/* The three totals as the lens's KPI tiles (Leader View's shape for the
          same numbers). A tile's line is a scope or a figure only; what Need
          attention counts is in its "?". The note row under them names what
          the totals exclude and opens paused roles. */}
      <section aria-label="Portfolio summary" className="space-y-1">
        {/* The KPI subgrid (kpi-grid / kpi-cell) Leader View uses, so label,
            value and line rows align across the tiles and a phone keeps them
            two-up instead of three full-width tiles stacked. */}
        {phone ? (
          // A phone: the three totals in one row, number over label, each
          // opening what the tile opens. What a tile's line leaves out is in
          // its button's name and in the note under the row.
          <PhoneStatStrip stats={[
            { label: 'Open roles', value: active.length.toLocaleString(), name: `Open roles: ${active.length.toLocaleString()}. Paused roles and review queues not counted. View the roles`, onClick: openRoles },
            { label: openingsLabel, value: openingsValue, name: `${openingsLabel}: ${openingsValue}.${openingsPartial ? '' : ` Known for ${known.length.toLocaleString()} of ${active.length.toLocaleString()} ${active.length === 1 ? 'role' : 'roles'}.`} Why there are no rows`, onClick: openOpenings, tone: openingsKnown ? 'text-foreground' : 'text-muted-foreground' },
            // The list's one switch on a phone: on, it shows only these
            // roles and looks pressed; tapped again, it shows every role.
            { label: 'Need attention', value: attentionCount.toLocaleString(), name: `Need attention: ${attentionCount.toLocaleString()}. Waiting longer than usual, or not moving. Show only these roles`, onClick: () => update('view', view === 'attention' ? '' : 'attention'), tone: attentionCount ? 'text-warning' : 'text-foreground', pressed: view === 'attention' },
          ]} />
        ) : <MobileKpiGrid mobileVisible={3} desktopCols="md:grid-cols-3">
          <KPICardV2
            label="Open roles"
            helpText={OPEN_REQ_STATUS_TILE_HELP.openRoles}
            value={active.length.toLocaleString()}
            // The counts and the way to the paused roles are on the note line under the tiles.
            subtitle="Paused roles and review queues not counted"
            onClick={openRoles}
          />
          <KPICardV2
            label={openingsLabel}
            value={openingsValue}
            accent={openingsKnown ? undefined : 'muted'}
            // When only some are known the label already says "N of M roles"; the line would repeat it.
            subtitle={openingsPartial ? undefined : `Known for ${known.length.toLocaleString()} of ${active.length.toLocaleString()} ${active.length === 1 ? 'role' : 'roles'}`}
            helpText={OPEN_REQ_STATUS_TILE_HELP.openings}
            onClick={openOpenings}
          />
          <KPICardV2
            label="Need attention"
            helpText={OPEN_REQ_STATUS_TILE_HELP.needAttention}
            value={attentionCount.toLocaleString()}
            accent={attentionCount ? 'warning' : undefined}
            onClick={() => update('view', 'attention')}
          />
        </MobileKpiGrid>}
        {/* A phone says what the totals leave out in one fixed line (the
            wide tile's own words); the paused and finished notes sit under
            the list, and whether queues are listed is in the line under the search. */}
        {phone ? <p className="px-1 py-1 text-xs text-muted-foreground">Paused roles and review queues not counted</p> : <div className="flex flex-wrap items-center gap-x-2 px-1 text-xs text-muted-foreground">
          {showReviewQueues && <span className="py-1 sm:py-3">{queueCount} review {queueCount === 1 ? 'queue' : 'queues'} included below · excluded from hiring totals</span>}
          {view === 'paused'
            ? <span className="py-1 sm:py-3">Paused (on-hold) roles are listed below and not counted in these totals</span>
            : pausedCount
              ? <Button variant="link" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => update('view', 'paused')}>{pausedCount.toLocaleString()} paused (on-hold) {pausedCount === 1 ? 'role' : 'roles'} not counted{showPaused ? ' · listed below' : ''}</Button>
              : <span className="py-1 sm:py-3">No paused roles in this scope</span>}
          {finishedCount > 0 && <span className="py-1 sm:py-3">{finishedCount.toLocaleString()} of these look finished · {LOOKS_FINISHED_ADVICE}</span>}
        </div>}
      </section>
      <section ref={portfolioTop} className="glass-panel overflow-clip" aria-labelledby="open-portfolio-title" style={{ scrollMarginTop: 'var(--filter-bar-h, 0px)' }}>
        <SectionTitle id="open-portfolio-title" className="sr-only">Your requisition portfolio</SectionTitle>
        {/* One toolbar row, every control the same 44px height: the two
            switches keep their own width instead of a full-width empty track. */}
        {phone ? (
          // A phone: search beside one View button, then one line saying what
          // the list holds. The line keeps two lines' room, so a choice
          // rewrites it in place and never moves the list.
          <div className="space-y-2 border-b border-border p-3">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden="true" /><Input aria-label="Search open requisitions" value={search} onChange={event => update('reqSearch', event.target.value)} placeholder="Find a role or req ID…" className="pl-10" /></div>
              <ViewButton state={viewState} onClick={() => setViewSheetOpen(true)} />
            </div>
            {/* A narrowed scope leads the line and can take it to a third
                line at 360px, so that case reserves three: a view choice
                still never moves the list. */}
            <ViewStateLine className={scopeText === 'Whole workspace' ? undefined : 'min-h-[3.375rem]'}>{viewState}</ViewStateLine>
          </div>
        ) : <div className="flex flex-wrap items-center gap-3 border-b border-border p-3 sm:px-4">
          <Segmented ariaLabel="Portfolio view" value={view} onChange={value => update('view', value)} className={TOOLBAR_SEGMENTED} options={[{ value: 'all', label: 'All roles' }, { value: 'attention', label: 'Needs attention' }, ...(view === 'data' ? [{ value: 'data', label: 'Data gaps' }] : []), ...(view === 'paused' ? [{ value: 'paused', label: 'Paused' }] : [])]} />
          {/* This switch changes what the pipeline boxes count, not which rows
              are listed: it is labelled and set apart from the row filter. */}
          <div className="flex w-full flex-col gap-1 sm:w-auto sm:flex-row sm:items-center sm:gap-2 sm:border-l sm:border-border sm:pl-3">
            <span id="open-req-boxes-show" className="shrink-0 text-xs text-muted-foreground">Boxes show</span>
            <Segmented ariaLabel="Boxes show" value={pipelineMetric} onChange={value => update('pipeline', value)} options={PIPELINE_METRICS} className={TOOLBAR_SEGMENTED} />
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <span id="open-req-group-by" className="shrink-0 text-xs text-muted-foreground">Group by</span>
            <Select id="open-req-group-by-select" labelledBy="open-req-group-by" className="min-w-[10rem] flex-1 sm:flex-none" value={groupBy} onChange={value => update('group', value === 'none' ? '' : value)} options={OPEN_REQ_GROUP_OPTIONS.map(option => ({ value: option.value, label: option.label }))} />
          </div>
          <div className="relative w-full sm:ml-auto sm:w-auto sm:min-w-[12rem] sm:max-w-xs sm:flex-1"><Search className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden="true" /><Input aria-label="Search open requisitions" value={search} onChange={event => update('reqSearch', event.target.value)} placeholder="Find a role or req ID…" className="pl-10" /></div>
        </div>}
        {/* On a phone the key and the help are in the View sheet; the timing notice stays here. */}
        {(!phone || timingIncomplete) && <div className="space-y-2 border-b border-border px-4 py-2">
          {!phone && <div className="flex flex-wrap items-center justify-between gap-x-6">
            <div className="min-w-0 flex-1 py-1">{legend}</div>
            <Button variant="link" className="text-xs" onClick={() => setNotesOpen(true)}>How to read this view</Button>
          </div>}
          {timingIncomplete && coverage && <Notice tone="warning" role="status" title="Stage timing is still being verified">
            Timing is verified for {coverage.assessed.toLocaleString()} of {coverage.current.toLocaleString()} current applications in this view. {DASH_SAMPLE} means an application whose stage-entry date has not been verified yet, so it cannot be flagged stale; it is not missing activity.{stageDatesSyncing ? ' Greenhouse stage-entry dates are syncing now; this fills in as the sync completes.' : ''}
          </Notice>}
        </div>}
        {pageSegments.map(({ group, rows: segmentRows }) => (
          <div key={group.key}>
            {groupBy !== 'none' && (
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border bg-muted/30 px-4 py-2">
                <h3 className="text-sm font-semibold text-foreground" {...personLineProps(groupPersonId(group.key), linesOn)}>{group.label}</h3>
                <p className="text-xs text-muted-foreground">{openReqGroupSummary(group)}</p>
              </div>
            )}
            <OpenReqPortfolio idleDaysFor={id => idleDaysByReq.get(id)} sortPicker={!phone && group.key === pageSegments[0].group.key} reviewQueueFor={row => isReviewQueue(row.req.req_id, dataStore.config)} rows={segmentRows} cutoff={cutoff} users={users} mask={mask} onSelect={selectRole} sort={sort} onSort={value => update('sort', value)} evidenceFor={pipelineEvidence} visibleStages={pipelineEvidence.visibleStages} metric={pipelineMetric} onStage={(id, stage) => { selectRole(id, 'pipeline'); setDetailStage(stage); }} targetFor={targetFor} onTarget={sharedTargets ? setTargetId : undefined} onOpenPerson={(kind, id) => navigate(kind === 'recruiter' ? recruiterPath(id) : hiringManagerPath(id))} onPerson={(kind, id) => {
              updateFilters(kind === 'recruiter' ? { recruiterIds: [id] } : { hiringManagerIds: [id] });
              setPersonFilterMessage(`Showing only roles with ${mask(users.get(id) || id)} as ${kind === 'recruiter' ? 'recruiter' : 'hiring manager'}. Clear it in ${phone ? 'Filters' : 'the filter bar'}.`);
            }} onOpenRole={id => navigate(rolePath(id))} />
          </div>
        ))}
        {!visible.length && <EmptyStateV2
          className="px-5"
          icon={Building2}
          title={search ? `No roles match "${search}"` : view === 'attention' ? 'No supported attention signals in this view' : view === 'paused' ? 'No paused requisitions in this scope' : 'No requisitions match this view'}
          description="Try another view or adjust the master filters."
          actions={<>{search && <Button variant="secondary" onClick={() => update('reqSearch', '')}>Clear search</Button>}{view !== 'all' && <Button variant={search ? 'ghost' : 'secondary'} onClick={() => update('view', 'all')}>Show all roles</Button>}</>}
        />}
        {/* The pager every table uses; a page change scrolls back to the portfolio's top, under the filter bar. */}
        {totalPages > 1
          ? <TablePagination pagination={{ page: safePage, pageSize: 25, totalItems: ordered.length, onPageChange: goToPage }} itemLabel={showReviewQueues ? 'requisitions' : 'roles'} />
          : <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
            <p className="text-xs text-muted-foreground">{visible.length.toLocaleString()} {showReviewQueues ? visible.length === 1 ? 'requisition' : 'requisitions' : visible.length === 1 ? 'role' : 'roles'}</p>
          </div>}
      </section>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <p>{state.freshness.state === 'error' ? 'Showing last-known data; the latest refresh check failed.' : state.isLoading || refreshing ? 'Refreshing data; current values may change.' : `Assessed ${cutoff.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}</p>
        {dataCount > 0 && <Button variant="link" className="text-left text-xs underline underline-offset-4" onClick={() => showView('data')}>Some checks unavailable for {dataCount} {dataCount === 1 ? 'role' : 'roles'}</Button>}
      </div>
      {phone && <div className="space-y-1 text-xs text-muted-foreground">
        {view !== 'paused' && (pausedCount
          ? <Button variant="link" className="text-left text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => showView('paused')}>{pausedCount.toLocaleString()} paused (on-hold) {pausedCount === 1 ? 'role' : 'roles'} not counted{pausedListed ? ' · listed above' : ''}</Button>
          : <p>No paused roles in this scope</p>)}
        {finishedCount > 0 && <p>{finishedCount.toLocaleString()} of these look finished · {LOOKS_FINISHED_ADVICE}</p>}
      </div>}
    </>}
    {/* Tools › How to read this view and the footer link open the same help as the header's "?": one source, so the two can never state different rules. */}
    <HelpDrawer isOpen={notesOpen} onClose={() => setNotesOpen(false)} title="Open req status" content={help} />
    {/* A phone's View options: which roles are listed, sort, grouping and
        what the boxes count with their key. Each choice applies as it is
        made; the line under the search says what the list holds. */}
    {phone && <ViewSheet open={viewSheetOpen} onClose={() => setViewSheetOpen(false)} subtitle="Open req status">
      <ViewSheetSection label="Show" labelId="open-req-sheet-show">
        <Select id="open-req-sheet-show-select" labelledBy="open-req-sheet-show" value={view} onChange={value => update('view', value === 'all' ? '' : value)} options={[{ value: 'all', label: 'All roles' }, { value: 'attention', label: 'Needs attention' }, { value: 'data', label: 'Data gaps' }, { value: 'paused', label: 'Paused roles' }]} />
        {/* The whole row takes the tap; the switch reads clearly on the sheet's glass. */}
        <label className={`flex min-h-11 items-center justify-between gap-3 text-sm text-foreground ${view === 'paused' ? 'opacity-50' : 'cursor-pointer'}`}>
          <span id="open-req-sheet-paused">Include paused roles</span>
          <Toggle checked={showPaused} disabled={view === 'paused'} onChange={checked => update('paused', checked ? '1' : '')} aria-labelledby="open-req-sheet-paused" />
        </label>
      </ViewSheetSection>
      <ViewSheetSection label="Sort by" labelId="open-req-sheet-sort">
        <Select id="open-req-sheet-sort-select" labelledBy="open-req-sheet-sort" value={sort} onChange={value => update('sort', value)} options={sortChoices} />
      </ViewSheetSection>
      <ViewSheetSection label="Group by" labelId="open-req-sheet-group">
        <Select id="open-req-sheet-group-select" labelledBy="open-req-sheet-group" value={groupBy} onChange={value => update('group', value === 'none' ? '' : value)} options={OPEN_REQ_GROUP_OPTIONS.map(option => ({ value: option.value, label: option.label }))} />
      </ViewSheetSection>
      <ViewSheetSection label="Boxes show">
        <Segmented fill ariaLabel="Boxes show" value={pipelineMetric} onChange={value => update('pipeline', value)} options={PIPELINE_METRICS} />
        {pipelineMetric === 'current'
          ? <PipelineLegend strip className="pt-1" />
          : <p className="text-xs leading-relaxed text-muted-foreground">{pipelineMetricDescription[pipelineMetric].split('—').map((part, index) => <React.Fragment key={index}>{index > 0 && DASH_SAMPLE}{part}</React.Fragment>)}</p>}
      </ViewSheetSection>
    </ViewSheet>}
    {/* A phone's review queues list, opened from More. */}
    {phone && <OpenReqReviewQueues key={`queues:${structure.orgId || 'no-workspace'}`} open={queuesOpen} onOpenChange={setQueuesOpen} onAfterClose={() => toolsTrigger.current?.focus()} queues={wrongWorkspace || invalidSharedView ? [] : reviewQueues} savingId={restoringId} error={restoreError} disabled={wrongWorkspace || invalidSharedView} onRestore={restoreHiring} />}
    <OpenReqHistory open={historyOpen} onClose={() => setHistoryOpen(false)} />
    <OpenReqNextSteps key={structure.orgId || 'no-workspace'} open={stepsOpen && !wrongWorkspace && !invalidSharedView} rows={visible} onClose={() => setStepsOpen(false)} onSelect={reqId => { setStepsOpen(false); selectRole(reqId); }} />
    {reconciliation && reconciliation.context.workspaceId === structure.orgId && !wrongWorkspace && !invalidSharedView && <OpenReqReconciliation key={reconciliation.context.preparedAt} report={reconciliation} open={reconciliationOpen} dataChanged={reconciliation.context.loadedAt !== (dataStore.lastImportAt?.toISOString() || null)} onClose={() => setReconciliationOpen(false)} onAfterClose={() => setReconciliation(null)} />}
    {selected && <OpenReqDetail key={`${structure.orgId}:${selected.req.req_id}:${detailView}:${detailStage || ''}:${pipelineMetric}`} onOpenFullPage={() => navigate(rolePath(selected.req.req_id))} purposeEditor={<OpenReqPurposeEditor reqId={selected.req.req_id} onSaved={reviewQueue => onPurposeSaved(selected.req, reviewQueue)} />} target={isReviewQueue(selected.req.req_id, dataStore.config) ? undefined : targetFor(selected)} initialView={detailView} evidence={pipelineEvidence(selected)} initialStage={detailStage} initialMetric={pipelineMetric} open={detailOpen} selected={selected} requisitions={hiringReqs} events={dataStore.events} cutoff={cutoff} onClose={() => setDetailOpen(false)} onAfterClose={() => setSelectedId(null)} />}
    {retainedTargetRow && <OpenReqTargetEditor key={retainedTargetRow.req.req_id} open={!!targetRow} title={retainedTargetRow.req.req_title} target={targetFor(retainedTargetRow)} automatic={resolveReqTarget(retainedTargetRow.req, dataStore.config, undefined)} version={targets.values.get(retainedTargetRow.req.req_id)} ready={targets.ready} loadError={targets.error} onReload={() => void targets.reload()} onSave={(revision, date) => targets.save(retainedTargetRow.req.req_id, revision, date)} onClose={() => setTargetId(null)} />}
    {/* Out of the flow, last, so it never moves the page. */}
    {phone && flash.node}
  </div>;
}
