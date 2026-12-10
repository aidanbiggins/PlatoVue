import { useNavigate } from 'react-router-dom';
import { relatedPages } from '../pageMeta';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { SubViewHeader } from '../SubViewHeader';
import { EmptyStateV2 } from '../EmptyStateV2';
import { personLineProps, useReportingLinesOn, usePersonLine } from '../common/personLine';
import { ChartSkeletonV2 } from '../ChartSkeletonV2';
import { ArrowDownWideNarrow, ArrowUpWideNarrow } from 'lucide-react';
import { IconButton, Segmented, Select } from '../../common/controls';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA, formatDateRange } from '../format';
import { RiseIn } from '../RiseIn';
import { useEvidence } from '../evidence';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { calculateAllComplexityScores, createHMWeightsMap } from '../../../services/complexityScoring';
import { makeActionableRecruiterFilter } from '../../../services/enrichment/selectors';
import { evidenceLookup, evidenceRowsForIds, evidenceRowsForRefs, evidenceSection, requisitionEvidenceSection } from '../../../services/evidenceRows';
import { activeCandidateRowsOnReqs } from '../../../services/outcomeEvidence';
import {
  SCREENS_NOT_RECORDED, STAT_INFO, STAT_ORDER, TEMPO_INFO, buildCharacterSheets,
  type CharacterSheet, type Measure, type StatKey, type StatValue, type TempoMeasure,
} from '../../../services/characterSheetService';
import { productivityReportOf } from '../../../types/recruiterProductivityTypes';
import { CAPACITY_CONSTANTS } from '../../../types/capacityTypes';
import { readAccess } from '../../../services/memberAccessService';
import { reqMatchesFilters } from '../../../services/filterUtils';
import type { Candidate } from '../../../types/entities';
import type { EvidenceRow, EvidenceSectionSpec } from '../../../types/evidence';
import type { RecruiterSummary } from '../../../types/metrics';
import { characterSheetsHelp } from '../../../help/pageHelp/characterSheets';
import { recruiterPath } from '../../../routes/entityPaths';

type View = 'sheets' | 'table';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const days = (v: number) => `${Math.round(v)}d`;
const perWeek = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 });

/** The noun a rate's cases are counted in. */
const RATE_NOUN: Partial<Record<StatKey, string>> = {
  CON: 'open reqs moving',
  INT: 'passed the HM screen',
  WIS: 'onsites got an offer',
  CHA: 'decided offers accepted',
};

const TEMPO_SHORT = { pace: 'App → HM', fill: 'Fill', find: 'Found' } as const;

/**
 * The stat's figure, beside what other recruiters got on the same kinds of
 * reqs. A Tempo part too thin to count toward the score is dimmed and says so.
 */
function statLines(key: StatKey, st: StatValue): Array<{ text: string; dim: boolean }> {
  if (key === 'DEX') {
    return (st.parts ?? []).map(p => ({
      text: `${TEMPO_SHORT[p.part]} ${p.actual === null ? NA : `typically ${days(p.actual)}`}${p.expected !== null && p.actual !== null ? ` · ${days(p.expected)} expected` : ''}${p.score === null && p.n > 0 ? ' · not scored' : ''}`,
      dim: p.score === null,
    }));
  }
  if (key === 'STR' && st.unscored === SCREENS_NOT_RECORDED) return [{ text: SCREENS_NOT_RECORDED, dim: false }];
  if (st.actual === null) return [{ text: st.unscored ?? 'No cases in range', dim: false }];
  const expected = st.expected === null ? '' : key === 'STR' ? ` · ${perWeek(st.expected)} expected` : ` · ${pct(st.expected)} expected`;
  if (key === 'STR') return [{ text: `${perWeek(st.actual)} screens held a week${expected}`, dim: false }];
  return [{ text: `${pct(st.actual)} · ${st.passed} of ${st.n} ${RATE_NOUN[key]}${expected}`, dim: false }];
}

const LUCK_LABEL: Record<CharacterSheet['luck']['level'], string> = {
  low: 'Luck: low · solid data',
  medium: 'Luck: some · a thin stat',
  high: 'Luck: high · thin data',
};
// Luck is how much of the sheet could be chance: high luck is thin data, not a lucky recruiter.
// Neutral at every level: thin data is a caveat, not a warning.
const LUCK_TONE = 'bg-muted/60 text-muted-foreground ring-border';

