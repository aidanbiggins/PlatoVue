/**
 * Interview calendar — every interview on the Greenhouse calendar, a week at
 * a time: recruiter screens, HM screens, onsites and finals, who is being
 * interviewed, for which role, by whom, and how practised the panel is.
 *
 * Three views over one list (interviewCalendarService): the week as a board
 * of stages by days, one day as a timeline, and the week as a sortable
 * table. The master filters scope the roles; the week, the view, the stages
 * and the interviewer belong to this page and live in the URL. The search
 * stays in the page: it matches candidate names, and names never go in a URL.
 */
import { relatedPages } from '../pageMeta';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { addDays, addWeeks, format, isSameDay, isSameYear, startOfWeek } from 'date-fns';
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, List, Search } from 'lucide-react';
import { SubViewHeader } from '../SubViewHeader';
import { LabelTitle } from '../HeadingsV2';
import type { HelpContent } from '../../common/HelpDrawer';
import { RiseIn } from '../RiseIn';
import { EmptyStateV2 } from '../EmptyStateV2';
import { Badge, Button, Chip, IconButton, Input, Segmented, Select, Disclosure } from '../../common/controls';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { CandidateNamesScope, useCandidateNamesScope } from '../common/CandidateLabel';
import { useEvidence } from '../evidence/EvidenceProvider';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useInterviewCalendar } from '../../../hooks/useInterviewCalendar';
import { useMask } from '../../../contexts/DataMaskingContext';
import { reqMatchesFilters } from '../../../services/filterUtils';
import { dataWindowCutoff } from '../../../services/dataWindowService';
import { interviewerPath, recruiterPath, roleIdFromPath } from '../../../routes/entityPaths';
import {
  CALENDAR_STAGES,
  CALENDAR_STAGE_LABEL,
  groupVisits,
  interviewsInRange,
  visitEvidenceRow,
  visitFlags,
  HOSTED_SITTING_LABEL,
  visitsByStage,
  weekDays,
  withLiveStatus,
  lacksInterviewRecords,
  NO_INTERVIEW_RECORDS,
  type CalendarInterview,
  type CalendarVisit,
  type InterviewCalendarData,
} from '../../../services/interviewCalendarService';
import { parseCalendarView, writeCalendarView, type CalendarView, type CalendarViewState } from './calendarView';
import { interviewSearchText, matchesCalendarFilters } from './calendarSearch';
import { calendarAtsName, calendarSourcePhrase, RESCHEDULES_PATH, stageColor, timeZoneName, weekLabel, zoneAbbrev, zonedHour } from './calendarFormat';
import { CalendarClockContext, interviewDay, readClockMode, saveClockMode, VIEWER_CLOCK, type CalendarClock, type ClockMode } from './calendarClock';
import { reqTimeZone } from '../../../services/officeTimeZone';
import { calendarDays } from '../../../../shared/calendarDays';
import { WeekBoard, WeekLegend, legendHasEntries, legendMarks } from './WeekBoard';
import { DayTimeline } from './DayTimeline';
import { InterviewList } from './InterviewList';
import { InterviewDetailDrawer, type VisitLinks } from './InterviewDetailDrawer';
import { CalendarPersonLinksProvider, type CalendarPersonLinks } from './calendarPersonLinks';
import { shortcutsFor } from '../keyboardShortcuts';
import { InAppLink } from '../common/InAppLink';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { useAuth } from '../../../../contexts/AuthContext';
import { INTERVIEW_CALENDAR_PANEL_HELP } from '../../../help/pageHelp/views';

const VIEW_OPTIONS = [
  { value: 'week' as const, label: 'Week', icon: CalendarRange },
  { value: 'day' as const, label: 'Day', icon: CalendarDays },
  { value: 'list' as const, label: 'List', icon: List },
];

const CLOCK_OPTIONS = [
  { value: 'viewer' as const, label: 'Your time' },
  { value: 'office' as const, label: 'Office time' },
];

/** The view's name in the phone's state line. */
const MODE_LABEL: Record<CalendarView, string> = { week: 'Week', day: 'Day', list: 'List' };

/** The reader's own zone, short ("ET"). */
function ownZoneAbbrev(now: Date): string {
  try { return zoneAbbrev(Intl.DateTimeFormat().resolvedOptions().timeZone, now); } catch { return 'your time zone'; }
}

/** Where the page's times are, in the header and the help: the reader's zone, or each interview's office. */
const clockPhrase = (mode: ClockMode, now: Date) => (mode === 'office' ? "at each interview's office time" : `in ${timeZoneName(now)}`);

