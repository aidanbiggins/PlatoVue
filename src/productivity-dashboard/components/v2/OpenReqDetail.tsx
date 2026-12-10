import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Clock3, Layers3, UserPlus } from 'lucide-react';
import { format } from 'date-fns';
import { CanonicalStage } from '../../types/entities';
import type { Event, Requisition } from '../../types/entities';
import { compareStages } from '../../services/stageNormalization';
import type { OpenReqRow } from '../../services/openReqStatusService';
import { isOperationalSignal } from '../../services/openReqStatusService';
import { operationalSignalSummary, splitSignalAction } from '../../services/openReqDiagnostics';
import { openReqNextAction, openReqPipelineCounts, OPEN_REQ_PIPELINE_GROUPS } from '../../services/openReqScan';
import { Badge, Disclosure, HelpPopoverButton, SEGMENTED_OPTION_IDLE, SEGMENTED_OPTION_SELECTED, SEGMENTED_TRACK } from '../common/controls';
import { ROLE_PANEL_HELP } from '../../help/pageHelp';
import { GlassDrawer } from '../common/overlay/GlassDrawer';
import { useSheetMode } from '../common/overlay/useSheetMode';
import { ReqNumberLink } from '../common/ReqNumberText';
import { ownReqNumber } from '../../services/reqDisplay';
import { PanelTitle } from './HeadingsV2';
import type { PipelineMetric, PipelineStage, ReqPipelineEvidence } from '../../services/openReqPipelineEvidence';
import { targetSourceLabel } from './OpenReqTargetEditor';
import { PipelineCells, PipelineCoverageBadge, PipelineLegend } from './OpenReqPipelineIntelligence';
import { dataChecksRequest, OpenReqPipelineTab } from './OpenReqPipelineTab';
import { roleDataChecks } from './openReqDataChecks';
import { greenhouseJobUrl } from '../../services/atsLinks';
import { openReqPipelineHealth, pipelineNotAssessed } from '../../services/openReqPipelineHealth';
import { isReviewQueue } from '../../services/requisitionPurpose';
import type { ReqTarget } from '../../services/openReqTargets';
import { OpenReqActivityChart } from './OpenReqActivityChart';
import { OpenReqStageAgingChart } from './OpenReqStageAgingChart';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../services/evidenceRows';
import { useDashboard } from '../../hooks/dashboardContextObject';
import { useEvidence } from './evidence';
import { InAppLink } from './common/InAppLink';
import { formatDate, formatDateTime } from './format';
import { formatUTCDate } from '../../types/onTrackPlanTypes';
import { PhoneStatStrip } from './PhoneStatStrip';
import { useIsMobile } from '../../hooks/useIsMobile';
import { postingBoardApplicants } from '../../services/leaderViewService';
import { OpenReqOpeningsTab } from './OpenReqOpeningsTab';
import { cn } from '../../../lib/utils';
import { scrollParentOf } from './common/scrollWithin';
import { focusableElements } from '../../hooks/useFocusTrap';

/** The role detail's sections: its tabs. */
export type DetailSection = 'overview' | 'pipeline' | 'openings';
/**
 * Where an entry point opens the detail: a section, or 'data', the Pipeline
 * section brought to its data checks (a role card's "Review missing
 * information" step).
 */
export type DetailView = DetailSection | 'data';

/** The role detail's sections, in tab order. */
const SECTIONS: { value: DetailSection; label: string; icon: typeof Clock3 }[] = [
  { value: 'overview', label: 'Overview', icon: Clock3 },
  { value: 'pipeline', label: 'Pipeline', icon: Layers3 },
  { value: 'openings', label: 'Openings & postings', icon: UserPlus },
];

/** A section the detail has; anything else (an old ?tab=data, a typo) reads as Overview. */
export function detailViewOf(value: string | null | undefined): DetailSection {
  return SECTIONS.some(section => section.value === value) ? value as DetailSection : 'overview';
}

