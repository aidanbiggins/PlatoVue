/**
 * PipelineApplicationsTable — a stage's applications side by side, one row
 * each, so they compare at a glance: where each stands, how long it has
 * waited (amber when stale), its next interview and how its scorecards voted.
 * The longest wait sorts first: who needs a move. A name opens the
 * candidate's page.
 */
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import type { ApplicationJourney, PipelineStage } from '../../services/openReqPipelineEvidence';
import { PIPELINE_STAGES } from '../../services/openReqPipelineEvidence';
import { getNormalizedSource } from '../../services/enrichment/selectors';
import { DataTableV2, TablePagination, type DataTableColumn } from './table';
import type { SortDirection } from './table/SortableHeaderV2';
import { CandidateLabel, CandidateNamesScope } from './common/CandidateLabel';
import { scrollParentOf } from './common/scrollWithin';
import { formatDate, NA } from './format';
import { useIsMobile } from '../../hooks/useIsMobile';
import { DEFAULT_MOBILE_PAGE_SIZE } from './table/MobileCardList';

const PAGE = 25;
/**
 * The pager stays pinned this long after a page change; past it, for as long
 * as the page's names are loading and a moment after they land (their rows
 * redraw in the next frame), up to the cap.
 */
const PIN_MS = 1500;
const PIN_AFTER_NAMES_MS = 250;
const PIN_CAP_MS = 10_000;
/** A stage's name as the boxes write it; the unmapped bucket ('Other') reads Unmapped, as its box does. */
const stageLabel = (stage: PipelineStage) => PIPELINE_STAGES.find(item => item.key === stage)?.label ?? (stage === 'Other' ? 'Unmapped' : stage);
/** Pipeline order; Unmapped sorts after the last stage, as its box sits last. */
const stageRank = (stage: PipelineStage) => { const rank = PIPELINE_STAGES.findIndex(item => item.key === stage); return rank < 0 ? PIPELINE_STAGES.length : rank; };
/** Days in the current stage: verified, else first observed (a floor); null when unknown or no longer active. */
const waitOf = (journey: ApplicationJourney) => (!journey.active ? null : journey.ageDays ?? journey.observedAgeDays);
/** Below this width (the md breakpoint) a side panel's table has no room for its own Stage column. */
const ROOMY = 768;