export function InterviewCalendarV2({ atsSynced = null }: { atsSynced?: boolean | null } = {}) {
  // The source the page names: Greenhouse for a synced org, else "your ATS" (guidance-13).
  const atsName = calendarAtsName(atsSynced);
  const { state, rawDataStore, hiringDataStore, bookedKits } = useDashboard();
  // Before the source filter (applied below), review queues already out.
  const store = hiringDataStore ?? rawDataStore;
  const noInterviewRecords = useMemo(() => lacksInterviewRecords(rawDataStore?.events), [rawDataStore?.events]);
  const [params, setParams] = useSearchParams();
  const isMobile = useIsMobile();
  // The clock the page reads for "now", "today" and live interviews; it
  // moves once a minute. The calendar itself is built once per data load.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const view = parseCalendarView(params, now);
  const update = (patch: Partial<CalendarViewState>) => setParams(writeCalendarView(params, patch, now), { replace: true });

  // Experience counts read every interview, so the calendar is built from
  // the whole loaded store; the master filters are applied to what it shows.
  // The data window's cutoff marks where that history turns partial.
  const windowDays = state.dataStore.config.dataWindowDays;
  const historyCutoff = useMemo(() => dataWindowCutoff(windowDays), [windowDays]);
  // The org's switch for scorecard-only interviews; one object per value, so
  // the worker does not rebuild on every render.
  const countScorecardOnly = state.dataStore.config.countScorecardOnlyInterviews ?? true;
  const timezone = state.dataStore.config.timezone;
  const interviewSteps = state.dataStore.config.interviewSteps;
  const calendarConfig = useMemo(() => ({ countScorecardOnlyInterviews: countScorecardOnly, timezone, interviewSteps }), [countScorecardOnly, timezone, interviewSteps]);

  // Whose clock the page reads: the reader's, or each interview's office's
  // (its role's office zone, else the company's). The reader's last choice in
  // this browser; the switch shows only when some office keeps another clock.
  const officeTimeZones = state.dataStore.config.officeTimeZones;
  const zoneByReq = useMemo(() => {
    const zones = new Map<string, string>();
    for (const req of store.requisitions) {
      const zone = reqTimeZone(req, officeTimeZones) ?? timezone;
      if (zone) zones.set(req.req_id, zone);
    }
    return zones;
  }, [store.requisitions, officeTimeZones, timezone]);
  const officeClockDiffers = useMemo(() => {
    let own: string | undefined;
    try { own = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { own = undefined; }
    for (const zone of zoneByReq.values()) if (zone !== own) return true;
    return false;
  }, [zoneByReq]);
  const [clockChoice, setClockChoice] = useState<ClockMode>(readClockMode);
  const clockMode: ClockMode = officeClockDiffers ? clockChoice : 'viewer';
  const chooseClock = (mode: ClockMode) => { setClockChoice(mode); saveClockMode(mode); };
  const calendarClock = useMemo<CalendarClock>(
    () => (clockMode === 'office' ? { mode: 'office', zoneOf: reqId => zoneByReq.get(reqId) } : VIEWER_CLOCK),
    [clockMode, zoneByReq]
  );
  const { data, error, building, retry } = useInterviewCalendar({
    requisitions: store.requisitions,
    candidates: store.candidates,
    events: store.events,
    users: store.users,
    config: calendarConfig,
    historyCutoff,
    // The kits ever booked, review queues included: every other surface's set.
    bookedKits,
  }, state.datasetEpoch);

  // `scoped`: the master filters (recruiter, HM, BU and the rest, or Source)
  // narrow what the calendar shows, so an empty day or week is "nothing
  // matches", never "nothing was on the calendar".
  const { inScope, scoped } = useMemo(() => {
    const everyDate = { ...state.filters, dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) } };
    const known = new Set(store.requisitions.map(r => r.req_id));
    const allowed = new Set(store.requisitions.filter(r => reqMatchesFilters(r, everyDate)).map(r => r.req_id));
    const everyReq = allowed.size === known.size;
    // The master Source filter narrows the candidates at the data boundary.
    const visible = state.dataStore.candidates !== store.candidates ? new Set(state.dataStore.candidates.map(c => c.candidate_id)) : null;
    return {
      inScope: (iv: CalendarInterview) => (allowed.has(iv.reqId) || (everyReq && !known.has(iv.reqId))) && (!visible || visible.has(iv.candidateId)),
      scoped: !everyReq || visible !== null,
    };
  }, [state.filters, state.dataStore.candidates, store.requisitions, store.candidates]);

  // The week on screen and the ones either side of it, on the page's clock: a booked
  // interview whose end passes the stale mark while the page is open lapses.
  // The lists keep their identity until that actually happens, so a table's
  // page and sort survive the minute tick.
  // On office time a week holds the interviews whose office day falls in it,
  // so the slice reaches a day past each edge, then keeps those days.
  const weekTime = view.week.getTime();
  const baseWeek = useMemo(() => {
    if (!data) return [];
    const start = new Date(weekTime);
    return weekSlice(data.interviews, start, addWeeks(start, 1), calendarClock).filter(inScope);
  }, [data, weekTime, inScope, calendarClock]);
  const basePrior = useMemo(() => {
    if (!data) return [];
    const start = new Date(weekTime);
    return weekSlice(data.interviews, addWeeks(start, -1), start, calendarClock).filter(inScope);
  }, [data, weekTime, inScope, calendarClock]);
  const baseNext = useMemo(() => {
    if (!data) return [];
    const start = addWeeks(new Date(weekTime), 1);
    return weekSlice(data.interviews, start, addWeeks(start, 1), calendarClock).filter(inScope);
  }, [data, weekTime, inScope, calendarClock]);
  const lapsedKey = data
    ? [...baseWeek, ...basePrior, ...baseNext].filter(iv => withLiveStatus(iv, now, data.config) !== iv).map(iv => iv.eventId).join(',')
    : '';
  const weekInterviews = useMemo(
    () => (data && lapsedKey ? baseWeek.map(iv => withLiveStatus(iv, now, data.config)) : baseWeek),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` matters only through lapsedKey
    [baseWeek, lapsedKey, data]
  );
  const priorInterviews = useMemo(
    () => (data && lapsedKey ? basePrior.map(iv => withLiveStatus(iv, now, data.config)) : basePrior),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` matters only through lapsedKey
    [basePrior, lapsedKey, data]
  );
  const nextInterviews = useMemo(
    () => (data && lapsedKey ? baseNext.map(iv => withLiveStatus(iv, now, data.config)) : baseNext),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` matters only through lapsedKey
    [baseNext, lapsedKey, data]
  );
  const candidateIds = useMemo(() => [...new Set(weekInterviews.map(iv => iv.candidateId))], [weekInterviews]);
  // People with a recruiter page: Scheduled by links there only when it is one.
  const recruiterPageIds = useMemo(() => new Set((state.overview?.recruiterSummaries ?? []).map(r => r.recruiterId)), [state.overview?.recruiterSummaries]);
  const help = calendarHelp(data, view.week, now, atsName, clockMode);

  // The page builds in like the other reports: the header, then each
  // section in turn; the skeleton's sections give way to the real ones,
  // which rise as they arrive.
  return (
    <RiseIn className="space-y-4">
      {/* The notice is the one scope every time on the page reads in: the
          clock. What the calendar holds and where it comes from is in the
          help. On a phone the clock sits in the week toolbar's state line. */}
      <SubViewHeader
        title="Interview calendar"
        navId="diagnose:interview-calendar"
        related={relatedPages('diagnose:interview-calendar')}
        notice={<p className="text-xs text-muted-foreground">Times {clockPhrase(clockMode, now)}</p>}
        phoneNotice={null}
        helpContent={help}
      />
      {noInterviewRecords ? (
        <div className="glass-panel px-6">
          <EmptyStateV2 icon={CalendarDays} title={NO_INTERVIEW_RECORDS.title} description={NO_INTERVIEW_RECORDS.description} />
        </div>
      ) : !data && building ? (
        <CalendarSkeleton phone={isMobile && (view.view ?? 'day') === 'day'} />
      ) : !data ? (
        <div className="glass-panel p-6 text-sm text-muted-foreground">
          {error ? (
            <div role="alert" className="space-y-3">
              <p>{error}</p>
              <Button variant="secondary" onClick={retry}>Try again</Button>
            </div>
          ) : 'No interview records in the loaded data.'}
        </div>
      ) : (
        <CalendarClockContext.Provider value={calendarClock}>
        <CandidateNamesScope candidateIds={candidateIds}>
          <CalendarBody
            data={data}
            view={view}
            update={update}
            now={now}
            isMobile={isMobile}
            weekInterviews={weekInterviews}
            priorInterviews={priorInterviews}
            nextInterviews={nextInterviews}
            scoped={scoped}
            recruiterPageIds={recruiterPageIds}
            atsName={atsName}
            clockToggle={officeClockDiffers ? { mode: clockMode, onChange: chooseClock } : null}
          />
        </CandidateNamesScope>
        </CalendarClockContext.Provider>
      )}
    </RiseIn>
  );
}

export default InterviewCalendarV2;

/**
 * On office time a day reads in office clock order (the day view's hours are
 * the offices' hours), so 8:00 AM PT sits above 10:30 AM ET though it starts
 * later; same clock, the earlier start first. Your time keeps start order.
 */
function byOfficeClock(visits: CalendarVisit[], clock: CalendarClock): CalendarVisit[] {
  if (clock.mode === 'viewer') return visits;
  // A visit of recorded sittings keeps the spot its placeholder hour gives it on Your time.
  const hourOf = (v: CalendarVisit) => zonedHour(v.startedAt, v.interviews.every(iv => iv.status === 'recorded') ? undefined : clock.zoneOf(v.first.reqId));
  return [...visits].sort((a, b) => a.day.getTime() - b.day.getTime() || hourOf(a) - hourOf(b) || a.startedAt.getTime() - b.startedAt.getTime() || a.key.localeCompare(b.key));
}

/**
 * The interviews in [start, end): by start on the reader's clock; on office
 * time, by the office day each one falls on (a recorded sitting keeps its day).
 */
function weekSlice(interviews: CalendarInterview[], start: Date, end: Date, clock: CalendarClock): CalendarInterview[] {
  if (clock.mode === 'viewer') return interviewsInRange(interviews, start, end);
  return interviewsInRange(interviews, addDays(start, -1), addDays(end, 1)).filter(iv => {
    const day = interviewDay(clock, iv);
    return day >= start && day < end;
  });
}

/**
 * Where a block's interviews show a count of the panel's past interviews,
 * the loaded history may not reach back a whole year: then the count is a
 * floor. Null when the history covers the week on screen.
 */
export function historyNoteFor(data: InterviewCalendarData, week: Date): string | null {
  const windowStart = addDays(week, -data.config.kitWindowDays);
  return data.countsFrom && data.countsFrom > windowStart
    ? `Counts begin ${format(data.countsFrom, 'MMM d, yyyy')}, where ${data.countsFromWindow ? 'the loaded data window starts' : 'the loaded interview history begins'}. Where an interview's year reaches back past that, a count is a floor: under ${data.config.kitActiveMinInterviews} it shows as incomplete, not new.`
    : null;
}