/** The ids that tie each tab to its panel, one set per role (the sheet draws the tabs and the panel apart). */
export function detailSectionIds(reqId: string) {
  const base = `role-detail-${reqId.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  return { tab: (view: DetailSection) => `${base}-tab-${view}`, panel: (view: DetailSection) => `${base}-panel-${view}` };
}

/**
 * A phone sheet pins the section tabs under its title, above its body, so in
 * the page's order the body's first stops (the sheet's scroll box, the
 * Greenhouse link, the two tiles) sit between the tabs and their panel. Here
 * Tab from the tabs goes to the panel, as the WAI-ARIA tabs pattern has it,
 * and Shift+Tab from the panel back to the tabs; the stops in between come
 * after the panel's own, before the order wraps to Close, so every one is
 * still reached. Nothing moves on screen. It listens on window, ahead of the
 * sheet's focus trap, which then leaves the key alone.
 */
function useSheetTabOrder(active: boolean, tabId: string, panelId: string) {
  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const tab = document.getElementById(tabId);
      const panel = document.getElementById(panelId);
      const layer = panel?.closest<HTMLElement>('[data-overlay-root]');
      const focused = document.activeElement;
      // Only while focus is in this sheet: a drawer or dialog stacked above it keeps its own order.
      if (!tab || !panel || !layer || !layer.contains(tab) || !(focused instanceof HTMLElement) || !layer.contains(focused)) return;
      const stops = focusableElements(layer);
      const tabAt = stops.indexOf(tab);
      const panelAt = stops.indexOf(panel);
      if (tabAt < 0 || panelAt <= tabAt) return;
      const order = [...stops.slice(0, tabAt + 1), ...stops.slice(panelAt), ...stops.slice(tabAt + 1, panelAt)];
      const at = order.indexOf(focused);
      if (at < 0) return;
      event.preventDefault();
      order[(at + (event.shiftKey ? -1 : 1) + order.length) % order.length].focus();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, tabId, panelId]);
}

interface OpenReqDetailProps {
  open: boolean;
  selected: OpenReqRow;
  requisitions: Requisition[];
  events: Event[];
  cutoff: Date;
  onClose: () => void;
  onAfterClose: () => void;
  initialView?: DetailView;
  evidence?: ReqPipelineEvidence;
  initialStage?: PipelineStage;
  initialMetric?: PipelineMetric;
  target?: ReqTarget;
  purposeEditor?: React.ReactNode;
  /** Opens this role's full page. The link beside the Greenhouse link shows only when passed. */
  onOpenFullPage?: () => void;
}

/** One recipe for a tile: the family's value type over its quiet label, compact, with no card inside the card. */
const TILE = 'rounded-md bg-muted/30 p-3 text-left';
const TILE_LABEL = 'text-xs text-muted-foreground';
const TILE_VALUE = 'mt-1 text-xl font-semibold tabular-nums text-foreground';
/** Why Latest activity can open nothing: the record names no application, or one that is not in the loaded data. */
const LATEST_NO_APPLICATION = 'The latest activity record names no application on this role, so there is no row to open.';
const LATEST_NOT_LOADED = 'The application behind the latest activity is not in the loaded data, so there is no row to open.';
/** One small fact in the Timing & activity strip: a label over its value. */
const FACT = 'rounded-md bg-muted/30 p-3';
/** Columns for the Timing & activity strip by how many facts it holds. */
const FACT_COLUMNS: Record<number, string> = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3' };

export function OpenReqDetail({ open, selected, requisitions, events, cutoff, onClose, onAfterClose, initialView = 'overview', evidence, initialStage, initialMetric, target, purposeEditor, onOpenFullPage }: OpenReqDetailProps) {
  const [view, setView] = useState<DetailSection>(initialView === 'data' ? 'pipeline' : initialView);
  const sheet = useSheetMode();
  const sectionIds = detailSectionIds(selected.req.req_id);
  useSheetTabOrder(open && sheet, sectionIds.tab(view), sectionIds.panel(view));
  // The pinned tabs stay put while the body scrolls, so a new section would
  // open wherever the last one was scrolled to. Start it at the top, before
  // the section's own effects run, so a jump the section makes (Pipeline's
  // data checks) starts from there rather than being undone.
  const bodyTop = useRef<HTMLSpanElement | null>(null);
  const shownView = useRef(view);
  useLayoutEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    if (sheet) bodyTop.current?.parentElement?.scrollTo?.({ top: 0 });
  }, [sheet, view]);
  // On a phone the section tabs are pinned under the sheet's title, so a
  // long section never scrolls them out of reach. They keep to one row there
  // (no icons, scrolling sideways when the screen is narrow) so the pinned
  // part stays short; the side panel keeps them in the body as before.
  // On a phone the description scrolls away under the pinned title, so the
  // sheet's title line carries the req number after the role (OD-34).
  const reqNumber = ownReqNumber(selected.req);
  const title = sheet && reqNumber ? `${selected.req.req_title} · ${reqNumber}` : selected.req.req_title;
  return <GlassDrawer open={open} onClose={onClose} onAfterClose={onAfterClose} title={title} subtitle="Open req status" focusCloseFirst={!!onOpenFullPage} description={onOpenFullPage ? <span className="inline-flex flex-wrap items-center gap-x-3"><ReqNumberLink req={selected.req} /><InAppLink onClick={onOpenFullPage}>Open full page</InAppLink></span> : <ReqNumberLink req={selected.req} />} size="lg" toolbar={sheet ? <div className="scroll-fade-x -mx-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"><OpenReqDetailSections reqId={selected.req.req_id} view={view} onChange={setView} sheet /></div> : undefined}>
    {sheet && <span ref={bodyTop} aria-hidden="true" className="sr-only" />}
    <OpenReqDetailBody view={view} onViewChange={setView} showSections={!sheet} selected={selected} requisitions={requisitions} events={events} cutoff={cutoff} evidence={evidence} initialStage={initialStage} initialMetric={initialMetric} target={target} purposeEditor={purposeEditor} focusChecksOnOpen={initialView === 'data'} />
  </GlassDrawer>;
}

/**
 * The section tabs: Overview, Pipeline, Openings & postings. The WAI-ARIA tabs
 * pattern: one Tab stop for the bar (roving tabindex), Left and Right move and
 * wrap, Home and End jump, and a tab shows its panel as soon as it is focused
 * (the data is already loaded). The track spans the panel with the section
 * names in body type, so it reads apart from the small in-panel switches; a
 * phone keeps one short row without icons that spans the screen like the
 * figures above it, and swipes only when the names cannot fit.
 */
export function OpenReqDetailSections({ reqId, view, onChange, sheet = false }: { reqId: string; view: DetailSection; onChange: (view: DetailSection) => void; sheet?: boolean }) {
  const ids = detailSectionIds(reqId);
  const tabs = useRef<Partial<Record<DetailSection, HTMLButtonElement | null>>>({});
  // A phone's row scrolls sideways when it is wider than the screen: keep the
  // selected tab in view by moving that row only, never the page under it.
  useLayoutEffect(() => {
    const tab = tabs.current[view];
    const row = tab?.parentElement?.parentElement;
    if (!sheet || !tab || !row || row.scrollWidth <= row.clientWidth) return;
    const left = tab.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    if (left < row.scrollLeft) row.scrollLeft = Math.max(0, left - 24);
    else if (left + tab.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left + tab.offsetWidth - row.clientWidth + 24;
  }, [sheet, view]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const at = SECTIONS.findIndex(section => section.value === view);
    const next = event.key === 'ArrowRight' ? (at + 1) % SECTIONS.length
      : event.key === 'ArrowLeft' ? (at - 1 + SECTIONS.length) % SECTIONS.length
      : event.key === 'Home' ? 0
      : event.key === 'End' ? SECTIONS.length - 1
      : -1;
    if (next < 0) return;
    event.preventDefault();
    const value = SECTIONS[next].value;
    onChange(value);
    tabs.current[value]?.focus();
  };
  return <div role="tablist" aria-label="Requisition detail sections" aria-orientation="horizontal" onKeyDown={onKeyDown} className={cn(SEGMENTED_TRACK, 'flex-nowrap', sheet ? 'flex w-full min-w-max' : 'flex w-full')}>
    {SECTIONS.map(section => {
      const selected = section.value === view;
      const Icon = section.icon;
      return <button
        key={section.value}
        ref={element => { tabs.current[section.value] = element; }}
        type="button"
        role="tab"
        id={ids.tab(section.value)}
        aria-selected={selected}
        // Only the shown panel is in the page, so only its tab points at one.
        aria-controls={selected ? ids.panel(section.value) : undefined}
        tabIndex={selected ? 0 : -1}
        onClick={() => onChange(section.value)}
        className={cn(
          'inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 font-medium leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
          sheet ? 'flex-auto shrink-0 text-xs max-[389px]:px-2.5 md:min-h-0 md:h-7' : 'flex-auto text-sm md:min-h-0 md:h-9',
          selected ? SEGMENTED_OPTION_SELECTED : SEGMENTED_OPTION_IDLE,
        )}
      >
        {!sheet && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
        {section.label}
      </button>;
    })}
  </div>;
}

export interface OpenReqDetailBodyProps {
  selected: OpenReqRow;
  requisitions: Requisition[];
  events: Event[];
  cutoff: Date;
  evidence?: ReqPipelineEvidence;
  initialStage?: PipelineStage;
  initialMetric?: PipelineMetric;
  target?: ReqTarget;
  purposeEditor?: React.ReactNode;
  /** The section on screen; the caller owns it so a phone sheet can pin the switch under its title. */
  view: DetailSection;
  onViewChange: (view: DetailSection) => void;
  /** Draw the section switch in the body (off when a phone sheet pins it above). */
  showSections: boolean;
  /** Opened at Pipeline's data checks (an entry point's 'data'): bring them into view. */
  focusChecksOnOpen?: boolean;
  /** Opens the shared target editor; an Edit link sits beside Target start only when passed. */
  onEditTarget?: () => void;
  /**
   * The page shows the role's Open req status condition ("Needs attention",
   * "Paused") in its own header (the role page), so Next step leaves its badge
   * out. Absent: the badge sits beside Next step, as the drawer shows it.
   */
  conditionInHeader?: boolean;
  /**
   * The page's header carries the role's On-track plan status (the role
   * page), so Pipeline at a glance leaves out its Role coverage badge: one
   * fill verdict per surface. Absent: the badge shows, as the drawer has it.
   */
  onTrackInHeader?: boolean;
}

/**
 * One role's detail. The drawer on Open Req Status and the full-width role
 * page render this same body, so the two never drift.
 */
export function OpenReqDetailBody({ selected, requisitions, events, cutoff, evidence, initialStage, initialMetric, target, purposeEditor, view, onViewChange, showSections, focusChecksOnOpen = false, onEditTarget, conditionInHeader = false, onTrackInHeader = false }: OpenReqDetailBodyProps) {
  const { openEvidence } = useEvidence();
  const ids = detailSectionIds(selected.req.req_id);
  // The tab bar holds still on a switch. Where the panel below it is scrolled
  // (the side panel near its foot, the page far down), a shorter section
  // would let the scroll pull back and the bar slide under the pointer. Before
  // the switch the bar's place on screen is noted, with how tall the panel
  // must stay for the scroll to keep its place (the old panel less what was
  // left to scroll below). Once the new section is drawn the panel is held
  // that tall and the scroll put back, before anything paints, and again for
  // a moment whenever the section settles to a new size (rows that arrive a
  // beat later, or the browser keeping something below in view).
  const barRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const barTop = useRef<{ top: number; scroller: HTMLElement | null; keep: number } | null>(null);
  // Opened at Pipeline's data checks (an entry point's 'data', a new page): it brings them into view.
  const [checksAsked, setChecksAsked] = useState(focusChecksOnOpen);
  const setView = (next: DetailSection) => {
    setChecksAsked(false);
    if (next === view) return;
    const bar = barRef.current;
    const panel = panelRef.current;
    if (bar && panel) {
      const scroller = scrollParentOf(bar);
      const scrolled = scroller ? scroller.scrollTop : window.scrollY;
      const below = scroller ? scroller.scrollHeight - scrolled - scroller.clientHeight : document.documentElement.scrollHeight - scrolled - window.innerHeight;
      // Unscrolled, any height keeps the place; scrolled, the panel may shrink by no more than was left below.
      barTop.current = { top: bar.getBoundingClientRect().top, scroller, keep: scrolled > 0 ? Math.ceil(panel.getBoundingClientRect().height - Math.max(0, below)) : 0 };
    }
    onViewChange(next);
  };
  useEffect(() => { if (view !== 'pipeline') setChecksAsked(false); }, [view]);
  const focusChecks = checksAsked && view === 'pipeline';
  useLayoutEffect(() => {
    const before = barTop.current;
    barTop.current = null;
    const bar = barRef.current;
    const panel = panelRef.current;
    if (!bar || !panel) return undefined;
    panel.style.minHeight = '';
    if (before === null) return undefined;
    if (before.keep > 0) panel.style.minHeight = `${before.keep}px`;
    const pin = () => {
      const moved = bar.getBoundingClientRect().top - before.top;
      if (Math.abs(moved) < 1) return;
      if (before.scroller) before.scroller.scrollTop += moved; else window.scrollBy(0, moved);
    };
    pin();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(pin);
    observer.observe(panel);
    const settle = window.setTimeout(() => observer.disconnect(), 1200);
    return () => { observer.disconnect(); window.clearTimeout(settle); };
  }, [view]);
  // A phone (below 768; the drawer and the role page alike): two numbers in
  // one strip; the order below is the same at every width.
  const phone = useIsMobile();
  // The store behind the evidence rows — requisition, recruiter, hiring
  // manager. `requisitions` here is the hiring subset, so the lookup reads the
  // whole store (review queues kept, as Open Req Status lists them) rather
  // than narrowing the rows' own requisition.
  const { state, storeWithReviewQueues } = useDashboard();
  const store = storeWithReviewQueues ?? state.dataStore;
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);
  // Every application on the role, not only the active ones: who filled a
  // seat, and the board counts by Leader View's rule. Read once per role, so a
  // switch to Openings & postings never scans the store.
  const roleId = selected.req.req_id;
  const roleCandidates = useMemo(() => store.candidates.filter(candidate => candidate.req_id === roleId), [store.candidates, roleId]);
  const boards = useMemo(() => postingBoardApplicants(roleCandidates, cutoff).get(roleId) ?? { linkedin: [], indeed: [] }, [roleCandidates, cutoff, roleId]);
  // The stage the Pipeline section opens on: a cell's stage, or every stage ("All stages →").
  const [overviewStage, setOverviewStage] = useState<PipelineStage | 'all' | undefined>(initialStage);
  const actions = selected.signals.filter(isOperationalSignal);
  // The stage-aging findings, drawn together as bars, in pipeline order so
  // they read like the cells below. Only the drawing order changes: the
  // signals keep their own order for the export and the scan.
  const agingFindings = useMemo(() => {
    // The stage order stageNormalization already keeps; an unmapped stage goes last.
    const canonicalOf = (stage: string) => {
      const canonical = selected.stages.find(item => item.name === stage)?.canonical;
      return canonical && (Object.values(CanonicalStage) as string[]).includes(canonical) ? canonical as CanonicalStage : null;
    };
    const byStage = (first: CanonicalStage | null, second: CanonicalStage | null) => first && second ? compareStages(first, second) : first ? -1 : second ? 1 : 0;
    return selected.signals
      .flatMap(signal => isOperationalSignal(signal) && signal.stageAging ? [{ aging: signal.stageAging, count: signal.count }] : [])
      .map((finding, at) => ({ finding, at, stage: canonicalOf(finding.aging.stage) }))
      .sort((first, second) => byStage(first.stage, second.stage) || first.at - second.at)
      .map(item => item.finding);
  }, [selected.signals, selected.stages]);
  // Who has a future interview booked: the stale count leaves them out, and so does Waiting in stage's "too long".
  const bookedIds = useMemo(() => new Set((evidence?.stages ?? []).flatMap(stage => stage.current.filter(journey => journey.nextInterview).map(journey => journey.candidate.candidate_id))), [evidence]);
  const dataChecks = useMemo(() => roleDataChecks(selected, evidence), [selected, evidence]);
  // "N data checks →" lists them in the shared evidence drawer, over this
  // section: the tab bar and the page stay where they are.
  const openDataChecks = () => openEvidence(dataChecksRequest(dataChecks, { roleTitle: selected.req.req_title, lookup, jobUrl: greenhouseJobUrl(selected.req) }));
  const nextAction = openReqNextAction(selected);
  const pipelineCounts = openReqPipelineCounts(selected);
  // A store with no settings yet has no review queues.
  const reviewQueue = !!store.config && isReviewQueue(selected.req.req_id, store.config);
  const overviewStages = evidence ? evidence.stages.filter(stage => !evidence.visibleStageKeys || evidence.visibleStageKeys.includes(stage.key)).map(stage => ({ key: stage.key, label: stage.label, count: stage.current.length })) : OPEN_REQ_PIPELINE_GROUPS.map((group, index) => ({ key: undefined, label: group.label, count: pipelineCounts[index] }));
  // The active-application tile opens the applications it counted in the shared
  // drawer — the same list, never re-derived. Openings are requisition records,
  // not candidate rows: that tile opens the Openings section, which lists them.
  const openApplications = useCallback(() => openEvidence({
    title: `Active applications · ${selected.req.req_title}`,
    subtitle: 'Open req status',
    description: `The ${selected.applications.length.toLocaleString()} applications counted as active on this requisition, grouped by recorded source. Accepted offers are excluded.`,
    sections: [evidenceSection('active', 'Active applications', selected.applications.map(candidate => evidenceRowOf(candidate, lookup, { at: candidate.applied_at ?? null })), 'Applied', 'source')],
    note: 'Applications, not unique people. A missing applied date is left blank rather than guessed. Names stay in Greenhouse unless the ATS supplied them.',
  }), [lookup, openEvidence, selected.applications, selected.req.req_title]);
  // Openings are requisition records: at every width the number opens
  // Openings & postings, which lists each seat, as a role card's "N to fill" does.
  const openingsValue = selected.remaining === null ? 'Unknown' : selected.remaining.toLocaleString();
  // The overview reads answer first at every width: what to do next, the
  // pipeline now, then its history (the weekly chart, the daily calendar and
  // Explore a week), then timing.
  const activityChart = evidence && <OpenReqActivityChart evidence={evidence} cutoff={cutoff} openedAt={selected.req.opened_at} />;
  const condition = !conditionInHeader && (selected.condition === 'Needs attention' || selected.condition === 'Paused') ? selected.condition : null;
  // The bars draw every stage-aging finding, so those signals give only their
  // ask, once; any other signal (no movement) keeps its own sentence and method.
  const agingAsks = [...new Set(actions.filter(signal => signal.stageAging).map(signal => splitSignalAction(signal.action).ask))];
  const otherActions = actions.filter(signal => !signal.stageAging);
  const nextStep = <section className="space-y-3">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <PanelTitle>Next step</PanelTitle>
      {condition && <Badge tone={condition === 'Needs attention' ? 'warning' : 'neutral'}>{condition}</Badge>}
      {selected.condition !== 'Paused' && agingFindings.length > 0 && <HelpPopoverButton help={ROLE_PANEL_HELP.waitingInStage(agingFindings[0].aging.ratio)} label="How waiting in stage is measured" />}
    </div>
    {selected.condition === 'Paused' ? <p className="text-sm leading-relaxed text-muted-foreground">This requisition is paused. Confirm the plan to reopen it before treating its age as a delivery problem.</p>/* caption-ok: state, the role is paused */
      : actions.length ? <>
        {agingFindings.length > 0 && <OpenReqStageAgingChart row={selected} findings={agingFindings} lookup={lookup} booked={bookedIds} />}
        {agingAsks.map(ask => <p key={ask} className="text-sm text-foreground">{ask}</p>)}
        {otherActions.map(signal => {
          // A plain sentence and the ask; the method, threshold and caveats sit in the disclosure.
          const summary = operationalSignalSummary(selected, signal);
          if (!summary) return <div key={signal.id}><p className="text-sm font-medium text-foreground">{signal.title}</p><p className="mt-2 text-sm text-muted-foreground">{signal.detail}</p><p className="mt-3 text-sm text-foreground">{signal.action}</p></div>;
          const { ask, caveat } = splitSignalAction(signal.action);
          return <div key={signal.id}><p className="text-sm font-medium text-foreground">{signal.title}</p><p className="mt-2 text-sm text-foreground">{summary}</p><p className="mt-2 text-sm text-foreground">{ask}</p><Disclosure variant="inline" size="sm" className="mt-2 text-muted-foreground" summary="How this is measured"><p className="text-sm text-muted-foreground">{signal.detail}{caveat ? ` ${caveat}` : ''}</p></Disclosure></div>;
        })}
      </>
      : <div><p className="text-sm font-semibold text-foreground">{nextAction.label}</p><p className="mt-2 text-sm text-muted-foreground">{nextAction.evidence}.</p></div>}
  </section>;
  // Latest activity opens the application it happened on; a record that names none says so.
  const latestText = selected.lastActivity ? `${format(selected.lastActivity.at, selected.lastActivity.at.getFullYear() === cutoff.getFullYear() ? 'MMM d' : 'MMM d, yyyy')} · ${selected.lastActivity.label}` : null;
  const latestApplication = selected.lastActivity?.candidateId ? roleCandidates.find(candidate => candidate.candidate_id === selected.lastActivity?.candidateId) ?? null : null;
  const latestActivity = !latestText ? 'Not available'
    : latestApplication ? <button type="button" onClick={() => openEvidence({
      title: `Latest activity · ${latestText}`,
      subtitle: selected.req.req_title,
      description: `The application the latest recorded activity on ${selected.req.req_title} happened on.`,
      sections: [evidenceSection('latest', selected.lastActivity!.label, [evidenceRowOf(latestApplication, lookup, { at: selected.lastActivity!.at })], 'Activity', 'source')],
    })} aria-label={`Latest activity: ${latestText}. View the application`} className="-mx-1 inline-flex min-h-11 items-center rounded px-1 text-left underline decoration-dotted decoration-muted-foreground/60 underline-offset-4 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0">{latestText}</button>
    : <span title={selected.lastActivity?.candidateId ? LATEST_NOT_LOADED : LATEST_NO_APPLICATION} data-no-evidence={selected.lastActivity?.candidateId ? LATEST_NOT_LOADED : LATEST_NO_APPLICATION}>{latestText}</span>;
  const health = evidence && !reviewQueue ? openReqPipelineHealth(evidence.projection, selected.remaining, selected.condition === 'Paused') : undefined;
  const targetStart = target ? `${target.date ? formatDate(new Date(`${target.date}T12:00:00`)) : 'Unverified'} · ${targetSourceLabel(target.source)}` : selected.req.target_start_date && Number.isFinite(selected.req.target_start_date.getTime()) ? formatUTCDate(selected.req.target_start_date) : 'Not supplied';
  return <>
    {/* A review queue says so up top, since it changes how every number here reads; the purpose setting itself comes last. */}
    {reviewQueue && <p className="text-xs text-muted-foreground">Talent pool / review queue: never counted in hiring columns, forecasts or benchmarks</p>/* caption-ok: state, the role is a review queue */}
    {/* The two figures sit above the section switch on every section, so the switch never moves under the pointer. */}
    {(phone ? <PhoneStatStrip columns={2} stats={[
      { label: 'Openings to fill', value: openingsValue, name: `Openings to fill: ${openingsValue}. See the openings`, onClick: () => setView('openings') },
      { label: 'Active applications', value: selected.applications.length.toLocaleString(), name: `Active applications: ${selected.applications.length.toLocaleString()}. View the applications`, onClick: openApplications },
    ]} /> : <div className="grid grid-cols-2 gap-3">
      <button type="button" onClick={() => setView('openings')} aria-label={`Openings to fill: ${openingsValue}. See the openings`} className={`${TILE} flex min-w-0 flex-col items-start justify-start outline-none transition-colors hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/50`}>
        <span className={`block ${TILE_LABEL}`}>Openings to fill</span>
        <span className={`block ${TILE_VALUE} break-words`}>{selected.remaining === null ? <span className="text-base font-medium text-muted-foreground">Unknown</span> : selected.remaining.toLocaleString()}</span>
      </button>
      <button type="button" onClick={openApplications} aria-label={`Active applications: ${selected.applications.length.toLocaleString()}. View the applications`} className={`${TILE} flex flex-col items-start justify-start outline-none transition-colors hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/50`}>
        <span className={`block ${TILE_LABEL}`}>Active applications</span>
        <span className={`block ${TILE_VALUE}`}>{selected.applications.length.toLocaleString()}</span>
      </button>
    </div>)}
    {/* On the role page a phone's sections are one row that swipes, so the last is never cut off. */}
    {showSections && <div ref={barRef} className={phone ? 'scroll-fade-x -mx-3 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : undefined}>
      <OpenReqDetailSections reqId={roleId} view={view} onChange={next => setView(next)} sheet={phone} />
    </div>}
    {/* The shown section's panel; only it is in the page. */}
    <div ref={panelRef} role="tabpanel" id={ids.panel(view)} aria-labelledby={ids.tab(view)} tabIndex={0} className="space-y-6 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
    {view === 'overview' && <>
      {nextStep}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <PanelTitle>Pipeline at a glance</PanelTitle>
          <HelpPopoverButton help={ROLE_PANEL_HELP.pipelineGlance} label="How to read the pipeline cells" />
          {evidence && !onTrackInHeader && <PipelineCoverageBadge health={health} />}
          <InAppLink className="ml-auto text-sm" onClick={() => { setOverviewStage('all'); setView('pipeline'); }}>All stages →</InAppLink>
        </div>
        {evidence ? <>
          {/* The same colour-coded cells as the Open Req Status table: now / ever
              reached, pass-through to the next stage, expected, stale, upcoming
              interviews. The role's coverage is the badge in the header. A cell
              opens its applications; its full stage view is the Pipeline tab. */}
          <PipelineCells
            evidence={evidence}
            metric="current"
            labelled
            roleTitle={selected.req.req_title}
            health={health}
            coverageShown
            assessGaps={!pipelineNotAssessed(selected.remaining, selected.condition === 'Paused')}
            onSelect={stage => { setOverviewStage(stage); setView('pipeline'); }}
          />
          <PipelineLegend brief />
        </> : <div className="grid grid-cols-3 gap-2 sm:grid-cols-[repeat(var(--pipeline-columns),minmax(0,1fr))]" style={{ '--pipeline-columns': Math.max(1, overviewStages.length) } as React.CSSProperties}>{overviewStages.map(stage => <button type="button" key={stage.label} onClick={() => { setOverviewStage(stage.key); setView('pipeline'); }} className="min-h-11 min-w-0 rounded-md bg-muted/30 py-3 text-center hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"><span className="block text-lg font-semibold tabular-nums text-foreground">{stage.count}</span><span className="mt-1 block text-xs text-muted-foreground">{stage.label}</span></button>)}</div>}
        {!evidence && pipelineCounts[4] > 0 && <p className="text-sm text-foreground">Unmapped stages · {pipelineCounts[4]} applications</p>}
      </section>
      {activityChart}
      <section className="space-y-3"><PanelTitle>Timing &amp; activity</PanelTitle>
        <dl className={`grid grid-cols-1 gap-3 text-sm ${FACT_COLUMNS[2 + (selected.lastMovement ? 1 : 0)]}`}>
          <div className={FACT}><dt className="text-xs text-muted-foreground">Target start</dt><dd className="mt-1 flex flex-wrap items-center gap-x-3 text-foreground"><span>{targetStart}</span>{onEditTarget && <InAppLink onClick={onEditTarget} aria-label="Edit the shared target start">Edit</InAppLink>}</dd></div>
          <div className={FACT}><dt className="text-xs text-muted-foreground">Latest activity</dt><dd className="mt-1 text-foreground">{latestActivity}</dd></div>
          {/* Only when the data records stage moves; an unknown one is not a fact worth a box. */}
          {selected.lastMovement && <div className={FACT}><dt className="text-xs text-muted-foreground">Latest stage movement</dt><dd className="mt-1 text-foreground">{formatDate(selected.lastMovement)}</dd></div>}
        </dl>
      </section>
      <p className="text-xs text-muted-foreground">Assessed {formatDateTime(cutoff)}{dataChecks.length ? <> · <InAppLink onClick={openDataChecks}>{dataChecks.length} data {dataChecks.length === 1 ? 'check' : 'checks'} →</InAppLink></> : null}</p>{/* caption-ok: state, when the role was assessed */}
    </>}
    {view === 'pipeline' && <OpenReqPipelineTab selected={selected} requisitions={requisitions} events={events} cutoff={cutoff} evidence={evidence} initialStage={overviewStage} initialMetric={initialMetric} focusChecks={focusChecks} onTrackInHeader={onTrackInHeader} />}
    {view === 'openings' && <OpenReqOpeningsTab selected={selected} roleCandidates={roleCandidates} boards={boards} evidence={evidence} lookup={lookup} cutoff={cutoff} />}
    </div>
    {/* A rarely changed setting: last, on every section and at every width. */}
    {purposeEditor}
  </>;
}