/**
 * A label joined into a sentence ("by open reqs"): only its first word is
 * lowercased, and not when that word is an acronym (STR, HM).
 */
const joined = (label: string) => (/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);

const difficultyText = (m: number | null) => (m === null ? NA : `${m.toLocaleString(undefined, { maximumFractionDigits: 2 })}×`);

/** How a measure compares, in words, for a drawer. */
function compareLine(m: Measure, unit: (v: number) => string, fasterIsBetter = false): string {
  if (m.actual === null) return 'No cases in range.';
  if (m.expected === null) return `${unit(m.actual)}. No other recruiter has results on these kinds of reqs to compare with.`;
  const better = fasterIsBetter ? m.actual < m.expected : m.actual > m.expected;
  // Level when the figures read the same as shown, so "7d against 7d" never says behind.
  const same = unit(m.actual) === unit(m.expected);
  return `${unit(m.actual)} against ${unit(m.expected)} expected from other recruiters on the same kinds of reqs${same ? ': level' : better ? ': ahead' : ': behind'}.`;
}

const scoreLine = (m: Measure) => (m.score !== null ? `Score ${m.score} of 20, ranked among ${m.rankedAmong} recruiters in view.` : `${m.unscored ?? 'Unscored'}.`);

const MIN_CASES = CAPACITY_CONSTANTS.MIN_N_FOR_FIT_PAIR;

const COMPARISON =
  'Expected is what other recruiters got on the same kinds of reqs: the same function, then the same level, then the same hiring manager, leaning on the wider group when a narrower one has little data. A recruiter’s own results never set their own expectation.';