/**
 * How the calendar is built, in the header's help drawer: the one place
 * every report page keeps its method. It was a disclosure under the board.
 */
function calendarHelp(data: InterviewCalendarData | null, week: Date, now: Date, atsName = 'Greenhouse', clockMode: ClockMode = 'viewer'): HelpContent {
  const synced = atsName === 'Greenhouse';
  const thisWeek = startOfWeek(now);
  const historyNote = data ? historyNoteFor(data, week) : null;
  return {
    whatYouSee: `Every recruiter screen, HM screen, onsite and final on ${calendarSourcePhrase(atsName)}, a week at a time, ${clockPhrase(clockMode, now)}: who is interviewed, for which role, by whom, and how practised the panel is. A block is one candidate's interviews at one stage on one day, so a four-slot onsite is one block and the counts are candidates, not slots.`,
    howItWorks: (
      <ul className="list-disc space-y-1.5 pl-5">
        <li>{synced ? <>Interviews come from Greenhouse&apos;s scheduled interviews. The sync keeps</> : <>Interviews come from the scheduled interviews in your import. The page keeps</>} only interviews whose names map to a recruiter screen, HM screen, onsite or final; others are left out, never guessed.</li>
        <li>Experienced means {data ? `${data.config.kitActiveMinInterviews}+` : 'enough'} completed interviews with the same name (any role, recruiter screens included) in the year before that interview. Interviewers → active on a kit uses the same threshold over the past year, on the roles in the master filters and without recruiter screens, so the two can differ. {synced ? 'Greenhouse does not' : 'Your import does not'} record interviewer training.</li>
        <li>A booked interview with a scorecard filed against it shows as held; one whose candidate withdrew, was rejected or was hired before the slot says so, with the date. Owed scorecards on candidates who have since closed are not counted as overdue.</li>
        <li>{synced ? 'A scorecard filed by an interviewer who was never on a Greenhouse booking shows as Recorded by scorecard, not scheduled in Greenhouse.' : `A scorecard filed by an interviewer who was never on a booking in your import shows as Recorded by scorecard, not scheduled in ${atsName}.`} It counts as held, dated by the day the card names (no time is recorded). An admin can turn this off in Settings › Counting rules.</li>
        <li>A step an admin answered Not an interview (no scorecard) in Settings › Interview steps, such as a lunch, a meet and greet or a walk-out, stays on the calendar with whoever covered it, marked &ldquo;{HOSTED_SITTING_LABEL}&rdquo;. It is not counted as an interview, owes no scorecard, holds no vote, adds nothing to experience and never needs a look, not even for a declined invite.</li>
        <li>{INTERVIEW_CALENDAR_PANEL_HELP.interviews}</li>
        <li>Recruiter and hiring manager are the role&apos;s owners in the ATS. The master filters narrow the roles; this page&apos;s week, stages, interviewer and search narrow the interviews.</li>
        <li>Your time shows every interview on your own clock. Office time shows each one at its role&apos;s office clock, the zone named after the time (a role with no office, or offices in different zones, uses the company&apos;s time zone). An admin sets an office&apos;s zone in Settings › Counting rules.</li>
        <li>On the week under way, what is over steps back and a line marks now. A busy day shows six blocks per stage, starting just before what is next. With nothing selected, ← and → move a week. A day&apos;s header opens that day.</li>
      </ul>
    ),
    whatToLookFor: [
      'A block marked "needs a look" says why under it: no experienced interviewer, a declined invite, overdue scorecards, an interview that did not happen, or no interviewer recorded. Open the block for the whole panel.',
      'The initials on a block are the panel; "?" is an interviewer with no name recorded.',
      'Each stage row sets this week beside last week and what is booked for next week.',
    ],
    watchOutFor: [
      `${synced ? 'Greenhouse drops' : 'Your ATS may drop'} cancelled interviews. A booked interview whose end passed ${data ? `${data.config.staleScheduledHours}+ hours` : 'a set time'} ago with no completion shows as did not happen (cancelled or never marked).`,
      ...(data ? [`The calendar keeps the ${Math.round(calendarDays(thisWeek, data.from) / 7)} weeks before this one and everything booked ahead.${data.unplaced > 0 ? ` ${data.unplaced} interview records carry no stage and are not shown.` : ''}`] : []),
      ...(historyNote ? [historyNote] : []),
    ],
    shortcuts: shortcutsFor('Interview calendar'),
  };
}