export function PipelineApplicationsTable({ applications, stale, outcomeStage, showStage = false, caption = 'Applications in this stage', onBeforeChange }: {
  applications: ApplicationJourney[];
  /** The stage's verified stale applications: their wait shows amber. */
  stale: readonly ApplicationJourney[];
  /** On the pass-through view, the stage whose outcome each row shows. */
  outcomeStage?: PipelineStage;
  /** Always show the Stage column (every stage listed together), even when the rows happen to share one. */
  showStage?: boolean;
  caption?: string;
  /** Called before a sort redraws the rows, so the caller can hold the roster's height (a page change pins the pager instead). */
  onBeforeChange?: () => void;
}) {
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'wait', direction: 'desc' });
  const [page, setPage] = useState(0);
  // One paging control at every width: the pager. A phone's cards are taller, so a page holds the cards' usual 10.
  const phone = useIsMobile();
  const pageSize = phone ? DEFAULT_MOBILE_PAGE_SIZE : PAGE;
  // How wide the table's box is, read before paint so the first frame already
  // has its final columns. 0 (not laid out, as in tests) reads as roomy.
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    setBoxWidth(box.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setBoxWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const staleSet = useMemo(() => new Set(stale.map(journey => journey.candidate.candidate_id)), [stale]);

  const sorted = useMemo(() => {
    const value = (journey: ApplicationJourney): number | string => {
      switch (sort.column) {
        case 'stage': case 'candidate': return stageRank(journey.current);
        case 'source': return getNormalizedSource(journey.candidate);
        case 'next': return journey.nextInterview?.at.getTime() ?? Number.POSITIVE_INFINITY;
        case 'votes': return journey.votes ? journey.votes.yes - journey.votes.no : Number.NEGATIVE_INFINITY;
        case 'outcome': return outcomeStage ? Number(journey.outcomes.get(outcomeStage) ?? -1) : 0;
        default: return waitOf(journey) ?? -1;
      }
    };
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...applications].sort((a, b) => {
      const x = value(a); const y = value(b);
      return (typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number)) * dir;
    });
  }, [applications, sort, outcomeStage]);

  // One stage for every row (the usual view): its column would only repeat the title.
  const oneStage = !showStage && applications.every(journey => journey.current === applications[0]?.current && !journey.acceptedAt && journey.offerAgeDays === null);
  // A side panel (the Open req status drawer) has no room for a Stage column
  // beside the rest: each row's stage goes under its application instead, and
  // that column sorts by stage. A phone's cards already carry it as their subtitle.
  const stageUnder = !oneStage && !outcomeStage && !phone && boxWidth > 0 && boxWidth < ROOMY;
  const stageText = (journey: ApplicationJourney) => (journey.acceptedAt ? `Accepted ${formatDate(journey.acceptedAt)}` : stageLabel(journey.current));
  const offerLine = (journey: ApplicationJourney) => (journey.offerAgeDays !== null && !journey.acceptedAt ? `first extended ${journey.offerAgeDays} days ago` : null);
  const safePage = Math.min(page, Math.max(0, Math.ceil(sorted.length / pageSize) - 1));
  const shown = sorted.slice(safePage * pageSize, safePage * pageSize + pageSize);
  // The pages either side, so a page change finds its names already in memory.
  const nearby = useMemo(() => [
    ...sorted.slice((safePage + 1) * pageSize, (safePage + 2) * pageSize),
    ...(safePage > 0 ? sorted.slice((safePage - 1) * pageSize, safePage * pageSize) : []),
  ].map(journey => journey.candidate.candidate_id), [sorted, safePage, pageSize]);

  // The table splits its width by these shares (fixed layout): the application's
  // label and its source get the room, the short figures beside them less, so a
  // side panel's columns wrap evenly instead of the label breaking first.
  const width: Record<'candidate' | 'stage' | 'source' | 'wait' | 'next' | 'votes', string | undefined> = outcomeStage
    ? { candidate: undefined, stage: undefined, source: undefined, wait: undefined, next: undefined, votes: undefined }
    : oneStage || stageUnder
      ? { candidate: '31%', stage: undefined, source: '21%', wait: '15%', next: '18%', votes: '15%' }
      : { candidate: '26%', stage: '13%', source: '17%', wait: '15%', next: '16%', votes: '13%' };
  const columns: DataTableColumn<ApplicationJourney>[] = [
    {
      key: 'candidate',
      header: stageUnder ? 'Candidate · stage' : 'Candidate',
      sortable: stageUnder,
      width: width.candidate,
      render: journey => stageUnder
        ? <span className="block">
          <CandidateLabel candidateId={journey.candidate.candidate_id} atsCandidateId={journey.candidate.ats_candidate_id ?? null} />
          <span className="block text-muted-foreground">{stageText(journey)}{offerLine(journey) && <> · {offerLine(journey)}</>}</span>
        </span>
        : <CandidateLabel candidateId={journey.candidate.candidate_id} atsCandidateId={journey.candidate.ats_candidate_id ?? null} />,
    },
    {
      key: 'stage',
      header: 'Stage',
      sortable: true,
      width: width.stage,
      hidden: oneStage || stageUnder,
      render: journey => (
        <span className="text-foreground">
          {stageText(journey)}
          {offerLine(journey) && <span className="block text-xs text-muted-foreground">Offer {offerLine(journey)}</span>}
        </span>
      ),
    },
    { key: 'source', header: 'Source', sortable: true, width: width.source, render: journey => <span className="text-muted-foreground">{getNormalizedSource(journey.candidate)}</span> },
    {
      key: 'wait',
      header: 'Days in stage',
      sortable: true,
      width: width.wait,
      align: 'right',
      render: journey => {
        const wait = waitOf(journey);
        if (wait === null) return <span className="text-muted-foreground" title={journey.active ? 'Entry date unknown' : 'No longer in the active pipeline'}>{NA}</span>;
        const isStale = staleSet.has(journey.candidate.candidate_id);
        const floor = journey.ageDays === null;
        // The usual time beside it, when the stale rule had one for this stage: the same median it compared with.
        const usual = journey.stageBaseline && journey.stageBaseline.medianDays > 0 ? Math.round(journey.stageBaseline.medianDays) : null;
        return (
          <span className="whitespace-nowrap tabular-nums" title={floor ? `First seen in this stage ${wait} days ago; entry date unknown` : usual !== null ? `Usual: the median finished wait in this stage, ${journey.stageBaseline!.cohort}` : undefined}>
            <span className={isStale ? 'font-semibold text-warning' : 'text-foreground'}>{floor ? '≥' : ''}{wait}</span>{isStale && <span className="sr-only"> days, stale</span>}
            {usual !== null && <span className="text-muted-foreground"> · usual {usual}</span>}
          </span>
        );
      },
    },
    {
      key: 'next',
      header: 'Next interview',
      sortable: true,
      width: width.next,
      render: journey => journey.nextInterview
        ? <span className="text-foreground"><span className="whitespace-nowrap">{format(journey.nextInterview.at, 'MMM d, h:mm a')}</span><span className="block text-xs text-muted-foreground">{stageLabel(journey.nextInterview.stage)}</span></span>
        : <span className="text-muted-foreground">None booked</span>,
    },
    {
      key: 'votes',
      header: 'Scorecards',
      sortable: true,
      width: width.votes,
      render: journey => {
        const votes = journey.votes;
        if (!votes || votes.yes + votes.no === 0) return <span className="text-muted-foreground">{NA}</span>;
        return (
          <span className="tabular-nums">
            {votes.yes > 0 && <span className="text-success">{votes.yes} yes</span>}
            {votes.yes > 0 && votes.no > 0 && <span className="text-muted-foreground"> · </span>}
            {votes.no > 0 && <span className="text-destructive">{votes.no} no</span>}
          </span>
        );
      },
    },
    ...(outcomeStage ? [{
      key: 'outcome',
      header: 'Outcome',
      sortable: true,
      render: (journey: ApplicationJourney) => {
        const passed = journey.outcomes.get(outcomeStage);
        return passed === undefined ? <span className="text-muted-foreground">{NA}</span> : <span className={passed ? 'text-success' : 'text-muted-foreground'}>{passed ? 'Progressed' : 'Exited'}</span>;
      },
    }] : []),
  ];

  // The pager stays under the finger. A page change notes where the pager sits
  // on screen; once the new page is drawn, before it paints, the scroll box (or
  // the window) moves by however far the pager went, so a shorter page scrolls
  // up rather than pulling the pager up, and a taller one scrolls down. Only
  // what scrolling cannot make up (a shorter page near the top) is held as
  // height under the rows, and that hold goes at the next page change. Rows
  // that settle a beat later (a name arriving in place of its placeholder)
  // are pinned the same way, for a moment and for as long as the page's names
  // are loading, until the reader scrolls. The pages either side have their
  // names fetched ahead, so a page change rarely waits for any. The list
  // itself never jumps back to its top.
  const rowsRef = useRef<HTMLDivElement>(null);
  const pagerRef = useRef<HTMLDivElement>(null);
  const namesLoading = useRef(false);
  const pagerAt = useRef<{ top: number; scroller: HTMLElement | null } | null>(null);
  const changePage = (next: number) => {
    const pager = pagerRef.current;
    pagerAt.current = pager ? { top: pager.getBoundingClientRect().top, scroller: scrollParentOf(pager) } : null;
    setPage(next);
  };
  useLayoutEffect(() => {
    const before = pagerAt.current;
    pagerAt.current = null;
    const rows = rowsRef.current;
    const pager = pagerRef.current;
    if (!before || !rows || !pager) return undefined;
    const scrollTop = () => (before.scroller ? before.scroller.scrollTop : window.scrollY);
    const scrollHeight = () => (before.scroller ? before.scroller.scrollHeight : document.documentElement.scrollHeight);
    // Where the pin last left the scroll, and how tall the content was then.
    let expected = scrollTop();
    let expectedHeight = scrollHeight();
    const pin = () => {
      rows.style.minHeight = '';
      const moved = pager.getBoundingClientRect().top - before.top;
      if (Math.abs(moved) >= 1) {
        const by = moved < 0 ? Math.max(moved, -scrollTop()) : moved;
        if (before.scroller) before.scroller.scrollTop += by; else window.scrollBy(0, by);
        const left = pager.getBoundingClientRect().top - before.top;
        if (left < -1) rows.style.minHeight = `${Math.ceil(rows.offsetHeight - left)}px`;
      }
      expected = scrollTop();
      expectedHeight = scrollHeight();
    };
    pin();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(pin);
    const started = Date.now();
    let settle = 0;
    const input = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    // The reader's own scroll ends the pin: a scrollbar drag has no wheel or
    // touch. A scroll the pin made does not, nor one the browser made as the
    // content changed height (a clamp, or Chromium's scroll anchoring): the
    // observer pins those back.
    const onScroll = (event: Event) => {
      const target = event.target === document ? null : event.target;
      if (target !== before.scroller || scrollHeight() !== expectedHeight) return;
      if (Math.abs(scrollTop() - expected) > 1) stop();
    };
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(settle);
      for (const type of input) window.removeEventListener(type, stop, true);
      window.removeEventListener('scroll', onScroll, true);
    };
    let namesSeenAt = started;
    const wait = () => {
      const now = Date.now();
      if (namesLoading.current) namesSeenAt = now;
      if (now - started >= PIN_CAP_MS || (now - started >= PIN_MS && now - namesSeenAt >= PIN_AFTER_NAMES_MS)) { stop(); return; }
      settle = window.setTimeout(wait, Math.max(100, PIN_MS - (now - started)));
    };
    wait();
    for (const type of input) window.addEventListener(type, stop, true);
    window.addEventListener('scroll', onScroll, true);
    observer.observe(rows);
    return stop;
  }, [safePage]);
  // A new sort starts a new list: no hold from its paging.
  useLayoutEffect(() => { if (rowsRef.current) rowsRef.current.style.minHeight = ''; }, [sort]);
  const pagination = sorted.length > pageSize ? { page: safePage, pageSize, totalItems: sorted.length, onPageChange: changePage } : undefined;

  return (
    <div ref={boxRef}>
    <CandidateNamesScope candidateIds={shown.map(journey => journey.candidate.candidate_id)} prefetchIds={nearby} loadingRef={namesLoading}>
      <div ref={rowsRef}>
        <DataTableV2
          columns={columns}
          data={shown}
          keyExtractor={journey => journey.candidate.candidate_id}
          sortColumn={sort.column}
          sortDirection={sort.direction}
          onSort={(column, direction) => { onBeforeChange?.(); setSort({ column, direction }); setPage(0); }}
          density="compact"
          caption={caption}
          rowLabel={journey => journey.candidate.candidate_id}
          noEvidence="Each row is one application; its name opens the candidate."
          // One paging control: the pager under the rows (the cards' own Show more is off).
          mobileCards={{ titleKey: 'candidate', ...(oneStage ? {} : { subtitleKey: 'stage' }), primaryKeys: ['wait', 'next', 'votes', ...(outcomeStage ? ['outcome'] : [])], mobilePageSize: 0 }}
        />
      </div>
      {pagination && <div ref={pagerRef}><TablePagination pagination={pagination} /></div>}
    </CandidateNamesScope>
    </div>
  );
}

export default PipelineApplicationsTable;
