/**
 * One day, one row per candidate, the day's hours across: an onsite reads as
 * its run of slots, a screen as one short bar. A line marks now on today.
 * On a phone the same rows are an agenda, soonest first.
 */
import React, { useId } from 'react';
import { format, isSameDay } from 'date-fns';
import { CalendarX } from 'lucide-react';
import { InfoTip } from '../../common/controls';
import { EmptyStateV2 } from '../EmptyStateV2';
import { useCandidateLabel } from '../common/CandidateLabel';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useMask } from '../../../contexts/DataMaskingContext';
import {
  CALENDAR_STAGE_LABEL,
  hasFlags,
  visitFlags,
  type CalendarConfig,
  type CalendarInterview,
  type CalendarVisit,
} from '../../../services/interviewCalendarService';
import { cardVoteSegments, clock, detailLinesOf, flagLine, recordedNote, stageColor, visitClockLabel, visitDetailParts, visitHostedNote, visitVotes, voteText, calendarSourcePhrase, zonedClock, zonedDay, zonedHour, type VisitDetailParts } from './calendarFormat';
import { interviewZone, useCalendarClock } from './calendarClock';
import { VisitHoverCard } from './VisitHoverCard';
import { FlagLine } from './FlagLine';
import { usePersonLine } from '../common/personLine';

interface DayTimelineProps {
  day: Date;
  visits: CalendarVisit[];
  now: Date;
  config: CalendarConfig;
  onOpenVisit: (visit: CalendarVisit) => void;
  /** A search, stage or interviewer filter is on: an empty day then says so, and only then. */
  filtersOn?: boolean;
  /** The master filters (recruiter, HM, BU and the rest, or Source) narrow the calendar. */
  scoped?: boolean;
  /** The calendar's source by name (calendarAtsName): Greenhouse unless the org imports files. */
  atsName?: string;
}

/**
 * Why a day is empty, in the week board's words: the filters, not booked
 * yet, or nothing was on. "Nothing on the Greenhouse calendar" is said only
 * when no filter narrows the day; otherwise other interviews may be on it.
 */
function emptyDayNote(day: Date, now: Date, filtersOn: boolean, scoped: boolean, atsName = 'Greenhouse'): string {
  if (filtersOn) return 'Nothing that day matches the search and filters.';
  if (scoped) return 'Nothing that day matches the current filters.';
  const source = calendarSourcePhrase(atsName);
  if (isSameDay(day, now)) return `Nothing is on ${source} today.`;
  return day > now ? `Nothing is booked on ${source} for that day yet.` : `No interviews were on ${source} that day.`;
}

/** Nothing on it took place: it lapsed, Greenhouse cancelled it, or the candidate closed first. */
const struck = (iv: Pick<CalendarInterview, 'status'>) => iv.status === 'lapsed' || iv.status === 'closed' || iv.status === 'cancelled';

/** What a reader cannot see from colour or a strike-through, for screen readers. */
function visitNote(visit: CalendarVisit, atsName: string): string {
  if (visit.interviews.every(iv => iv.status === 'closed')) return ', candidate closed before the slot';
  if (visit.interviews.every(iv => iv.status === 'cancelled')) return `, cancelled in ${atsName}`;
  if (visit.interviews.every(struck)) return ', did not happen';
  const recorded = visit.interviews.find(iv => iv.status === 'recorded');
  if (recorded) return `, ${lowerFirst(recordedNote(recorded, atsName) as string)}`;
  return '';
}

const lowerFirst = (text: string) => text[0].toLowerCase() + text.slice(1);

/** Where `d` falls on `day`'s hours, on the viewer's clock or the office's (`zone`): 0 before the day, 24 after it. */
const hourOf = (d: Date, day: Date, zone?: string) => {
  const on = zonedDay(d, zone);
  return isSameDay(on, day) ? zonedHour(d, zone) : on > day ? 24 : 0;
};