/**
 * The toolbar and a week of stage rows, in outline, while the calendar
 * builds; on a phone, which opens on one day, the day's strip and timeline.
 */
function CalendarSkeleton({ phone }: { phone: boolean }) {
  if (phone) {
    return (
      <div className="space-y-4" role="status" aria-label="Building the calendar">
        {/* The week row (arrows, week, View) and its state line. */}
        <div className="space-y-1 motion-safe:animate-pulse" aria-hidden="true">
          <div className="flex items-center gap-1">
            <div className="h-11 w-11 shrink-0 rounded-md bg-muted" />
            <div className="mx-auto h-9 w-28 rounded-md bg-muted" />
            <div className="h-11 w-11 shrink-0 rounded-md bg-muted" />
            <div className="h-11 w-20 shrink-0 rounded-lg bg-muted" />
          </div>
          <div className="h-9 pt-1"><div className="h-3 w-40 rounded bg-muted" /></div>
        </div>
        <div className="flex gap-2 overflow-hidden motion-safe:animate-pulse" aria-hidden="true">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-11 w-24 shrink-0 rounded-full bg-muted" />)}
        </div>
        <div className="space-y-2 motion-safe:animate-pulse" aria-hidden="true">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-20 rounded-lg bg-muted/60" />)}
        </div>
        <span className="sr-only">Building the calendar…</span>
      </div>
    );
  }
  return (
    <div className="space-y-4" role="status" aria-label="Building the calendar">
      <div className="glass-panel p-3 md:p-4 space-y-3 motion-safe:animate-pulse" aria-hidden="true">
        <div className="flex items-center justify-between gap-3">
          <div className="h-9 w-56 rounded-md bg-muted" />
          <div className="hidden h-9 w-48 rounded-md bg-muted md:block" />
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="h-9 w-full rounded-md bg-muted md:w-72" />
          <div className="hidden h-9 w-64 rounded-md bg-muted md:block" />
          {[0, 1, 2, 3].map(i => <div key={i} className="hidden h-9 w-24 rounded-full bg-muted md:block" />)}
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card motion-safe:animate-pulse" aria-hidden="true">
        {[5, 3, 2, 1].map((blocks, row) => (
          <div key={row} className="grid grid-cols-[8.5rem_1fr] md:grid-cols-[10rem_repeat(5,1fr)] border-b border-border last:border-b-0">
            <div className="space-y-2 border-r border-border p-3">
              <div className="h-3 w-20 rounded bg-muted" />
              <div className="h-7 w-10 rounded bg-muted" />
            </div>
            {[0, 1, 2, 3, 4].map(day => (
              <div key={day} className={`space-y-1 p-1.5 ${day > 0 ? 'hidden md:block' : ''}`}>
                {Array.from({ length: Math.max(1, blocks - (day % 3)) }, (_, i) => (
                  <div key={i} className="h-11 rounded-md bg-muted/60" />
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      <span className="sr-only">Building the calendar…</span>
    </div>
  );
}

interface BodyProps {
  data: InterviewCalendarData;
  view: CalendarViewState;
  update: (patch: Partial<CalendarViewState>) => void;
  now: Date;
  isMobile: boolean;
  weekInterviews: CalendarInterview[];
  priorInterviews: CalendarInterview[];
  nextInterviews: CalendarInterview[];
  /** The master filters narrow the calendar: an empty day or week then says nothing matches. */
  scoped: boolean;
  /** Users with a recruiter page (Scheduled by links there only then). */
  recruiterPageIds: ReadonlySet<string>;
  /** The calendar's source by name (calendarAtsName). */
  atsName: string;
  /** The Your time / Office time switch; null when every office keeps the reader's clock. */
  clockToggle: { mode: ClockMode; onChange: (mode: ClockMode) => void } | null;
}

function CalendarBody({ data, view, update, now, isMobile, weekInterviews, priorInterviews, nextInterviews, scoped, recruiterPageIds, atsName, clockToggle }: BodyProps) {
  const calendarClock = React.useContext(CalendarClockContext);
  // On office time each interview sits on its office's day.
  const dayOf = useMemo(() => (calendarClock.mode === 'office' ? (iv: CalendarInterview) => interviewDay(calendarClock, iv) : undefined), [calendarClock]);
  const { names } = useCandidateNamesScope();
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const { canManageMembers } = useAuth();
  const [selected, setSelected] = useState<CalendarVisit | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  // A name in the visit drawer closes it, then goes to its page (the route
  // takes the drawer's history step); the filter beside an interviewer
  // narrows this calendar instead. The role page is told where it was opened
  // from, so its Back returns to this calendar as it was.
  const links: VisitLinks = {
    open: (path, navState) => {
      setSelected(null);
      const state = navState ?? (roleIdFromPath(path.split('?')[0]) !== null ? { from: location.pathname + location.search, fromLabel: 'Interview calendar' } : undefined);
      navigate(path, state ? { state } : undefined);
    },
    showInterviewer: id => { setSelected(null); update({ interviewer: id }); },
    hasRecruiterPage: id => recruiterPageIds.has(id),
  };
  // Every name on the calendar opens its person: the hover card's and the drawer's.
  const personLinks: CalendarPersonLinks = {
    openPerson: (kind, id) => links.open(kind === 'interviewer' ? interviewerPath(id) : recruiterPath(id)),
    hasRecruiterPage: links.hasRecruiterPage,
  };
  // The search applies a beat after typing stops. It is page state only.
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  useEffect(() => {
    if (query.trim() === applied.trim()) return;
    const timer = window.setTimeout(() => setApplied(query), 250);
    return () => window.clearTimeout(timer);
  }, [query, applied]);
  const clearFilters = () => { setQuery(''); setApplied(''); update({ stages: [], interviewer: null }); };
  // A phone's one control row is the week and a View button; the view, the
  // clock and the filters sit in its sheet, and a line under the row always
  // says how they are set.
  const [sheetOpen, setSheetOpen] = useState(false);
  const viewButtonRef = useRef<HTMLButtonElement>(null);

  const mode: CalendarView = view.view ?? (isMobile ? 'day' : 'week');
  const stageKey = view.stages.join(',');
  const shown = useMemo(() => {
    const filters = { stages: stageKey ? (stageKey.split(',') as CalendarViewState['stages']) : [], interviewerId: view.interviewer, query: applied };
    const display = (value: string) => mask(value, 'name');
    return weekInterviews.filter(iv => matchesCalendarFilters(iv, filters, () => interviewSearchText(iv, names.get(iv.candidateId) ?? null, display)));
  }, [weekInterviews, stageKey, view.interviewer, applied, names, mask]);
  const visits = useMemo(() => byOfficeClock(groupVisits(shown, dayOf), calendarClock), [shown, dayOf, calendarClock]);
  // The open drawer follows the page: a refresh or a lapse on the clock
  // reaches it too. A visit that has left the page stays as it was.
  const liveSelected = selected ? visits.find(v => v.key === selected.key) ?? selected : null;
  // Last week and next week, with the same stage and interviewer filters.
  // Left out while a search is on (their names are not loaded, so it could
  // not match); last week is also left out on the calendar's first week (the
  // week before it was not kept). Everything booked ahead is kept.
  const priorKept = addWeeks(view.week, -1) >= data.from;
  const prior = useMemo(() => {
    if (applied.trim() || !priorKept) return null;
    const filters = { stages: stageKey ? (stageKey.split(',') as CalendarViewState['stages']) : [], interviewerId: view.interviewer, query: '' };
    return visitsByStage(byOfficeClock(groupVisits(priorInterviews.filter(iv => matchesCalendarFilters(iv, filters, () => '')), dayOf), calendarClock));
  }, [applied, priorKept, priorInterviews, stageKey, view.interviewer, dayOf, calendarClock]);
  const next = useMemo(() => {
    if (applied.trim()) return null;
    const filters = { stages: stageKey ? (stageKey.split(',') as CalendarViewState['stages']) : [], interviewerId: view.interviewer, query: '' };
    return visitsByStage(byOfficeClock(groupVisits(nextInterviews.filter(iv => matchesCalendarFilters(iv, filters, () => '')), dayOf), calendarClock));
  }, [applied, nextInterviews, stageKey, view.interviewer, dayOf, calendarClock]);

  const allDays = weekDays(view.week);
  // Weekends show only when something is on them.
  const days = allDays.filter((d, i) => i < 5 || weekInterviews.some(iv => isSameDay(interviewDay(calendarClock, iv), d)));
  const today = allDays.find(d => isSameDay(d, now)) ?? null;
  const day = view.day ?? today ?? view.week;
  const stages = view.stages.length ? CALENDAR_STAGES.filter(s => view.stages.includes(s)) : CALENDAR_STAGES;

  // A week before the calendar's window is not kept: nothing on it counts as zero.
  const weekKept = view.week >= data.from;
  const interviewerOptions = useMemo(() => {
    // `n` counts interviews; a hosted sitting (a lunch, a walk-out) is no
    // interview, so it counts apart in `hosted` and keeps its host pickable.
    const counts = new Map<string, { name: string; n: number; hosted: number }>();
    for (const iv of weekInterviews) for (const p of iv.interviewers) {
      const entry = counts.get(p.id) ?? { name: p.name ? mask(p.name, 'name') : 'Unknown interviewer', n: 0, hosted: 0 };
      if (iv.hosted) entry.hosted++;
      else entry.n++;
      counts.set(p.id, entry);
    }
    // The chosen interviewer stays in the list on a week they are not in, so
    // the picker never reads "Every interviewer" while their filter is on.
    if (view.interviewer && !counts.has(view.interviewer)) {
      // Someone the loaded calendar knows with no recorded name stays
      // "Unknown interviewer"; an id it has never seen (a link from another
      // org's data, or a person outside the window) says that instead.
      let found: { name: string | null } | null = null;
      for (const iv of data.interviews) {
        const p = iv.interviewers.find(x => x.id === view.interviewer);
        if (p) { found = { name: p.name }; break; }
      }
      counts.set(view.interviewer, { name: found ? (found.name ? mask(found.name, 'name') : 'Unknown interviewer') : 'Interviewer not in the loaded data', n: 0, hosted: 0 });
    }
    return [...counts.entries()]
      .sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name))
      .map(([id, { name, n, hosted }]) => ({
        value: id,
        label: name,
        // Someone who only hosted this week reads "N hosted", never "0 interviews".
        hint: !weekKept ? undefined : n === 0 && hosted > 0 ? `${hosted} hosted` : `${n} ${n === 1 ? 'interview' : 'interviews'} this week`,
      }));
  }, [weekInterviews, mask, view.interviewer, data.interviews, weekKept]);

  const openRows = (title: string, description: string, rows: CalendarVisit[], actions?: Array<{ label: string; onSelect: () => void }>) => openEvidence({
    title,
    subtitle: 'Interview calendar',
    description,
    sections: [{ key: 'interviews', label: title, dateHeader: 'When', shape: 'interview', rows: rows.map(v => {
      // On office time the rows read the same office clock as the cards.
      const row = visitEvidenceRow(v, now);
      const timeZone = calendarClock.zoneOf(v.first.reqId);
      return timeZone && row.interview ? { ...row, interview: { ...row.interview, timeZone } } : row;
    }) }],
    ...(actions ? { actions } : {}),
  });

  const flagged = (pick: (f: ReturnType<typeof visitFlags>) => number) => visits.filter(v => pick(visitFlags(v, now, data.config)) > 0);
  const attention = [
    { key: 'inexperienced', label: 'No experienced interviewer', rows: flagged(f => f.inexperienced), description: `Candidates with an interview where no one on the panel has ${data.config.kitActiveMinInterviews}+ of that interview in the past year.` },
    { key: 'declined', label: 'Invite declined', rows: flagged(f => f.declined), description: 'Booked interviews where an interviewer declined the invite.' },
    { key: 'scorecards', label: 'Scorecards overdue', rows: flagged(f => f.overdueScorecards), description: `Interviews held with a scorecard still owed ${data.config.chaseAfterHours}+ hours after the end, on candidates still in play.` },
    { key: 'lapsed', label: 'Did not happen', rows: flagged(f => f.lapsed), description: `Booked interviews whose end passed ${data.config.staleScheduledHours}+ hours ago with no completion. ${atsName === 'Greenhouse' ? 'Greenhouse drops' : 'Your ATS may drop'} cancelled interviews, so these were cancelled or never marked complete.` },
    { key: 'none', label: 'No interviewer recorded', rows: flagged(f => f.noInterviewers), description: `Interviews with no interviewer on them in ${atsName}.` },
  ].filter(a => a.rows.length > 0);

  // Moved or rebooked this week: a fact, not a warning, so its chip is neutral.
  const rescheduledRows = flagged(f => f.rescheduled);
  const marks = useMemo(() => legendMarks(visits, now, data.config), [visits, now, data.config]);
  const noPanelNames = data.config.interviewersRecorded === false;

  const historyNote = historyNoteFor(data, view.week);
  const thisWeek = startOfWeek(now);
  const current = view.week <= now && now < addWeeks(view.week, 1);
  // The heading names the calendar week, Monday to Sunday, in every view: the
  // board shows a weekend column only when something is on it, and a label
  // that moved with the columns read as a Sunday the board and list had lost.
  const labelEnd = allDays[6];
  const relative = view.week.getTime() === thisWeek.getTime() ? 'This week'
    : view.week.getTime() === addWeeks(thisWeek, 1).getTime() ? 'Next week'
    : view.week.getTime() === addWeeks(thisWeek, -1).getTime() ? 'Last week' : null;
  const atStart = view.week <= data.from;
  const beforeWindow = view.week < data.from;
  const filtersOn = view.stages.length > 0 || !!view.interviewer || !!query.trim();

  // The day strip keeps the chosen day in view (on a phone the week runs
  // past the screen's edge): on arrival, and on a new day or week. The chip
  // is centred in the strip, as scrollIntoView({ inline: 'center' }) would,
  // but only the strip scrolls: scrollIntoView also moved the page down to
  // the strip on arrival, hiding the week's header.
  const selectedDayRef = useRef<HTMLElement>(null);
  const dayKey = day.getTime();
  const weekKey = view.week.getTime();
  useEffect(() => {
    if (mode !== 'day') return;
    const chip = selectedDayRef.current;
    const strip = chip?.parentElement;
    if (!chip || !strip || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft = chip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2;
  }, [mode, dayKey, weekKey]);

  // ← and → move a week, as the arrow buttons do, when nothing on the page
  // has focus or focus is on the week's own buttons. Elsewhere the arrow
  // keys keep their usual jobs (scrolling the board, moving in a field).
  const keysRef = React.useRef({ atStart, week: view.week, update, blocked: !!selected });
  keysRef.current = { atStart, week: view.week, update, blocked: !!selected };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const free = !target || target === document.body || !!target.closest('[data-week-nav]');
      const k = keysRef.current;
      if (!free || k.blocked || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key === 'ArrowLeft' && !k.atStart) k.update({ week: addWeeks(k.week, -1), day: null });
      else if (event.key === 'ArrowRight') k.update({ week: addWeeks(k.week, 1), day: null });
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const filterControls = (
    <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
      <div className="relative w-full md:w-72">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Search people or roles"
          aria-label="Search interviews"
          className="pl-9"
        />
      </div>
      <div className="w-full md:w-64">
        <span id="calendar-interviewer-label" className="sr-only">Interviewer</span>
        {/* With no interviewer recorded this week there is nothing to pick:
            the control says so instead of opening to an empty list. */}
        <Select
          id="calendar-interviewer"
          labelledBy="calendar-interviewer-label"
          value={view.interviewer ?? ''}
          onChange={value => update({ interviewer: value || null })}
          options={interviewerOptions}
          placeholder={interviewerOptions.length === 0 ? 'No interviewers this week' : 'Every interviewer'}
          disabled={interviewerOptions.length === 0}
          allowEmpty
          searchable
        />
      </div>
      {/* The chips name their stages; the group keeps its name for screen readers. */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Stages">
        {CALENDAR_STAGES.map(stage => (
          <Chip
            key={stage}
            selected={view.stages.includes(stage)}
            onClick={() => update({ stages: view.stages.includes(stage) ? view.stages.filter(s => s !== stage) : [...view.stages, stage] })}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: stageColor(stage) }} aria-hidden="true" />
            {CALENDAR_STAGE_LABEL[stage]}
          </Chip>
        ))}
      </div>
      {filtersOn && (
        <Button variant="ghost" size="sm" onClick={clearFilters}>Clear</Button>
      )}
    </div>
  );

  const previousWeek = (
    <IconButton aria-label="Previous week" aria-keyshortcuts="ArrowLeft" title="Previous week (←)" onClick={() => update({ week: addWeeks(view.week, -1), day: null })} disabled={atStart}>
      <ChevronLeft className="w-5 h-5" aria-hidden="true" />
    </IconButton>
  );
  const nextWeek = (
    <IconButton aria-label="Next week" aria-keyshortcuts="ArrowRight" title="Next week (→)" onClick={() => update({ week: addWeeks(view.week, 1), day: null })}>
      <ChevronRight className="w-5 h-5" aria-hidden="true" />
    </IconButton>
  );

  const attentionRow = (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="shrink-0 whitespace-nowrap text-muted-foreground">{mode === 'day' ? 'Needs a look this week:' : 'Needs a look:'}</span>
      {attention.length === 0 ? <span className="text-muted-foreground">nothing this week</span> : attention.map(a => (
        <button
          key={a.key}
          type="button"
          onClick={() => openRows(a.label, a.description, a.rows)}
          className="inline-flex shrink-0 whitespace-nowrap min-h-[44px] md:min-h-[32px] items-center gap-1.5 rounded-full border border-warning/40 bg-warning/10 px-3 text-xs font-medium text-foreground hover:bg-warning/20 focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
        >
          {a.label}
          <span className="tabular-nums">{a.rows.length}</span>
        </button>
      ))}
      {rescheduledRows.length > 0 && (
        <button
          type="button"
          onClick={() => openRows('Rescheduled', 'Interviews this week that were moved to a new time or booked again after the first booking was cancelled.', rescheduledRows, [{ label: 'See every reschedule', onSelect: () => navigate(RESCHEDULES_PATH) }])}
          className="inline-flex shrink-0 whitespace-nowrap min-h-[44px] md:min-h-[32px] items-center gap-1.5 rounded-full border border-border bg-muted/40 px-3 text-xs font-medium text-foreground hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
        >
          Rescheduled
          <span className="tabular-nums">{rescheduledRows.length}</span>
        </button>
      )}
    </div>
  );
  const showLegend = visits.length > 0 && legendHasEntries(marks, mode, current);
  const noNamesLine = noPanelNames && (
    <p className="text-xs text-muted-foreground">
      Your ATS data has no interviewer names, so panel checks are off.{' '}
      <InAppLink tone="primary" onClick={() => navigate('/diagnose/data-health')}>Open Data health</InAppLink>
    </p>
  );
  const unplacedLine = data.unplaced > 0 && (
    <p className="text-xs text-muted-foreground">
      {data.unplaced.toLocaleString()} {data.unplaced === 1 ? 'interview is' : 'interviews are'} not shown: {data.unplaced === 1 ? "its step isn't" : "their step isn't"} mapped to a stage.{' '}
      {canManageMembers
        ? <InAppLink tone="primary" onClick={() => navigate('/settings/interview-steps')}>Map steps</InAppLink>
        : 'Ask an admin to map them.'}
    </p>
  );

  // The phone's state line: the view and the clock always (every time on the
  // page reads in that clock), then any filter that is on and any interviews
  // left off the calendar, so a narrowed week never reads as the whole week.
  const interviewerLabel = view.interviewer ? interviewerOptions.find(o => o.value === view.interviewer)?.label ?? 'Interviewer not in the loaded data' : null;
  const calendarState = [
    MODE_LABEL[mode],
    !clockToggle ? `times in ${timeZoneName(now)}` : calendarClock.mode === 'office' ? 'times at each office' : `times in ${ownZoneAbbrev(now)}`,
    ...(view.stages.length > 0 ? [CALENDAR_STAGES.filter(s => view.stages.includes(s)).map(s => CALENDAR_STAGE_LABEL[s]).join(', ')] : []),
    ...(interviewerLabel ? [interviewerLabel] : []),
    ...(query.trim() ? [`search “${query.trim()}”`] : []),
    ...(data.unplaced > 0 ? [`${data.unplaced.toLocaleString()} not shown`] : []),
  ].join(' · ');
  // The year goes when the week is in this one, so the week fits beside the
  // arrows and the View button at 360px.
  const phoneWeekLabel = isSameYear(view.week, now) && isSameYear(labelEnd, now)
    ? `${format(view.week, 'MMM d')} – ${format(labelEnd, 'MMM d')}`
    : weekLabel(view.week, labelEnd);

  return (
    <CalendarPersonLinksProvider value={personLinks}>
      {isMobile ? (
        <>
          <div>
            <div className="flex items-center gap-1" data-week-nav>
              {previousWeek}
              {/* Two lines, always: the week, then where it sits ("This week",
                  "Next week") or, further off, the way back. Going to and from
                  this week never moves the row. */}
              <div className="min-w-0 flex-1 px-1 text-center">
                <p className="text-sm font-semibold text-foreground tabular-nums">{phoneWeekLabel}</p>
                <p className="text-xs text-muted-foreground">
                  {relative ?? (
                    <button
                      type="button"
                      onClick={() => update({ week: thisWeek, day: null })}
                      // A 44 px tap height on a one-line link: the hit area reaches past the text.
                      className="relative rounded-sm font-medium text-primary underline-offset-2 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 after:absolute after:inset-x-0 after:-inset-y-3.5 after:content-['']"
                    >
                      Back to this week
                    </button>
                  )}
                </p>
              </div>
              {nextWeek}
              <ViewButton ref={viewButtonRef} state={calendarState} onClick={() => setSheetOpen(true)} />
            </div>
            <ViewStateLine className="mt-1">{calendarState}</ViewStateLine>
          </div>
          {/* The week's exceptions lead the content, wrapped so every count is on screen. */}
          {(!beforeWindow || noPanelNames) && (
            <div className="space-y-2">
              {!beforeWindow && attentionRow}
              {noNamesLine}
            </div>
          )}
        </>
      ) : (
      <div className="glass-panel p-3 md:p-4 space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-1" data-week-nav>
            {previousWeek}
            <div className="min-w-0 flex-1 px-1 text-center md:flex-none md:min-w-[12rem]">
              <p className="text-sm font-semibold text-foreground tabular-nums">{weekLabel(view.week, labelEnd)}</p>
              {relative && <p className="text-xs text-muted-foreground">{relative}</p>}
            </div>
            {nextWeek}
            {view.week.getTime() !== thisWeek.getTime() && (
              <Button variant="ghost" size="sm" onClick={() => update({ week: thisWeek, day: null })}>This week</Button>
            )}
            {/* The arrow keys move a week too: the buttons' tooltips and
                aria-keyshortcuts say so, and the help lists the keys. */}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {clockToggle && (
              <span title="Office time: each interview at its role's office clock">
                <Segmented<ClockMode> options={CLOCK_OPTIONS} value={clockToggle.mode} onChange={clockToggle.onChange} ariaLabel="Times shown in" />
              </span>
            )}
            <Segmented<CalendarView> options={VIEW_OPTIONS} value={mode} onChange={next => update({ view: next })} ariaLabel="Calendar view" />
          </div>
        </div>
        {filterControls}
        {!beforeWindow && (
          <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-x-6">
            {attentionRow}
            {/* Every view uses the marks, so every view has the key. It names
                only the marks the visits on screen carry. */}
            {showLegend && <WeekLegend current={current} mode={mode} atsName={atsName} marks={marks} />}
          </div>
        )}
        {noNamesLine}
        {unplacedLine}
      </div>
      )}

      {mode === 'day' && !beforeWindow && (
        // Relative: the chips' screen-reader text is absolutely placed, and it
        // must stay inside this scroller rather than widen the page.
        <div className="relative flex gap-2 overflow-x-auto scroll-fade-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Day">
          {allDays.map(d => {
            const n = new Set(visits.filter(v => isSameDay(v.day, d)).map(v => v.first.candidateId)).size;
            const chosen = isSameDay(d, day);
            return (
              <Chip key={d.toISOString()} ref={chosen ? selectedDayRef : undefined} selected={chosen} onClick={() => update({ day: d })} className="shrink-0 whitespace-nowrap">
                {format(d, 'EEE d')}
                <span className="tabular-nums opacity-75">{n}</span>
                <span className="sr-only">{n === 1 ? 'candidate' : 'candidates'}</span>
              </Chip>
            );
          })}
        </div>
      )}

      {beforeWindow ? (
        <div className="rounded-xl border border-border bg-card p-6">
          <EmptyStateV2
            icon={CalendarDays}
            tone="warning"
            title="Before the calendar's window"
            description={`The calendar keeps weeks from ${format(data.from, 'MMM d, yyyy')} on. This week is not kept, so it is not shown as empty.`}
            actions={<Button variant="secondary" onClick={() => update({ week: data.from, day: null })}>Go to the earliest week</Button>}
          />
        </div>
      ) : visits.length === 0 && mode !== 'day' ? (
        <div className="rounded-xl border border-border bg-card p-6">
          <EmptyStateV2
            icon={CalendarDays}
            title={filtersOn || scoped ? 'No interviews match' : view.week > now ? 'Nothing booked yet' : 'No interviews this week'}
            description={filtersOn ? 'Nothing this week matches the search and filters.'
              : scoped ? 'Nothing this week matches the current filters.'
              : view.week > now ? `Nothing is on ${calendarSourcePhrase(atsName)} for this week yet.` : 'No interviews were on the calendar this week.'}
            actions={filtersOn ? (
              // Each of the page's own filters, removable on its own, so the
              // reader sees which one emptied the week and can lift just that one.
              <div className="flex flex-wrap items-center justify-center gap-2">
                {view.interviewer && (
                  <Chip onRemove={() => update({ interviewer: null })} removeLabel="Remove the interviewer filter">
                    Interviewer: {interviewerOptions.find(o => o.value === view.interviewer)?.label ?? 'Interviewer not in the loaded data'}
                  </Chip>
                )}
                {CALENDAR_STAGES.filter(s => view.stages.includes(s)).map(stage => (
                  <Chip key={stage} onRemove={() => update({ stages: view.stages.filter(s => s !== stage) })} removeLabel={`Remove the ${CALENDAR_STAGE_LABEL[stage]} filter`}>
                    Stage: {CALENDAR_STAGE_LABEL[stage]}
                  </Chip>
                ))}
                {query.trim() && (
                  <Chip onRemove={() => { setQuery(''); setApplied(''); }} removeLabel="Clear the search">
                    Search: {query.trim()}
                  </Chip>
                )}
                <Button variant="secondary" onClick={clearFilters}>Clear filters</Button>
              </div>
            ) : undefined}
          />
        </div>
      ) : mode === 'week' ? (
        <WeekBoard
          days={days}
          stages={stages}
          visits={visits}
          prior={prior}
          next={next}
          weekStart={view.week}
          now={now}
          config={data.config}
          onOpenVisit={setSelected}
          onOpenDay={d => update({ view: 'day', day: d })}
          onOpenRows={openRows}
          atsName={atsName}
        />
      ) : mode === 'day' ? (
        <>
          {/* On a phone the agenda says which day it is: the strip's chip may sit off the screen's edge. */}
          {isMobile && visits.some(v => isSameDay(v.day, day)) && <LabelTitle>{format(day, 'EEEE, MMM d')}</LabelTitle>}
          <DayTimeline day={day} visits={visits.filter(v => isSameDay(v.day, day))} now={now} config={data.config} onOpenVisit={setSelected} filtersOn={filtersOn} scoped={scoped} atsName={atsName} />
        </>
      ) : (
        // The list keeps the card the week view sits in: a page-level table is a titled panel.
        <section className="glass-panel p-3 md:p-4">
          {/* The list shows lunches and walk-outs (hosted sittings); the count is interviews. */}
          <SectionHeaderV2 title="Interviews" help={INTERVIEW_CALENDAR_PANEL_HELP.interviews} badge={<Badge tone="neutral">{shown.filter(iv => !iv.hosted).length.toLocaleString()}</Badge>} />
          <InterviewList
            interviews={shown}
            pageKey={[weekKey, stageKey, view.interviewer, applied]}
            now={now}
            config={data.config}
            onOpen={iv => setSelected(visits.find(v => v.interviews.some(x => x.eventId === iv.eventId)) ?? null)}
          />
        </section>
      )}

      {/* A phone keeps the key and the unmapped steps under the interviews:
          read once, not in the way of the first screen. The key is folded,
          at the 44 px tap height (the footnote face alone is 36 px). */}
      {isMobile && ((!beforeWindow && showLegend) || unplacedLine) && (
        <div className="space-y-2">
          {!beforeWindow && showLegend && (
            <Disclosure variant="inline" size="sm" summaryClassName="min-h-11 md:min-h-11" summary="What the marks mean">
              <WeekLegend current={current} mode={mode} atsName={atsName} marks={marks} />
            </Disclosure>
          )}
          {unplacedLine}
        </div>
      )}

      <InterviewDetailDrawer visit={liveSelected} now={now} config={data.config} historyNote={historyNote} onClose={() => setSelected(null)} links={links} atsName={atsName} />

      {isMobile && (
        <ViewSheet open={sheetOpen} onClose={() => setSheetOpen(false)} subtitle="Interview calendar" onAfterClose={() => viewButtonRef.current?.focus()}>
          <ViewSheetSection label="Show as">
            <Segmented<CalendarView> fill options={VIEW_OPTIONS} value={mode} onChange={next => update({ view: next })} ariaLabel="Calendar view" />
          </ViewSheetSection>
          {clockToggle && (
            <ViewSheetSection label="Times shown in">
              <Segmented<ClockMode> fill options={CLOCK_OPTIONS} value={clockToggle.mode} onChange={clockToggle.onChange} ariaLabel="Times shown in" />
            </ViewSheetSection>
          )}
          <ViewSheetSection label="Filter">
            {filterControls}
          </ViewSheetSection>
        </ViewSheet>
      )}
    </CalendarPersonLinksProvider>
  );
}
