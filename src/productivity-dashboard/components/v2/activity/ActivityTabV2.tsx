'use client';

/**
 * Recruiter productivity — Diagnose > Activity (nav label "Productivity").
 *
 * A team overview for the master date range, laid out after the FB team
 * overview: six tiles in funnel order (this week against the weekly goal
 * when the range includes today), two quality rates, a competitive table of
 * recruiters and sourcers with a Raw / Weighted switch, and the follow-ups
 * owed today. Team goals come from
 * useTeamGoalFigures, the only goals API this page calls.
 *
 * The counting happens in the metrics worker (the report posted as
 * `ccWorkerData.recruiterProductivity`); this page merges the small Juicebox
 * outreach rows, does goal arithmetic and sorts about fifty rows. Until the
 * report is in, it shows skeletons: it never counts on the main thread.
 *
 * There is no recruiter, HM or BU picker here: the master filters are the
 * one place to narrow. When the Recruiters filter names exactly one person,
 * the page is that person's view and links to their recruiter detail.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { addWeeks, endOfWeek, format, startOfWeek } from 'date-fns';
import { EmptyStateV2 } from '../EmptyStateV2';
import { Notice } from '../../common/controls';
import { ChartSkeletonV2, TableSkeletonV2 } from '../ChartSkeletonV2';
import { RiseIn } from '../RiseIn';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { useSoWhatRegister } from '../../../hooks/useSoWhat';
import { useTeamGoalFigures } from '../../../hooks/useTeamGoalFigures';
import { useOutreachSource } from '../../../hooks/useOutreach';
import { useMask } from '../../../contexts/DataMaskingContext';
import { basisForSource, basisLabelFor } from '../../../services/hiringOutcomesService';
import { outreachFilterScope } from '../../../services/outreachService';
import { dataWindowStart } from '../../../services/dataWindowService';
import type { UseTeamGoalFiguresInput } from '../../../types/teamGoalTypes';
import { ProductivityGoalLine, ProductivityHeader } from './ProductivityHeader';
import { ProductivityTiles } from './ProductivityTiles';
import { ProductivityTable } from './ProductivityTable';
import { ProductivityQuality } from './ProductivityQuality';
import { FollowUpsSection } from './FollowUpsSection';
import { useProductivityEvidenceContext, useProductivityOutreach } from './activityEvidence';
import { mergeProductivityRows, outreachSourcerIds, productivityWeekRows, recentOutreachSourcerIds, sortProductivityRows, type ProductivityColumn, type ProductivityTableRow } from './productivityRows';
import { buildProductivityFactPack } from './productivityFactPack';
import { rangeLabel } from './productivityEvidence';
import { useWeightedPreference } from './useWeightedPreference';
import { useProductivityDateRange } from './useProductivityDateRange';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { QUALITY_WEEKS, productivityReportOf } from '../../../types/recruiterProductivityTypes';
import { RouteFoldPicker } from '../FoldedViews';
import { recruiterPath } from '../../../routes/entityPaths';

const HOUR_MS = 3_600_000;

export function ActivityTabV2() {
  const { state, rawDataStore, updateFilters, selectRecruiter, setProductivitySourcerIds } = useDashboard();
  const location = useLocation();
  const navigate = useNavigate();
  const { requisitions, candidates, users, importSource } = state.dataStore;
  const filters = state.filters;
  // This week by default, and the page's own pick after that; the app gets its range back on leaving.
  useProductivityDateRange(filters.dateRange, updateFilters);
  const { computing } = useMetricsReadiness(state);
  const { mask } = useMask();
  const report = productivityReportOf(state);
  const [mode, setMode] = useWeightedPreference();
  const phone = useIsMobile();
  const [sort, setSort] = useState<{ column: ProductivityColumn; direction: 'asc' | 'desc' }>({ column: 'hires', direction: 'desc' });

  // ── Old links ────────────────────────────────────────────
  // `?lens=recruiter&id=` sets the master Recruiters filter; `?lens=req&id=`
  // goes to Open Req Status's search for that role. Both drop the params.
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const urlLens = params.get('lens');
  const urlId = params.get('id');
  useEffect(() => {
    if (urlLens !== 'recruiter' && urlLens !== 'req') return;
    if (urlLens === 'req') {
      const req = urlId ? requisitions.find(r => r.req_id === urlId) : undefined;
      const search = req?.req_number ?? urlId;
      navigate(`/open-req-status${search ? `?reqSearch=${encodeURIComponent(search)}` : ''}`, { replace: true });
      return;
    }
    if (urlId) updateFilters({ recruiterIds: [urlId] });
    const next = new URLSearchParams(location.search);
    next.delete('lens');
    next.delete('id');
    const qs = next.toString();
    navigate(`${location.pathname}${qs ? `?${qs}` : ''}`, { replace: true });
    // Only the URL drives this; it runs once per old link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlLens, urlId]);

  // ── Outreach and goals ───────────────────────────────────
  // Everything on screen describes one run: outreach, the goal hide rules and
  // the notices read the report's own range, selection and narrowing
  // filters, not the live ones, which a report still being worked out after
  // a filter change does not reflect yet.
  // The quality section reads the last QUALITY_WEEKS weeks whatever the
  // range: its rates need weeks old enough to judge, which "This week" never has.
  const reportAsOf = report?.asOf ?? null;
  const qualityWindow = useMemo(() => {
    if (reportAsOf === null) return null;
    const asOf = new Date(reportAsOf);
    return { startDate: addWeeks(startOfWeek(asOf), -(QUALITY_WEEKS - 1)), endDate: endOfWeek(asOf) };
  }, [reportAsOf]);
  const quality = useProductivityOutreach(report, qualityWindow);
  const { summary, facts: outreach } = useProductivityOutreach(report);
  // The people Juicebox matched with outreach go back to the metrics run,
  // which gives each a sourcer row of their own (their screens, adds and
  // source-credited outcomes, under any Recruiters filter). They are read on
  // the LIVE filters (the master range, the live Recruiters selection): the
  // run a filter change starts gets the new selection's people at once, not
  // the previous report's, so no second run follows. The report-scoped
  // outreach above is for display only.
  const { facts: liveOutreach } = useProductivityOutreach(null);
  const sourcerIds = useMemo(() => outreachSourcerIds(liveOutreach), [liveOutreach]);
  // The week-to-week rows get their own people, from the recent weeks'
  // outreach, never the range's: last week's credit must not move with the
  // range. Weeks turn over on the hour at most, so the clock is read hourly.
  const outreachSnapshot = useOutreachSource();
  const allUsers = rawDataStore?.users ?? users;
  const hour = Math.floor(Date.now() / HOUR_MS);
  const recentSourcerIds = useMemo(
    () => recentOutreachSourcerIds(outreachSnapshot, allUsers, new Date()),
    // The hour stands for the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [outreachSnapshot, allUsers, hour]
  );
  const sourcerKey = `${sourcerIds.join(',')}|${recentSourcerIds.join(',')}`;
  useEffect(() => {
    setProductivitySourcerIds(sourcerIds, recentSourcerIds);
    // Keyed by value: a rebuilt outreach summary with the same people changes nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourcerKey, setProductivitySourcerIds]);
  const cadence = report?.cadence ?? null;
  // A report stored before it recorded its narrowing filters reads the live ones.
  const atsNarrowedBy = useMemo(
    () => report?.atsNarrowedBy ?? outreachFilterScope(filters, { kind: 'range', dateRange: filters.dateRange }).notNarrowedBy,
    [report, filters]
  );
  const goalsInput = useMemo<UseTeamGoalFiguresInput>(() => ({
    range: report ? { start: new Date(report.range.start), end: new Date(report.range.end) } : null,
    countedThrough: report ? new Date(report.range.countedThrough) : null,
    mode,
    // Goals are stored by user id: every record of the selected people.
    selectedPeople: report?.selection?.length ? (report.selectionUserIds ?? report.selection) : null,
    atsNarrowedBy,
    outreachWeeks: outreach.countedWeeks,
    thisWeekStart: cadence ? new Date(cadence.thisWeek.start) : null,
    nextWeekStart: cadence ? new Date(cadence.nextWeek.start) : null,
    outreachLoading: summary.status.kind === 'loading',
    outreachUnknownReason: outreach.unknownReason,
  }), [report, mode, atsNarrowedBy, outreach.countedWeeks, outreach.unknownReason, summary.status.kind, cadence]);
  const goals = useTeamGoalFigures(goalsInput);

  // ── Rows ─────────────────────────────────────────────────
  const ctx = useProductivityEvidenceContext(report);
  const merged = useMemo(
    () => (report ? mergeProductivityRows({ report, outreach, users }) : null),
    [report, outreach, users]
  );
  const nameOf = useCallback((row: ProductivityTableRow) => (row.nameIsPerson ? mask(row.name, 'name') : row.name), [mask]);
  // Who the goals editor lists: the people on the page with a PlatoVue user,
  // Week to week's recent-only rows included, once each.
  const goalPeople = useMemo(() => {
    const seen = new Set<string>();
    return [...(merged?.people ?? []), ...(merged?.recentOnly ?? [])]
      .filter(r => r.userId && r.cells)
      .filter(r => {
        if (seen.has(r.userId as string)) return false;
        seen.add(r.userId as string);
        return true;
      })
      .map(r => ({ userId: r.userId as string, name: nameOf(r), role: r.kind === 'sourcer' ? 'Sourcer' : 'Recruiter' }));
  }, [merged, nameOf]);
  const goalNameOf = useCallback((userId: string) => {
    const u = users.find(x => x.user_id === userId);
    return u?.name ? mask(u.name, 'name') : userId;
  }, [users, mask]);
  const sortedPeople = useMemo(
    () => (report && merged ? sortProductivityRows(report, merged.people, sort.column, sort.direction, mode, nameOf) : []),
    [report, merged, sort, mode, nameOf]
  );
  const weekRows = useMemo(() => (report ? productivityWeekRows(report, outreach) : []), [report, outreach]);

  // ── "So what?" pack ──────────────────────────────────────
  const factPack = useMemo(() => {
    if (!report || !merged) return null;
    return buildProductivityFactPack({
      report,
      outreach,
      mode,
      rows: [...sortedPeople, ...merged.residual],
      nameOf,
      filters,
      sampleSizes: { requisitions: requisitions.length, candidates: candidates.length },
    });
  }, [report, merged, outreach, mode, sortedPeople, nameOf, filters, requisitions.length, candidates.length]);
  useSoWhatRegister(factPack);

  // ── Navigation ───────────────────────────────────────────
  // The recruiter's own address (the id in it), so the page can be shared.
  const openRecruiter = useCallback((userId: string) => {
    selectRecruiter(userId);
    navigate(recruiterPath(userId));
  }, [selectRecruiter, navigate]);
  const openSourcers = useCallback(() => navigate('/diagnose/sourcers'), [navigate]);
  const openCalendar = useCallback(() => navigate('/diagnose/interview-calendar'), [navigate]);

  // ── Loading and empty ────────────────────────────────────
  if (!report || !ctx || !merged) {
    if (computing || !state.workerCCDone) {
      return (
        <div className="space-y-4" data-testid="activity-skeleton">
          {/* A phone keeps the page's view picker while the numbers load (pageFolds.ts). */}
          <RouteFoldPicker />
          {/* Six tile-shaped blocks where the tiles land, so the page does not jump when they do. */}
          <div className="productivity-tiles-wrap" aria-hidden="true">
            <div className="productivity-tiles grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-wide="false">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="glass-panel h-48 animate-pulse" data-testid="activity-skeleton-tile" />
              ))}
            </div>
          </div>
          <div className="glass-panel p-4"><TableSkeletonV2 rows={3} /></div>
          <div className="glass-panel p-4"><ChartSkeletonV2 /></div>
        </div>
      );
    }
    return (
      <>
        <RouteFoldPicker />
        <EmptyStateV2
          className="glass-panel px-6"
          title="Productivity"
          description="These numbers come with the next calculation. Refresh the data to see them."
        />
      </>
    );
  }

  const spanLabel = rangeLabel(report.range.start, report.range.end);
  const cappedAtClock = report.range.countedThrough < report.range.end;
  // Held and sourced stop at the clock's day; offers and hires run to the range end, as the Overview counts them.
  const clockNote = cappedAtClock
    ? ` · held and sourced counted through ${format(new Date(report.range.countedThrough), 'MMM d')}; offers and hires through ${format(new Date(report.range.end), 'MMM d')}`
    : '';
  // As on the FB overview: the range, then the week the tiles lead with.
  const weekNote = cadence ? ` (this week, ${format(new Date(cadence.thisWeek.start), 'MMM d')} – ${format(new Date(cadence.thisWeek.end), 'MMM d')})` : '';
  const singleId = report.selection?.length === 1 ? report.selection[0] : null;
  const singleUser = singleId ? users.find(u => u.user_id === singleId) : undefined;
  const singleName = singleId ? (singleUser?.name ? mask(singleUser.name, 'name') : singleId) : null;
  // One person selected is named; several are "Selected recruiters". The
  // whole team is the default, so it needs no name.
  const who = report.selection ? (singleName ?? 'Selected recruiters') : null;
  const dayOf = (ms: number) => format(new Date(ms), 'yyyy-MM-dd');
  // When the range is this week, the line names the week once. The filter
  // chip ('This week') ends on the range's last day, so this line ends there
  // too, and says apart which day the week ends on: 'Oct 5 – Oct 10' over
  // 'Oct 5 – Oct 11' read as two ranges for one week. The report's range end
  // is the nearest thing to "today" the report carries. The counted-through
  // day, when earlier, is clockNote's sentence (with what it applies to).
  const rangeIsThisWeek = !!cadence && report.range.start === cadence.thisWeek.start && report.range.end <= cadence.thisWeek.end;
  const thisWeekLabel = rangeIsThisWeek && cadence
    ? (dayOf(report.range.end) === dayOf(cadence.thisWeek.end)
      ? `This week, ${format(new Date(cadence.thisWeek.start), 'MMM d')} – ${format(new Date(cadence.thisWeek.end), 'MMM d')}`
      : `This week so far, ${format(new Date(cadence.thisWeek.start), 'MMM d')} – ${format(new Date(report.range.end), 'MMM d')} (week ends ${format(new Date(cadence.thisWeek.end), 'EEE MMM d')})`)
    : null;
  const periodBody = who
    ? (thisWeekLabel ? `${who} · ${thisWeekLabel}${clockNote}` : `${who} for ${spanLabel}${weekNote}${clockNote}`)
    : `${thisWeekLabel ?? `${spanLabel}${weekNote}`}${clockNote}`;
  // While a new range is being worked out the line still describes the last
  // run: say so, rather than show the old dates under the new chip.
  const windowStart = dataWindowStart(state.dataStore.config?.dataWindowDays);
  const expectedStart = Math.max(new Date(filters.dateRange.startDate).getTime(), windowStart ? windowStart.getTime() : -Infinity);
  const rangeStale = dayOf(report.range.start) !== dayOf(expectedStart) || dayOf(report.range.end) !== dayOf(new Date(filters.dateRange.endDate).getTime());
  const updating = computing || rangeStale ? ' · updating…' : '';
  const periodLine = `${periodBody}${updating}`;

  const notices: Array<{ key: string; text: string; tone?: 'neutral' | 'info' | 'warning' }> = [];
  if (goals.status === 'error' && goals.message) notices.push({ key: 'goals-error', text: goals.message, tone: 'warning' });
  if (goals.hiddenAll) notices.push({ key: 'goals-hidden', text: goals.hiddenAll });
  else {
    const atsHidden = Object.entries(goals.figures).find(([m, f]) => m !== 'outreach' && f?.hiddenReason);
    if (atsHidden?.[1]?.hiddenReason) notices.push({ key: 'ats-goals-hidden', text: atsHidden[1].hiddenReason });
  }
  if (report.unknownNote) notices.push({ key: 'held-unknown', text: report.unknownNote, tone: 'info' });
  if (outreach.known && atsNarrowedBy.length > 0) {
    notices.push({ key: 'outreach-scope', text: `Outreach is not narrowed by ${atsNarrowedBy.join(', ')}: Juicebox outreach has no role.` });
  }

  const subject = report.selection ? 'the selected recruiters' : 'the team';
  // On a phone the goals in force, and why some are hidden, sit under the
  // tiles they explain. A load failure and the notes that change how a tile
  // reads (held counts unknown, outreach not narrowed) stay above them.
  const GOAL_NOTES = new Set(['goals-hidden', 'ats-goals-hidden']);
  const headerNotices = phone ? notices.filter(n => !GOAL_NOTES.has(n.key)) : notices;
  const goalNotices = phone ? notices.filter(n => GOAL_NOTES.has(n.key)) : [];

  return (
    <RiseIn className="space-y-4 md:space-y-5" data-section="activity">
      <ProductivityHeader
        goalPeople={goalPeople}
        goalNameOf={goalNameOf}
        periodLine={periodLine}
        goals={goals}
        mode={mode}
        onModeChange={setMode}
        notices={headerNotices}
        singleRecruiter={singleId && singleName ? { name: singleName, onOpen: () => openRecruiter(singleId) } : null}
      />

      <ProductivityTiles
        report={report}
        outreach={outreach}
        summary={summary}
        mode={mode}
        goals={goals}
        ctx={ctx}
        spanLabel={spanLabel}
        subject={subject}
        hiresCaption={importSource === 'api' ? basisLabelFor(basisForSource(importSource)) : null}
        onOpenCalendar={openCalendar}
      />

      {phone && (goals.status === 'loading' || goals.revisionLine || goalNotices.length > 0) && (
        <div className="space-y-2" data-testid="productivity-goal-notes">
          <ProductivityGoalLine goals={goals} />
          {goalNotices.map(n => <Notice key={n.key} tone={n.tone ?? 'neutral'} compact>{n.text}</Notice>)}
        </div>
      )}

      <ProductivityQuality report={report} outreach={quality.facts} summary={quality.summary} ctx={ctx} spanLabel={spanLabel} subject={subject} />

      <ProductivityTable
        report={report}
        merged={merged}
        sortedPeople={sortedPeople}
        sortColumn={sort.column}
        sortDirection={sort.direction}
        onSort={(column, direction) => setSort({ column, direction })}
        weekRows={weekRows}
        mode={mode}
        goals={goals}
        ctx={ctx}
        summary={summary}
        outreach={outreach}
        spanLabel={spanLabel}
        nameOf={nameOf}
        onOpenRecruiter={openRecruiter}
        onOpenSourcers={openSourcers}
      />

      <FollowUpsSection followUps={report.followUps} requisitions={requisitions} indexes={ctx} users={users} />
    </RiseIn>
  );
}

export default ActivityTabV2;