export function DayTimeline({ day, visits, now, config, onOpenVisit, filtersOn = false, scoped = false, atsName = 'Greenhouse' }: DayTimelineProps) {
  const isMobile = useIsMobile();
  const calendarClock = useCalendarClock();
  if (visits.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6">
        <EmptyStateV2 icon={CalendarX} size="sm" title={`No interviews on ${format(day, 'EEEE, MMM d')}`} description={emptyDayNote(day, now, filtersOn, scoped, atsName)} />
      </div>
    );
  }
  if (isMobile) {
    return (
      <ol className="space-y-2" aria-label={`Interviews on ${format(day, 'EEEE, MMMM d')}`}>
        {visits.map(visit => (
          <li key={visit.key}><AgendaCard visit={visit} now={now} config={config} atsName={atsName} onOpen={() => onOpenVisit(visit)} /></li>
        ))}
      </ol>
    );
  }

  // The hours on screen: the working day, stretched to whatever the day holds.
  let first = 8;
  let last = 18;
  // A recorded sitting has no clock (its day sits at a placeholder noon, or
  // at the card's filing time): it is drawn at the start of the day and
  // stretches the hours for nothing.
  for (const v of visits) {
    for (const iv of v.interviews) {
      if (iv.status === 'recorded') continue;
      const zone = interviewZone(calendarClock, iv);
      first = Math.min(first, Math.floor(hourOf(iv.startedAt, day, zone)));
      last = Math.max(last, Math.ceil(hourOf(iv.endedAt ?? iv.startedAt, day, zone)));
      // A slot with no length is drawn as a marker after its start: leave it room.
      if (!iv.endedAt || iv.endedAt <= iv.startedAt) last = Math.max(last, Math.floor(hourOf(iv.startedAt, day, zone)) + 1);
    }
  }
  last = Math.min(24, Math.max(last, first + 1));
  const span = last - first;
  const at = (hour: number) => `${((hour - first) / span) * 100}%`;
  const hours = Array.from({ length: span + 1 }, (_, i) => first + i);
  // On office time the line marks now only when every row keeps one office's clock.
  const dayZones = new Set(visits.map(v => calendarClock.zoneOf(v.first.reqId)));
  const nowZone = dayZones.size === 1 ? [...dayZones][0] : null;
  const nowHour = nowZone !== null && isSameDay(zonedDay(now, nowZone), day) ? hourOf(now, day, nowZone) : null;

  return (
    <div className="overflow-x-auto scroll-fade-x rounded-xl border border-border bg-card">
      <div className="min-w-[44rem]">
        <div className="grid grid-cols-[15rem_1fr] border-b border-border">
          <div className="p-3 text-xs font-medium text-muted-foreground">Candidate</div>
          <div className="relative h-10" aria-hidden="true">
            {hours.slice(0, -1).map(h => (
              <span key={h} className="absolute top-3 -translate-x-1/2 text-xs tabular-nums text-muted-foreground first:translate-x-0" style={{ left: at(h) }}>
                {h === 0 || h === 24 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`}
              </span>
            ))}
          </div>
        </div>
        <div className="relative">
          <div className="pointer-events-none absolute inset-y-0 left-[15rem] right-0" aria-hidden="true">
            {hours.map(h => (
              <span key={h} className="absolute inset-y-0 w-px bg-border/60" style={{ left: at(h) }} />
            ))}
            {nowHour !== null && nowHour >= first && nowHour <= last && (
              <span className="absolute inset-y-0 w-0.5 bg-destructive/70" style={{ left: at(nowHour) }}>
                <span className="absolute -top-1 -left-[3px] h-2 w-2 rounded-full bg-destructive" />
              </span>
            )}
          </div>
          <ol aria-label={`Interviews on ${format(day, 'EEEE, MMMM d')}`}>
            {visits.map(visit => (
              <li key={visit.key}>
                <TimelineRow visit={visit} day={day} now={now} config={config} at={at} atsName={atsName} onOpen={() => onOpenVisit(visit)} />
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

function VoteWords({ segments, lead }: { segments: ReturnType<typeof cardVoteSegments>; lead: string }) {
  if (!segments.length) return null;
  return (
    <span className="min-w-0 truncate text-xs" aria-hidden="true">
      {segments.map((segment, index) => (
        <React.Fragment key={index}>
          <span className="text-muted-foreground">{index === 0 ? lead : ' · '}</span>
          <span className={segment.className}>{segment.text}</span>
        </React.Fragment>
      ))}
    </span>
  );
}

function TimelineRow({ visit, day, now, config, at, atsName, onOpen }: {
  visit: CalendarVisit; day: Date; now: Date; config: CalendarConfig; at: (hour: number) => string; atsName: string; onOpen: () => void;
}) {
  const { label, pending } = useCandidateLabel(visit.first.candidateId);
  const { mask } = useMask();
  const role = visit.first.reqTitle ?? visit.first.reqNumber ?? visit.first.reqId;
  const flags = visitFlags(visit, now, config);
  const attention = hasFlags(flags);
  const warning = attention ? flagLine(flags) : null;
  const note = visitNote(visit, atsName);
  const votes = visitVotes(visit.interviews);
  const segments = cardVoteSegments(votes);
  // The same details the week board's hover shows, on each bar; screen
  // readers get them once, as the row's description.
  const zone = useCalendarClock().zoneOf(visit.first.reqId);
  const parts = visitDetailParts(visit, flags, name => mask(name, 'name'), atsName, config.interviewersRecorded !== false, zone);
  const details = detailLinesOf(parts);
  const describedBy = useId();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-describedby={describedBy}
      className="grid w-full grid-cols-[15rem_1fr] items-center border-b border-border/60 text-left hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 outline-none transition-colors"
      aria-label={`${visitClockLabel(visit, zone)}, ${CALENDAR_STAGE_LABEL[visit.stage]} with ${label} for ${role}${note}${segments.length ? `, scorecards: ${voteText(votes)}` : ''}${attention ? ', needs a look' : ''}`}
    >
      <span className="min-w-0 px-3 py-2">
        <span className="flex items-center gap-1.5 text-sm text-foreground">
          <span className="truncate">{pending ? <span className="inline-block h-3 w-24 rounded bg-muted/70 motion-safe:animate-pulse align-middle" /> : label}</span>
          <VoteWords segments={segments} lead="" />
        </span>
        <span className="block truncate text-xs text-muted-foreground">{role}</span>
        {/* The one amber mark on the row: the dot and the reason together, so the dot is never read as a stage colour. */}
        {warning && <FlagLine text={warning} described />}
      </span>
      <span className="relative block h-12" aria-hidden="true">
        {visit.interviews.map(iv => <Bar key={iv.eventId} iv={iv} day={day} at={at} labelOutside={visit.interviews.length === 1} parts={parts} atsName={atsName} />)}
      </span>
      <span id={describedBy} hidden>{details.join('. ')}</span>
    </button>
  );
}

/** The bar's hover: the week board's hover card, led by the slot's own time and name in a run of several. */
function BarTip({ parts, lead, children }: { parts: VisitDetailParts; lead?: string; children: React.ReactElement }) {
  return (
    <InfoTip
      side="top"
      content={<VisitHoverCard parts={parts} lead={lead} />}
    >
      {children}
    </InfoTip>
  );
}

function Bar({ iv, day, at, labelOutside, parts, atsName }: { iv: CalendarInterview; day: Date; at: (hour: number) => string; labelOutside: boolean; parts: VisitDetailParts; atsName: string }) {
  const color = stageColor(iv.stage);
  // A sitting recorded only by its scorecard has no clock: it sits at the
  // start of its day as the no-end marker, never at the placeholder noon or
  // the hour the card was filed.
  const recorded = iv.status === 'recorded';
  const zone = interviewZone(useCalendarClock(), iv);
  const start = recorded ? null : hourOf(iv.startedAt, day, zone);
  // No recorded end: a narrow dashed marker at the start, never an invented length.
  const end = !recorded && iv.endedAt ? hourOf(iv.endedAt, day, zone) : null;
  const left = start === null ? '0%' : at(start);
  const hasLength = start !== null && end !== null && end > start;
  const width = hasLength ? `calc(${at(end)} - ${left})` : '0.75rem';
  const name = iv.kit ?? CALENDAR_STAGE_LABEL[iv.stage];
  const time = recorded
    ? `time not recorded · ${recordedNote(iv, atsName)}`
    : iv.endedAt ? `${clock(iv.startedAt, zone)}–${zonedClock(iv.endedAt, zone)}` : `${zonedClock(iv.startedAt, zone)} (no end recorded)`;
  // A lone slot is usually a short screen: its name and time sit beside the
  // bar, on whichever side has more room, and clip inside the track. A slot
  // wider than that room carries its label inside instead.
  const startPct = start === null ? 0 : Number.parseFloat(at(start));
  const endPct = hasLength ? Number.parseFloat(at(end)) : startPct;
  const outside = labelOutside && endPct - startPct < Math.max(startPct, 100 - endPct);
  const onLeft = startPct > 100 - endPct;
  // A slot in a run of several prints only its name, so its own time leads
  // the hover; a lone slot's time is already the first line of the details.
  const bar = (
    <BarTip parts={parts} lead={labelOutside ? undefined : `${time} · ${name}`}>
      <span
        className={`absolute top-2 bottom-2 flex items-center overflow-hidden rounded-md px-1.5 text-xs text-foreground ${end === null ? 'border border-dashed' : ''} ${struck(iv) ? 'opacity-50 line-through' : ''}`}
        // borderColor only when it is set: an undefined one is written as ''
        // and wipes the stage colour off the left edge.
        style={{ left, width, background: `${color}2e`, borderLeft: `3px solid ${color}`, ...(end === null ? { borderColor: color } : {}) }}
        data-bar={iv.eventId}
        // On a screen that cannot hover the tip opens on a tap: that tap is
        // spent on the tip and does not also open the row's drawer. The rest
        // of the row still opens it; with a mouse a click anywhere does.
        onClick={event => { if (window.matchMedia?.('(hover: none)').matches) event.stopPropagation(); }}
      >
        {!outside && <span className="truncate">{labelOutside ? `${name} · ${time}` : name}</span>}
      </span>
    </BarTip>
  );
  if (!outside) return bar;
  return (
    <>
      {bar}
      <span
        className={`absolute top-1/2 -translate-y-1/2 truncate rounded bg-card px-1 text-xs text-muted-foreground ${struck(iv) ? 'line-through' : ''} ${onLeft ? 'text-right' : ''}`}
        style={onLeft
          ? { left: 0, right: `calc(${100 - startPct}% + 0.5rem)`, maxWidth: 'max-content', marginLeft: 'auto' }
          : { left: `calc(${endPct}% + ${hasLength ? '0.5rem' : '1.25rem'})`, right: 0, maxWidth: 'max-content' }}
      >
        <span className="text-foreground">{name}</span> · <span className="tabular-nums">{time}</span>
      </span>
    </>
  );
}

/** Who organised the visit in Greenhouse, and how often it moved. Names are masked when masking is on. */
function ScheduledByLine({ id, name, rescheduled }: { id: string | null; name: string; rescheduled: number }) {
  const { mask } = useMask();
  const line = usePersonLine(id);
  return (
    <span className="block text-xs text-muted-foreground">
      Scheduled by <span {...line}>{mask(name, 'name')}</span>{rescheduled > 0 ? ` · rescheduled ${rescheduled}×` : ''}{/* caption-ok: state, who booked the visit and how often it moved */}
    </span>
  );
}

function AgendaCard({ visit, now, config, atsName, onOpen }: { visit: CalendarVisit; now: Date; config: CalendarConfig; atsName: string; onOpen: () => void }) {
  const { label, pending } = useCandidateLabel(visit.first.candidateId);
  const role = visit.first.reqTitle ?? visit.first.reqNumber ?? visit.first.reqId;
  const flags = visitFlags(visit, now, config);
  const attention = hasFlags(flags);
  const warning = attention ? flagLine(flags) : null;
  const kits = [...new Set(visit.interviews.map(iv => iv.kit).filter((k): k is string => !!k))];
  const lapsed = visit.interviews.every(struck);
  // Said in words on the card: a phone shows no hover.
  const recorded = visit.interviews.find(iv => iv.status === 'recorded') ?? null;
  const hosted = visitHostedNote(visit.interviews);
  const votes = visitVotes(visit.interviews);
  const segments = cardVoteSegments(votes);
  const zone = useCalendarClock().zoneOf(visit.first.reqId);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full min-h-[44px] rounded-lg border border-border bg-card p-3 text-left hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
      style={{ borderLeft: `3px solid ${stageColor(visit.stage)}` }}
    >
      <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">{visitClockLabel(visit, zone)}</span>
        {/* The stage name alone: an amber dot here read as the stage's colour. The FlagLine under the role carries the dot. */}
        <span className="shrink-0 whitespace-nowrap">{CALENDAR_STAGE_LABEL[visit.stage]}</span>
      </span>
      <span className="mt-1 flex items-center gap-1.5">
        <span className={`min-w-0 truncate text-sm ${lapsed ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
          {pending ? <span className="inline-block h-3 w-24 rounded bg-muted/70 motion-safe:animate-pulse align-middle" /> : label}
        </span>
        <VoteWords segments={segments} lead="· " />
      </span>
      <span className="block text-xs text-muted-foreground">{role}{kits.length ? ` · ${kits.join(', ')}` : ''}</span>
      {recorded && <span className="block text-xs text-muted-foreground">{recordedNote(recorded, atsName)}</span>}
      {hosted && <span className="block text-xs text-muted-foreground">{hosted}{/* caption-ok: state, which slots expect no scorecard */}</span>}
      {visit.first.scheduledByName && <ScheduledByLine id={visit.first.scheduledById} name={visit.first.scheduledByName} rescheduled={Math.max(...visit.interviews.map(iv => iv.rescheduleCount))} />}
      {warning && <FlagLine text={warning} />}
      <span className="sr-only">{visitNote(visit, atsName)}{segments.length ? `, scorecards: ${voteText(votes)}` : ''}{attention ? ', needs a look' : ''}</span>
    </button>
  );
}