export function CharacterSheetsTabV2() {
  const { state, selectRecruiter } = useDashboard();
  const navigate = useNavigate();
  const { mask } = useMask();
  const linesOn = useReportingLinesOn();
  const { openEvidence } = useEvidence();
  const { computing } = useMetricsReadiness(state);
  const { dataStore, filters } = state;
  // A phone sets the view and the order in one View sheet, and opens on the
  // table: every sheet in a column runs to thousands of pixels, and a row
  // still opens its recruiter's sheet.
  const phone = useIsMobile();
  const [view, setView] = useState<View>(() => (phone ? 'table' : 'sheets'));
  const [order, setOrder] = useState<string>('name');
  const [sortColumn, setSortColumn] = useState<string>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => { if (!phone) setSheetOpen(false); }, [phone]);
  const range = filters?.dateRange ? formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate) : 'the selected date range';

  const summaries = state.overview?.recruiterSummaries;
  const lockedRecruiters = readAccess(state.memberAccess)?.lockedFilters?.recruiterIds;
  // The whole board sets each recruiter's expectations, even with the Recruiters filter on.
  const board = state.overview?.recruiterSummariesUnfiltered ?? summaries;
  // No report yet: screens are taken as recorded, as Productivity does.
  const screensRecorded = productivityReportOf(state)?.recorded.screens !== false;
  const built = useMemo(() => {
    if (!summaries || !board || !filters?.dateRange) return null;
    const actionable = makeActionableRecruiterFilter(dataStore.users);
    // The selected recruiters' own rows come from the whole board too: the
    // filtered rows drop candidates they are credited on in others' reqs.
    const inView = board.filter(s => actionable(s.recruiterId) && (!filters.recruiterIds?.length || filters.recruiterIds.includes(s.recruiterId)));
    // A member an admin locked to some recruiters sees only those cards, but
    // each is still ranked against the whole team (team figures, never
    // another person's rows): the other recruiters are scored and not shown.
    const lockedToRecruiters = !!lockedRecruiters?.length;
    const ranked = lockedToRecruiters ? board.filter(s => actionable(s.recruiterId)) : inView;
    const shownIds = new Set(inView.map(s => s.recruiterId));
    // Only the candidates the board's rows name, in one pass.
    const want = new Set<string>();
    const note = (s: RecruiterSummary) => {
      const ids = s.outcomes.ids;
      for (const list of [ids?.hireIds, ids?.acceptedOfferIds, ids?.declinedOfferIds, ids?.timeToFillMeasuredIds]) for (const id of list ?? []) want.add(id);
      const y = s.executionVolume?.screenYield;
      for (const r of [...(y?.advancedScreens ?? []), ...(y?.missedScreens ?? []), ...(y?.pendingScreens ?? [])]) want.add(r.candidateId);
      for (const conv of [s.funnelConversion.screenToHmScreen, s.funnelConversion.onsiteToOffer]) {
        for (const r of conv.enteredRefs ?? []) want.add(r.candidateId);
        for (const r of conv.convertedRefs ?? []) want.add(r.candidateId);
      }
    };
    board.forEach(note);
    inView.forEach(note);
    const candidateById = new Map<string, Candidate>();
    for (const c of dataStore.candidates) if (want.has(c.candidate_id)) candidateById.set(c.candidate_id, c);
    const openIds = new Set(inView.flatMap(s => s.aging.openReqIds ?? []));
    const complexityByReq = calculateAllComplexityScores(dataStore.requisitions.filter(r => openIds.has(r.req_id)), createHMWeightsMap(state.hmFriction), dataStore.config);
    // The reqs inside the master filters other than Recruiters (any dates): Volume compares on these.
    const anyTime = { ...filters, recruiterIds: undefined, dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) } };
    const inScopeReqIds = new Set(dataStore.requisitions.filter(r => reqMatchesFilters(r, anyTime)).map(r => r.req_id));
    const sheets = buildCharacterSheets({
      summaries: ranked, board, requisitions: dataStore.requisitions, candidateById, complexityByReq,
      range: { start: filters.dateRange.startDate, end: filters.dateRange.endDate },
      inScopeReqIds,
      screensRecorded,
    });
    const all = [...complexityByReq.values()].sort((a, b) => a - b);
    const m = Math.floor(all.length / 2);
    const teamDifficulty = all.length === 0 ? null : all.length % 2 ? all[m] : (all[m - 1] + all[m]) / 2;
    return { sheets: sheets.filter(sh => shownIds.has(sh.recruiterId)), rankedCount: ranked.length, teamDifficulty, candidateById };
  }, [lockedRecruiters, summaries, board, dataStore.users, dataStore.candidates, dataStore.requisitions, dataStore.config, state.hmFriction, filters, screensRecorded]);

  const teamDifficulty = built?.teamDifficulty ?? null;
  const sheets = useMemo(() => {
    if (!built) return null;
    const list = [...built.sheets];
    if (order === 'name') return list.sort((a, b) => a.name.localeCompare(b.name));
    // Highest score first; unscored last.
    return list.sort((a, b) => (b.stats[order as StatKey].score ?? -1) - (a.stats[order as StatKey].score ?? -1) || a.name.localeCompare(b.name));
  }, [built, order]);

  const lookup = useMemo(() => evidenceLookup(dataStore.requisitions, dataStore.users), [dataStore.requisitions, dataStore.users]);
  const candidateById = built?.candidateById;

  /** People rows, each carrying its own figure. */
  const rowsWith = useCallback((ids: string[], at: (c: Candidate) => Date | null, figure?: (id: string) => { value: number; text: string } | null): EvidenceRow[] => {
    if (!candidateById) return [];
    const rows = evidenceRowsForIds(ids, candidateById, lookup, at);
    return figure ? rows.map(r => { const f = figure(r.candidateId); return f ? { ...r, measure: f } : r; }) : rows;
  }, [candidateById, lookup]);

  const openStat = useCallback((sheet: CharacterSheet, key: StatKey) => {
    const st = sheet.stats[key];
    const info = STAT_INFO[key];
    const title = `${mask(sheet.name, 'name')} · ${key} ${info.name}`;
    const ev = st.evidence;
    let description = '';
    let sections: EvidenceSectionSpec[] = [];
    if (ev.kind === 'stage') {
      const [enteredLabel, convertedLabel] = key === 'WIS' ? ['Reached onsite', 'Got an offer'] : ['Reached the screen', 'Passed to the HM screen'];
      description = `${info.meaning}, over ${range}. ${compareLine(st, pct)} ${scoreLine(st)}`;
      sections = [
        evidenceSection('converted', convertedLabel, rowsWith(ev.convertedIds, c => ev.at.get(c.candidate_id) ?? null), 'Entered on'),
        evidenceSection('not', `${enteredLabel}, did not pass`, rowsWith(ev.enteredIds.filter(id => !ev.convertedIds.includes(id)), c => ev.at.get(c.candidate_id) ?? null), 'Entered on'),
      ];
    } else if (ev.kind === 'offers') {
      description = `${info.meaning}, over ${range}: accepted ÷ (accepted + declined); offers still pending are left out. ${compareLine(st, pct)} ${scoreLine(st)}`;
      sections = [
        evidenceSection('accepted', 'Accepted', rowsWith(ev.acceptedIds, c => c.offer_accepted_at ?? null), 'Accepted on'),
        evidenceSection('declined', 'Declined by the candidate', rowsWith(ev.declinedIds, c => c.offer_extended_at ?? null), 'Offer extended on'),
      ];
    } else if (ev.kind === 'reqs') {
      const moving = ev.openReqIds.filter(id => !ev.stalledReqIds.includes(id));
      description = `${info.meaning}. A req is stalled after ${dataStore.config.thresholds.stalledReqDays} days with no candidate activity. ${compareLine(st, pct)} ${scoreLine(st)}`;
      sections = [
        requisitionEvidenceSection('moving', 'Open and moving', moving, lookup, activeCandidateRowsOnReqs(moving, dataStore.candidates, lookup)),
        requisitionEvidenceSection('stalled', 'Stalled', ev.stalledReqIds, lookup, activeCandidateRowsOnReqs(ev.stalledReqIds, dataStore.candidates, lookup)),
      ];
    } else if (ev.kind === 'volume' && st.unscored === SCREENS_NOT_RECORDED) {
      description = `${info.meaning}. ${SCREENS_NOT_RECORDED}, so Volume has no figure, no score, and is left out of Luck.`;
      sections = [];
    } else if (ev.kind === 'volume') {
      description = `${info.meaning}: every screen they held over ${range} (each screen once, credited to whoever sat it), ÷ the weeks in the range. Expected is what other recruiters held on the same kinds of reqs, for the weeks each of this recruiter's own reqs (inside the filters) was open. ${compareLine(st, v => `${perWeek(v)} a week`)} ${scoreLine(st)} Command Center's Screens/wk counts the same screens but reads the median of the last three full weeks, so the two differ when the pace changed.${ev.undatedScreens ? ` ${ev.undatedScreens} of the screens were on reqs they don't own (or with no opening date): extra work in the total, not part of their expected.` : ''}`;
      sections = [
        evidenceSection('screens', 'Screens held', candidateById ? evidenceRowsForRefs(ev.screens, candidateById, lookup) : [], 'Screen on'),
        requisitionEvidenceSection('reqs', 'Their reqs (the comparison)', ev.reqIds, lookup, activeCandidateRowsOnReqs(ev.reqIds, dataStore.candidates, lookup), {
          measureHeader: 'Screens a week',
          measureOf: (_req, reqId) => { const v = st.values.get(reqId); return { value: v ?? null, text: v === undefined ? NA : perWeek(v) }; },
        }),
      ];
    } else {
      const parts = st.parts ?? [];
      description = `${info.meaning}, over ${range}. Tempo is ranked once on its parts with ${MIN_CASES} or more cases, combined; a part with fewer is shown but does not count. ${scoreLine(st)} ${parts.map(p => `${TEMPO_INFO[p.part].name}: typically ${compareLine(p, days, true)}${p.median != null ? ` Median ${days(p.median)}${p.part === 'fill' ? ', the Recruiter page\'s time to fill' : ''}.` : ''}${p.score === null ? ` Not scored: ${(p.unscored ?? '').toLowerCase()}.` : ''}`).join(' ')}`;
      const dayFigure = (p: TempoMeasure) => (id: string) => { const v = p.values.get(id); return v === undefined ? null : { value: v, text: days(v) }; };
      sections = parts.flatMap(p => {
        const at = p.part === 'pace' ? (c: Candidate) => c.applied_at ?? null : p.part === 'fill' ? (c: Candidate) => c.hired_at ?? null : (c: Candidate) => c.applied_at ?? null;
        const main: EvidenceSectionSpec = {
          ...evidenceSection(p.part, `${TEMPO_INFO[p.part].name} (${p.score !== null ? `score ${p.score}` : p.unscored ?? 'unscored'})`, rowsWith([...p.values.keys()], at, dayFigure(p)), p.part === 'fill' ? 'Hired on' : 'Applied on'),
          measureHeader: 'Days',
        };
        return p.excludedIds.length
          ? [main, evidenceSection(`${p.part}-out`, 'Applied before the opening (left out)', rowsWith(p.excludedIds, c => c.applied_at ?? null), 'Applied on')]
          : [main];
      });
    }
    openEvidence({ title, description: `${description} ${COMPARISON}`, sections });
  }, [mask, range, rowsWith, lookup, openEvidence, dataStore.config.thresholds.stalledReqDays, dataStore.candidates, candidateById]);

  const openReqs = useCallback((sheet: CharacterSheet, withDifficulty: boolean) => {
    const ids = withDifficulty ? sheet.difficulty.reqIds : sheet.openReqIds;
    openEvidence({
      title: `${mask(sheet.name, 'name')} · ${withDifficulty ? 'Req difficulty' : 'Open reqs carried'}`,
      description: withDifficulty
        ? `Median difficulty ${difficultyText(sheet.difficulty.median)} across ${ids.length} open reqs; the median across every open req in view is ${difficultyText(teamDifficulty)}. Difficulty is the req complexity score: the level, market, niche and hiring-manager weights multiplied together, 1× when none applies. It is shown for context; the stats are compared against other recruiters' results on the same kinds of reqs instead.`
        : `${ids.length} open reqs they own or are credited on.`,
      sections: [requisitionEvidenceSection('open', 'Open reqs', ids, lookup, activeCandidateRowsOnReqs(ids, dataStore.candidates, lookup))],
    });
  }, [mask, lookup, openEvidence, dataStore.candidates, teamDifficulty]);

  const openClass = useCallback((sheet: CharacterSheet) => {
    openEvidence({
      title: `${mask(sheet.name, 'name')} · Class`,
      description: `Where their hires over ${range} came from, by the req's function.`,
      sections: sheet.classes.map(c => evidenceSection(`class-${c.name}`, c.name, rowsWith(c.hireIds, x => x.hired_at ?? null), 'Hired on', 'hire')),
    });
  }, [mask, range, rowsWith, openEvidence]);

  const tableRows = useMemo(() => {
    if (!sheets) return [];
    const dir = sortDirection === 'asc' ? 1 : -1;
    const val = (s: CharacterSheet): number | string => {
      if (sortColumn === 'name') return s.name;
      if (sortColumn === 'open') return s.openReqIds.length;
      if (sortColumn === 'difficulty') return s.difficulty.median ?? -1;
      return s.stats[sortColumn as StatKey]?.score ?? -1;
    };
    return [...sheets].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * dir || a.name.localeCompare(b.name);
    });
  }, [sheets, sortColumn, sortDirection]);

  // The recruiter's own address (the id in it), so the page can be shared.
  const openRecruiter = useCallback((sheet: CharacterSheet) => {
    selectRecruiter(sheet.recruiterId);
    navigate(recruiterPath(sheet.recruiterId));
  }, [selectRecruiter, navigate]);

  const showSheet = useCallback((sheet: CharacterSheet) => {
    setView('sheets');
    requestAnimationFrame(() => document.getElementById(`sheet-${sheet.recruiterId}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }, []);

  const columns: DataTableColumn<CharacterSheet>[] = [
    { key: 'name', header: 'Recruiter', sortable: true, render: s => <span className="text-sm text-foreground font-medium" {...personLineProps(s.recruiterId, linesOn)}>{mask(s.name, 'name')}</span> },
    ...STAT_ORDER.map((key): DataTableColumn<CharacterSheet> => ({
      key, header: key, align: 'right', sortable: true, width: '64px', cellClass: 'tabular-nums',
      render: s => s.stats[key].score ?? <span className="text-muted-foreground">{NA}</span>,
    })),
    { key: 'open', header: 'Open reqs', align: 'right', sortable: true, width: '96px', cellClass: 'tabular-nums', render: s => s.openReqIds.length },
    { key: 'difficulty', header: 'Difficulty', align: 'right', sortable: true, width: '96px', cellClass: 'tabular-nums', render: s => difficultyText(s.difficulty.median) },
  ];

  // ── A phone's View sheet ───────────────────────────────────
  // One Sort by serves both views: the sheet order in Sheets, the table's
  // sort (the headers' state) in Table.
  const orderOptions = [{ value: 'name', label: 'Name' }, ...STAT_ORDER.map(k => ({ value: k, label: `${k} ${STAT_INFO[k].name}` }))];
  const tableSortOptions = columns.filter(c => c.sortable).map(c => ({ value: c.key, label: c.header }));
  // Picking a column starts it in its natural order: names A to Z, scores
  // and counts highest first. Picking the column already chosen changes
  // nothing; only the direction button flips the order.
  const pickTableSort = (column: string) => {
    if (column === sortColumn) return;
    setSortDirection(column === 'name' ? 'asc' : 'desc');
    setSortColumn(column);
  };
  const sortPhrase = view === 'sheets'
    ? `by ${joined(orderOptions.find(o => o.value === order)?.label ?? order)}`
    : `by ${joined(tableSortOptions.find(o => o.value === sortColumn)?.label ?? sortColumn)}${sortColumn === 'name' ? (sortDirection === 'desc' ? ', Z to A' : '') : (sortDirection === 'asc' ? ', lowest first' : '')}`;
  // How a score reads stays on screen: among whom, and only when anyone is ranked.
  const rankedCount = built?.rankedCount ?? sheets?.length ?? 0;
  const scoredPhrase = sheets && rankedCount > 1
    ? `scored 1–20 against the ${rankedCount} recruiters ${built && built.rankedCount > sheets.length ? 'on the team' : 'in view'}`
    : '';
  const viewState = [view === 'sheets' ? 'Sheets' : 'Table', sortPhrase, scoredPhrase].filter(Boolean).join(' · ');
  const statKey = <p className="text-xs text-muted-foreground">{STAT_ORDER.map(k => `${k} ${STAT_INFO[k].name.toLowerCase()}`).join(' · ')}</p>;

  return (
    // On a phone the View bar stays put when the view changes; only the content rises in.
    <RiseIn className="space-y-4 md:space-y-6" deps={[phone ? 'phone' : view]}>
      <SubViewHeader
        title="Character sheets"
        navId="diagnose:character-sheets"
        related={relatedPages('diagnose:character-sheets')}
        // The like-for-like comparison is in the help, the range in the master filter.
        helpContent={characterSheetsHelp}
      />
      {phone ? (
        // The control row (View at its right end), then the line that says
        // how the page is set at full width: two lines' room, so a choice
        // rewrites it in place and never moves the sheets.
        <div className="space-y-2">
          <div className="flex justify-end">
            <ViewButton state={viewState} onClick={() => setSheetOpen(true)} />
          </div>
          <ViewStateLine>{viewState}</ViewStateLine>
        </div>
      ) : (
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <Segmented ariaLabel="Character sheets view" value={view} onChange={setView} options={[{ value: 'sheets', label: 'Sheets' }, { value: 'table', label: 'Table' }]} />
          {view === 'sheets' && (
            <div className="flex items-center gap-2 md:w-56">
              <span id="sheet-order-label" className="text-xs text-muted-foreground whitespace-nowrap">Sort by</span>
              <Select
                id="sheet-order"
                labelledBy="sheet-order-label"
                value={order}
                onChange={setOrder}
                options={[{ value: 'name', label: 'Name' }, ...STAT_ORDER.map(k => ({ value: k, label: `${k} ${STAT_INFO[k].name}` }))]}
              />
            </div>
          )}
        </div>
        {sheets && (built?.rankedCount ?? 0) > 1 && (
          // How a score reads: among whom. How many cases a stat needs is in the help.
          <p className="text-xs text-muted-foreground">
            Scored 1–20 against the {built?.rankedCount ?? sheets.length} recruiters {built && built.rankedCount > sheets.length ? 'on the team' : 'in view'}
          </p>
        )}
      </div>
      )}

      {!sheets || (sheets.length === 0 && state.silentRecompute) ? (
        computing || state.silentRecompute ? (
          <div className="glass-panel p-4" aria-busy="true"><span className="sr-only" role="status">Rolling the stats…</span><ChartSkeletonV2 height={240} bars={6} /></div>
        ) : (
          <EmptyStateV2 title="No recruiter data loaded" description="Load or sync your data to see character sheets." />
        )
      ) : sheets.length === 0 ? (
        <EmptyStateV2 title="No recruiters in view" description="No active recruiter owns or is credited on a req inside the current filters. Widen the filters or the date range." />
      ) : view === 'table' ? (
        <div className="glass-panel p-4">
          {/* The columns and a phone's cards use the short stat names, so the
              table keys them here; each sheet names its own stats. */}
          <div className="mb-2 px-1">{statKey}</div>
          <DataTableV2<CharacterSheet>
            columns={columns}
            data={tableRows}
            keyExtractor={s => s.recruiterId}
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={(c, d) => { setSortColumn(c); setSortDirection(d); }}
            onRowClick={showSheet}
            caption="Each recruiter's stat scores; select a row to open their sheet"
            rowLabel={s => mask(s.name, 'name')}
            mobileCards={{ titleKey: 'name', primaryKeys: ['STR', 'DEX', 'INT', 'CHA'], mobilePageSize: 10, sortControl: 'none' }}
            minWidth="720px"
          />
        </div>
      ) : (
        // Every card spans the same nine rows of one grid (subgrid), so a stat
        // sits on the same line in every card across a row.
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-4 gap-y-4">
          {sheets.map(sheet => (
            <SheetCard key={sheet.recruiterId} sheet={sheet} name={mask(sheet.name, 'name')} inView={built?.rankedCount ?? sheets.length} teamDifficulty={teamDifficulty} onStat={openStat} onReqs={openReqs} onClass={openClass} onOpenRecruiter={openRecruiter} />
          ))}
        </div>
      )}

      {/* A phone's View options: Sheets or Table, and the order. Each choice
          applies as it is made; the line under View says how it is set. */}
      {phone && (
        <ViewSheet open={sheetOpen} onClose={() => setSheetOpen(false)} subtitle="Character sheets">
          <ViewSheetSection label="Show as">
            <Segmented fill ariaLabel="Character sheets view" value={view} onChange={setView} options={[{ value: 'sheets', label: 'Sheets' }, { value: 'table', label: 'Table' }]} />
          </ViewSheetSection>
          <ViewSheetSection label="Sort by" labelId="sheet-sheet-sort">
            {view === 'sheets' ? (
              <Select id="sheet-sheet-sort-select" labelledBy="sheet-sheet-sort" value={order} onChange={setOrder} options={orderOptions} />
            ) : (
              <div className="flex items-center gap-2">
                <Select id="sheet-sheet-sort-select" labelledBy="sheet-sheet-sort" value={sortColumn} onChange={pickTableSort} options={tableSortOptions} className="min-w-0 flex-1" />
                <IconButton
                  aria-label={sortDirection === 'desc' ? 'Sort ascending' : 'Sort descending'}
                  onClick={() => setSortDirection(sortDirection === 'desc' ? 'asc' : 'desc')}
                >
                  {sortDirection === 'desc' ? <ArrowDownWideNarrow className="h-4 w-4" aria-hidden="true" /> : <ArrowUpWideNarrow className="h-4 w-4" aria-hidden="true" />}
                </IconButton>
              </div>
            )}
          </ViewSheetSection>
        </ViewSheet>
      )}
    </RiseIn>
  );
}

const LINK = 'min-h-[44px] md:min-h-[28px] text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm';
const ROW = 'flex w-full items-start gap-3 rounded-md px-2 py-2 min-h-[44px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary hover:bg-muted/40';

function SheetCard({ sheet, name, inView, teamDifficulty, onStat, onReqs, onClass, onOpenRecruiter }: {
  sheet: CharacterSheet;
  name: string;
  /** Recruiters in view: a score ranked among fewer says how many. */
  inView: number;
  teamDifficulty: number | null;
  onStat: (sheet: CharacterSheet, key: StatKey) => void;
  onReqs: (sheet: CharacterSheet, withDifficulty: boolean) => void;
  onClass: (sheet: CharacterSheet) => void;
  onOpenRecruiter: (sheet: CharacterSheet) => void;
}) {
  const top = sheet.classes[0];
  const nameLine = usePersonLine(sheet.recruiterId);
  // Nine children, always: header, class, load, then the six stats.
  return (
    <article
      id={`sheet-${sheet.recruiterId}`}
      // On a phone the card never grows past the screen (a long name
      // truncates) and the Luck chip drops under the name when both do not fit.
      className="glass-panel p-4 row-span-9 grid grid-rows-subgrid gap-y-1 scroll-mt-24 max-md:min-w-0 max-md:grid-cols-[minmax(0,1fr)]"
      aria-label={`Character sheet: ${name}`}
      data-testid="character-sheet"
    >
      <header className="flex items-start justify-between gap-3 max-md:flex-wrap max-md:gap-y-1">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-foreground truncate" {...nameLine}>{name}</h3>
          <button type="button" onClick={() => onOpenRecruiter(sheet)} className={`${LINK} text-xs text-muted-foreground underline-offset-2 hover:underline`}>
            Open recruiter detail
          </button>
        </div>
        <span
          className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset max-md:max-w-full max-md:whitespace-normal ${LUCK_TONE}`}
          title={`How much of this sheet could be chance: ${sheet.luck.scored} of ${sheet.luck.measurable} stats have enough cases to score`}
        >
          {LUCK_LABEL[sheet.luck.level]}
        </span>
      </header>
      <div className="text-xs text-muted-foreground">
        {top ? (
          <button type="button" onClick={() => onClass(sheet)} className={LINK}>
            Class: {top.name} · {top.hires} {top.hires === 1 ? 'hire' : 'hires'}{sheet.classes.length > 1 ? ` (+${sheet.classes.length - 1} more ${sheet.classes.length === 2 ? 'class' : 'classes'})` : ''}
          </button>
        ) : (
          <span>Class: no hires in range</span>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 border-b border-border pb-2 text-xs text-muted-foreground">
        <button type="button" onClick={() => onReqs(sheet, false)} className={`${LINK} tabular-nums`}>
          Encumbrance: {sheet.openReqIds.length} open {sheet.openReqIds.length === 1 ? 'req' : 'reqs'}
        </button>
        {sheet.difficulty.median !== null ? (
          <button type="button" onClick={() => onReqs(sheet, true)} className={`${LINK} tabular-nums`}>
            Req difficulty: {difficultyText(sheet.difficulty.median)}{teamDifficulty !== null ? ` (team ${difficultyText(teamDifficulty)})` : ''}
          </button>
        ) : (
          <span className="min-h-[44px] md:min-h-[28px] inline-flex items-center">Req difficulty: {NA}</span>
        )}
      </div>
      {STAT_ORDER.map(key => {
        const st = sheet.stats[key];
        const info = STAT_INFO[key];
        const thin = st.confidence === 'LOW';
        const note = [st.score !== null && st.rankedAmong < inView ? `ranked among ${st.rankedAmong}` : null, thin ? 'thin sample' : null].filter(Boolean).join(' · ');
        const lines = statLines(key, st);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onStat(sheet, key)}
            className={ROW}
            aria-label={`${key} ${info.name}: ${st.score !== null ? `score ${st.score} of 20` : st.unscored ?? 'unscored'}. ${lines.map(l => l.text).join('. ')}. See the rows`}
          >
            <span className="w-9 shrink-0 pt-0.5 text-xs font-semibold tracking-wider text-muted-foreground">{key}</span>
            <span className={`w-7 shrink-0 text-right text-lg font-semibold leading-tight tabular-nums ${st.score === null ? 'text-muted-foreground' : 'text-foreground'}`}>{st.score ?? NA}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-sm text-foreground">{info.name}</span>
                {note && <span className="text-[11px] text-muted-foreground text-right">{note}</span>}
              </span>
              <span className="mt-1 block h-1.5 w-full rounded-full bg-muted" aria-hidden="true">
                {st.score !== null && <span className={`block h-full rounded-full ${thin ? 'bg-primary/50' : 'bg-primary'}`} style={{ width: `${(st.score / 20) * 100}%` }} />}
              </span>
              {lines.map((l, i) => <span key={i} className={`mt-1 block text-xs text-muted-foreground ${l.dim ? 'opacity-60' : ''}`}>{l.text}</span>)}
              {st.score === null && (st.actual !== null || key === 'DEX') && st.unscored && <span className="block text-xs text-muted-foreground">{st.unscored}</span>}
            </span>
          </button>
        );
      })}
    </article>
  );
}
