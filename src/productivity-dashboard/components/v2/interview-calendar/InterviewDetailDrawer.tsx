/**
 * One candidate's interviews at one stage on one day: the role and who owns
 * it, each slot, and for every interviewer how practised they are on that
 * interview, how they answered the invite, and where their scorecard stands.
 * A hosted slot (a lunch, a walk-out) shows who covered it and "No scorecard
 * expected": no practice count, owed card or vote.
 *
 * With `links`, the names open the pages that own them (the role page, the
 * hiring manager, the recruiter, the interviewer) and an interviewer can
 * narrow the calendar to their interviews. The Greenhouse links stay.
 */
import React, { useMemo } from 'react';
import { format, differenceInHours } from 'date-fns';
import { ArrowRight, Ban, Clock, ExternalLink, ListFilter, Minus, ThumbsDown, ThumbsUp } from 'lucide-react';
import { GlassDrawer } from '../../common/GlassDrawer';
import { useRetainedOverlayValue } from '../../common/overlay/useRetainedOverlayValue';
import { Badge, IconButton, InfoTip } from '../../common/controls';
import { GreenhouseReqLink } from '../../common/GreenhouseReqLink';
import { useCandidateLabel } from '../common/CandidateLabel';
import { TinyLabel } from '../HeadingsV2';
import { InAppLink } from '../common/InAppLink';
import { NA } from '../format';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';
import {
  CALENDAR_STAGE_LABEL,
  HOSTED_SITTING_LABEL,
  interviewStatusLabel,
  isHeldStatus,
  type CalendarConfig,
  type CalendarInterview,
  type CalendarInterviewer,
  type CalendarVisit,
} from '../../../services/interviewCalendarService';
import { hiringManagerPath, interviewerPath, linkablePersonId, recruiterPath, rolePath } from '../../../routes/entityPaths';
import { greenhouseApplicationUrl } from '../../../services/atsLinks';
import { clock, experienceLine, panelScorecards, recommendationChipClass, recommendationClass, recommendationLabel, recommendationTone, RESCHEDULES_PATH, responseLabel, stageColor, startLabel, visitClockLabel, zonedClock, zonedDay, type PanelScorecard } from './calendarFormat';
import { interviewZone, useCalendarClock } from './calendarClock';
import { voteOf } from '../../../services/roleInterviewsService';
import { PersonName } from './calendarPersonLinks';
import { useInterviewRecordingsSnapshot } from '../../../hooks/useInterviewRecordings';
import { recordingByEventId, startedAfterMinutesOf } from '../../../services/interviewRecordingAnalytics';
import { RECORDING_PROVIDER_LABEL, type InterviewRecording } from '../../../types/interviewRecordings';
import { RECORDING_LINE } from '../../../help/pageHelp/recordings';
import { recordingLength } from '../evidence/RecordingEvidenceSection';
import { PERSON_LINE_ATTR, personLineProps, usePersonLine, useReportingLinesOn } from '../common/personLine';

/** Where the drawer's names lead. Without it every name is plain text. */
export interface VisitLinks {
  /**
   * Close the drawer, then go to this in-app address. `state` rides along as
   * the navigation state (the role page reads { from, fromLabel } for Back).
   */
  open: (path: string, state?: { from: string; fromLabel: string }) => void;
  /** Close the drawer and narrow the calendar to one interviewer. */
  showInterviewer: (interviewerId: string, visit: CalendarVisit) => void;
  /** Whether a Scheduled-by user has a recruiter page to open. */
  hasRecruiterPage: (userId: string) => boolean;
  /** The role page already on screen: its own "Open role" link is left out. */
  currentReqId?: string;
}

interface Props {
  visit: CalendarVisit | null;
  now: Date;
  config: CalendarConfig;
  /** When experience counts begin, if that is inside the counting window. */
  historyNote: string | null;
  onClose: () => void;
  links?: VisitLinks;
  /** The calendar's source by name (calendarAtsName): Greenhouse unless the org imports files. */
  atsName?: string;
}

export function InterviewDetailDrawer({ visit, now, config, historyNote, onClose, links, atsName = 'Greenhouse' }: Props) {
  // The drawer keeps its content while it slides closed.
  const shown = useRetainedOverlayValue(visit);
  // The landing's example carries the one label every drawer there carries.
  const compact = useCompactPresentation();
  // The candidate is what was clicked, so it is the title; the stage, day and
  // time read under it (the stage is already known from the row it sat in).
  const { label: candidate } = useCandidateLabel(shown?.first.candidateId ?? '');
  return (
    <GlassDrawer
      open={visit !== null}
      title={shown ? candidate : ''}
      subtitle={shown && compact ? 'Example data' : undefined}
      description={shown ? <VisitHeading visit={shown} /> : undefined}
      onClose={onClose}
      size="md"
    >
      {shown && <VisitBody visit={shown} now={now} config={config} historyNote={historyNote} links={links} atsName={atsName} />}
    </GlassDrawer>
  );
}

/** The line under the candidate: "HM screen · Mon, Oct 5 · 4:07 AM – 4:45 AM". */
function VisitHeading({ visit }: { visit: CalendarVisit }) {
  // A visit of recorded sittings alone has a day and no clock, and says so (the day is in that label).
  const allRecorded = visit.interviews.every(x => x.status === 'recorded');
  // On office time the office's clock leads, and the reader's own follows when it differs.
  const zone = useCalendarClock().zoneOf(visit.first.reqId);
  const when = allRecorded ? startLabel(visit.first) : visitClockLabel(visit, zone);
  const yours = zone && !allRecorded ? visitClockLabel(visit) : null;
  return <span>{CALENDAR_STAGE_LABEL[visit.stage]} · {allRecorded ? '' : `${format(visit.day, 'EEE, MMM d')} · `}{when}{yours && clock(visit.startedAt, zone) !== clock(visit.startedAt) ? ` (${yours} your time)` : ''}</span>;
}

function VisitBody({ visit, now, config, historyNote, links, atsName }: { visit: CalendarVisit; now: Date; config: CalendarConfig; historyNote: string | null; links?: VisitLinks; atsName: string }) {
  const { mask } = useMask();
  // The public landing's example: the Experienced badge says it; the definition stays in the app.
  const compact = useCompactPresentation();
  const iv = visit.first;
  const linesOn = useReportingLinesOn();
  const person = (name: string | null) => (name ? mask(name, 'name') : NA);
  // A name opens its page only when it has a real id; a placeholder stays text.
  const personLink = (id: string | null, name: string | null, path: string | null, page: string) => {
    const line = personLineProps(id, linesOn);
    return links && name && path && linkablePersonId(id)
      ? <InAppLink title={`Open ${person(name)} on ${page}`} onClick={() => links.open(path)} {...line}>{person(name)}</InAppLink>
      : name && line[PERSON_LINE_ATTR] ? <span {...line}>{person(name)}</span> : person(name);
  };
  const roleLabel = iv.reqNumber || iv.reqId;
  // Scheduled by reads the booked slot; a visit with none was never on the
  // calendar, and the row says so instead of a dash.
  const booked = visit.interviews.find(x => x.status !== 'recorded') ?? null;
  const candidateUrl = greenhouseApplicationUrl({ candidate_id: iv.candidateId, ats_candidate_id: iv.atsCandidateId });
  // A recording tool's call that matched one of these interviews (verified tools only; none outside an
  // organization, and none on the landing's example, which never asks the recordings function).
  const recordingRows = useInterviewRecordingsSnapshot(!compact).rows;
  const recordingOf = useMemo(() => recordingByEventId(recordingRows), [recordingRows]);
  return (
    <div className="space-y-6">
      {/* The votes first: what the reader opens the drawer for (owner, 2026-10-21). */}
      <ScorecardSummary visit={visit} now={now} config={config} />
      <section className="space-y-2">
        {/* The candidate is the drawer's title, so the name is not repeated
            here; a synced candidate keeps the way to their Greenhouse record. */}
        <TinyLabel>Role</TinyLabel>
        {candidateUrl && (
          <div className="text-sm">
            <a
              href={candidateUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] -my-2 items-center gap-1 text-foreground underline-offset-2 transition-colors hover:text-primary hover:underline"
            >
              Open candidate in Greenhouse
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </a>
          </div>
        )}
        <div className={links ? 'flex flex-wrap items-center gap-x-4 text-sm' : 'text-sm'}>
          <GreenhouseReqLink reqId={iv.reqId} reqNumber={iv.reqNumber} label={iv.reqTitle ? `${iv.reqNumber || iv.reqId} · ${iv.reqTitle}` : iv.reqNumber || iv.reqId} />
          {links && iv.reqId !== links.currentReqId && (
            <InAppLink tone="primary" aria-label={`Open role ${roleLabel}`} onClick={() => links.open(rolePath(iv.reqId))}>
              Open role<ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </InAppLink>
          )}
        </div>
        <dl className={`grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm${links ? ' items-center' : ''}`}>
          <dt className="text-muted-foreground">Hiring manager</dt><dd className="text-foreground">{personLink(iv.hiringManagerId, iv.hiringManagerName, iv.hiringManagerId ? hiringManagerPath(iv.hiringManagerId) : null, 'their hiring manager page')}</dd>
          <dt className="text-muted-foreground">Recruiter</dt><dd className="text-foreground">{personLink(iv.recruiterId, iv.recruiterName, iv.recruiterId ? recruiterPath(iv.recruiterId) : null, 'their recruiter page')}</dd>
          <dt className="text-muted-foreground">Scheduled by</dt><dd className="text-foreground">{booked ? (booked.scheduledByName ? personLink(booked.scheduledById, booked.scheduledByName, booked.scheduledById && links?.hasRecruiterPage(booked.scheduledById) ? recruiterPath(booked.scheduledById) : null, 'their recruiter page') : 'Not recorded') : `Not scheduled in ${atsName}, recorded by scorecard`}</dd>
        </dl>
      </section>

      <section className="space-y-3" data-testid="visit-interviews">
        <TinyLabel>{slotsLabel(visit.interviews)}</TinyLabel>
        <ol className="space-y-3">
          {visit.interviews.map(x => (
            <li key={x.eventId}><Slot iv={x} now={now} config={config} visit={visit} links={links} atsName={atsName} recording={recordingOf.get(x.eventId) ?? null} /></li>
          ))}
        </ol>
      </section>

      {/* The footnote explains the Experienced badge, so it shows only when some slot has an interviewer and an interview name to judge them on. */}
      {!compact && visit.interviews.some(x => x.kit && !x.hosted && x.interviewers.length > 0) && <p className="text-xs text-muted-foreground">
        Experienced means {config.kitActiveMinInterviews} or more completed interviews of the same kind (same interview name) in the {config.kitWindowDays === 365 ? 'year' : `${config.kitWindowDays} days`} before this one. It is a proxy: {atsName === 'Greenhouse' ? 'Greenhouse does' : `${atsName} does`} not record interviewer training.
        {historyNote && visit.interviews.some(x => x.interviewers.some(p => p.partial)) ? ` ${historyNote}` : ''}
      </p>}
    </div>
  );
}

/** The slots' heading: a lunch or a walk-out is not counted as an interview ("1 interview · 1 hosted"). */
function slotsLabel(interviews: readonly CalendarInterview[]): string {
  const hosted = interviews.filter(x => x.hosted).length;
  const counted = interviews.length - hosted;
  if (hosted === 0) return counted === 1 ? 'Interview' : `${counted} interviews`;
  return [counted ? `${counted} ${counted === 1 ? 'interview' : 'interviews'}` : null, `${hosted} hosted`].filter(Boolean).join(' · ');
}

/** One person's scorecard as a chip: the vote in its color with a thumb, or where the card stands. */
function ScorecardChip({ p, config }: { p: PanelScorecard; config: CalendarConfig }) {
  const base = 'inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold whitespace-nowrap';
  if (p.state === 'vote') {
    const vote = voteOf(p.recommendation);
    const Icon = vote === 'yes' ? ThumbsUp : vote === 'no' ? ThumbsDown : Minus;
    return <span className={`${base} ${recommendationChipClass(p.recommendation)}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" />{recommendationLabel(p.recommendation)}</span>;
  }
  if (p.state === 'no-vote') return <span className={`${base} bg-muted text-muted-foreground`}><Minus className="h-3.5 w-3.5" aria-hidden="true" />No recommendation</span>;
  if (p.state === 'closed') return <span className={`${base} bg-muted text-muted-foreground font-medium`}><Ban className="h-3.5 w-3.5" aria-hidden="true" />Not filed</span>;
  const h = p.owedHours ?? 0;
  const late = h >= config.chaseAfterHours;
  return (
    <span className={`${base} font-medium ${late ? 'bg-warning/15 text-warning' : 'bg-muted text-muted-foreground'}`}>
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />Owed {h < 48 ? `${h}h` : `${Math.round(h / 24)}d`}
    </span>
  );
}

/**
 * The panel's scorecards at a glance, above everything else: how many are
 * in, the yes and no counts as one bar, and a chip per interviewer. The
 * slots below keep every detail; this only gathers the votes in one place.
 * Nothing shows before a sitting is held.
 */
function ScorecardSummary({ visit, now, config }: { visit: CalendarVisit; now: Date; config: CalendarConfig }) {
  const { mask } = useMask();
  const s = panelScorecards(visit, now);
  if (s.due === 0) return null;
  const parts = [
    s.yes ? { n: s.yes, label: 'yes', bar: 'bg-success', text: 'text-success' } : null,
    s.no ? { n: s.no, label: 'no', bar: 'bg-destructive', text: 'text-destructive' } : null,
    s.noDecision ? { n: s.noDecision, label: 'no decision', bar: 'bg-muted-foreground/50', text: 'text-muted-foreground' } : null,
    s.unrecorded ? { n: s.unrecorded, label: 'no recommendation', bar: 'bg-muted-foreground/50', text: 'text-muted-foreground' } : null,
    // Owed cards leave the bar's track empty: the bar shows only what is in.
    s.owed ? { n: s.owed, label: 'owed', bar: null, text: 'text-muted-foreground' } : null,
  ].filter((x): x is { n: number; label: string; bar: string | null; text: string } => x !== null);
  // Votes grouped by kind, yes first, so the colors read as blocks; then the cards still to come.
  const rank = (p: PanelScorecard) => {
    if (p.state === 'vote') { const v = voteOf(p.recommendation); return v === 'yes' ? 0 : v === 'no' ? 1 : 2; }
    return p.state === 'no-vote' ? 3 : p.state === 'owed' ? 4 : 5;
  };
  const people = s.people.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map(x => x.p);
  const closed = s.due - s.filed - s.owed;
  return (
    <section className="space-y-2" aria-label="Scorecards" data-testid="scorecard-summary">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <TinyLabel>Scorecards</TinyLabel>
        <p className="text-xs tabular-nums">
          <span className="text-xs font-medium text-foreground">{s.filed} of {s.due} in</span>
          {parts.map(x => <span key={x.label} className={x.text}>{' · '}{x.n} {x.label}</span>)}
          {closed > 0 && <span className="text-muted-foreground">{' · '}{closed} not filed</span>}
        </p>
      </div>
      {/* The split as one bar, so a yes-heavy or no-heavy panel reads before any name does. */}
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {parts.filter(x => x.bar).map(x => <span key={x.label} className={x.bar as string} style={{ width: `${(x.n / s.due) * 100}%` }} />)}
      </div>
      <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {people.map(p => (
          <li key={p.id} className="flex min-w-0 items-center gap-2">
            <ScorecardChip p={p} config={config} />
            <span className="min-w-0 truncate text-sm text-foreground">{p.name ? <PersonName id={p.id} name={mask(p.name, 'name')} kind="interviewer" /> : 'Unknown interviewer'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How the booking moved, from what the sync recorded: the original start, a rebooking, a decline before it (a fact, not a cause). */
function rescheduleNote(iv: CalendarInterview, atsName: string, zone?: string): string | null {
  const r = iv.reschedule;
  if (!r || r.count === 0) return null;
  const parts: string[] = [];
  if (r.rebookedFrom) parts.push(`Rebooked after ${atsName} cancelled an earlier booking`);
  const from = r.firstStartedAt ?? r.previousStartedAt;
  if (from && from.getTime() !== iv.startedAt.getTime()) parts.push(`${r.firstStartedAt ? 'first booked for' : 'moved from'} ${format(zonedDay(from, zone), 'MMM d')}, ${zonedClock(from, zone)}`);
  else parts.push('original time not recorded');
  if (r.afterDecline) parts.push('after an interviewer declined');
  return parts.join(' · ');
}

/**
 * The recording line's words: "Recorded · 42 min (booked 45) · recording
 * started 3 min after booked start". The booked length is the matched
 * booking's; the start offset is signed (a notetaker can join early).
 */
export function recordingLineText(recording: InterviewRecording): string {
  const parts = [`Recorded · ${recording.durationSeconds === null ? 'length not known' : recordingLength(recording.durationSeconds)}`];
  const booked = recording.bookedStartedAt && recording.bookedEndedAt
    ? Math.round((recording.bookedEndedAt.getTime() - recording.bookedStartedAt.getTime()) / 60_000)
    : null;
  if (booked !== null) parts[0] += ` (booked ${booked})`;
  const after = startedAfterMinutesOf(recording);
  if (after !== null) {
    const m = Math.round(after);
    parts.push(m === 0 ? 'recording started at the booked start' : `recording started ${Math.abs(m)} min ${m > 0 ? 'after' : 'before'} booked start`);
  }
  return parts.join(' · ');
}

/** A matched recording, under its interview: the facts, a link into the tool, and a flag when Greenhouse never marked it held. Never changes the held rule. */
export function RecordingLine({ iv, recording }: { iv: CalendarInterview; recording: InterviewRecording }) {
  const tool = RECORDING_PROVIDER_LABEL[recording.provider];
  return (
    <div className="space-y-0.5 text-xs" data-testid="interview-recording">
      {iv.status === 'lapsed' && <p className="text-warning">{RECORDING_LINE.notHeld}</p>}
      <p className="text-foreground tabular-nums">{recordingLineText(recording)}</p>
      {recording.recordingUrl && (
        <a href={recording.recordingUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] -my-2 items-center gap-1 text-primary underline-offset-4 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          Open in {tool}<ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

function Slot({ iv, now, config, visit, links, atsName, recording = null }: { iv: CalendarInterview; now: Date; config: CalendarConfig; visit: CalendarVisit; links?: VisitLinks; atsName: string; recording?: InterviewRecording | null }) {
  const status = interviewStatusLabel(iv, now);
  // Unknown is not new: a panel with partial history is not called new.
  // A hosted slot (a lunch) is no interview: nobody on it is new to one.
  const panelNew = !iv.hosted && iv.kit !== null && iv.interviewers.length > 0 && !iv.interviewers.some(p => p.experienced || p.partial);
  // Green is kept for a yes vote alone (owner, 2026-10-21): a held interview is a fact, so it reads neutral.
  const tone = iv.status === 'lapsed' && !iv.hosted ? 'warning' : 'neutral';
  const zone = interviewZone(useCalendarClock(), iv);
  const moved = rescheduleNote(iv, atsName, zone);
  return (
    <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-3" style={{ borderLeft: `3px solid ${stageColor(iv.stage)}` }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{iv.kit ?? CALENDAR_STAGE_LABEL[iv.stage]}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {startLabel(iv, zone)}
            {/* A recorded sitting has no slot, so no end was ever due. */}
            {iv.status === 'recorded' ? '' : iv.durationMin !== null ? ` · ${iv.durationMin} min` : ' · no end recorded'}
            {iv.rescheduleCount > 0 && !links ? ` · rescheduled ${iv.rescheduleCount}×` : ''}
            {iv.rescheduleCount > 0 && links && (
              <>
                {' · '}
                <InAppLink title="See every reschedule on Interviewers" onClick={() => links.open(RESCHEDULES_PATH)}>rescheduled {iv.rescheduleCount}×</InAppLink>
              </>
            )}
          </p>
        </div>
        <Badge tone={tone} className="max-w-full whitespace-normal text-left">{status}</Badge>
      </div>
      {iv.hosted && <p className="text-xs text-muted-foreground">{HOSTED_SITTING_LABEL}{/* caption-ok: state, the step expects no scorecard */}</p>}
      {moved && <p className="text-xs text-muted-foreground">{moved}</p>}
      {recording && <RecordingLine iv={iv} recording={recording} />}
      {panelNew && <p className="text-xs text-warning">No one on this panel is experienced in this interview yet.</p>}
      {iv.interviewers.length === 0 ? (
        <p className="text-xs text-muted-foreground">No interviewer recorded in {atsName}.</p>
      ) : (
        <ul className="space-y-2">
          {iv.interviewers.map(p => <Interviewer key={p.id} p={p} iv={iv} now={now} config={config} visit={visit} links={links} />)}
        </ul>
      )}
    </div>
  );
}

function Interviewer({ p, iv, now, config, visit, links }: { p: CalendarInterviewer; iv: CalendarInterview; now: Date; config: CalendarConfig; visit: CalendarVisit; links?: VisitLinks }) {
  const { mask } = useMask();
  // The landing's example: the badge says whether they are experienced; the counts behind it stay in the app.
  const compact = useCompactPresentation();
  const line = usePersonLine(p.id);
  const ended = iv.endedAt ?? iv.startedAt;
  let scorecard: { text: React.ReactNode; tone: string } | null = null;
  // Once their scorecard is in, their vote is a badge beside the experience
  // one (owner, 2026-10-08): the vote is what the reader came for, and whether
  // they have run this interview before says if they know what good looks like.
  // A hosted slot (a lunch) owes no card and carries no vote; a card filed on it anyway is noted, plainly.
  const filed = isHeldStatus(iv.status) && !iv.hosted ? p.scorecard : null;
  const experience = iv.kit && !iv.hosted ? (p.experienced ? 'Experienced' : p.partial ? 'History incomplete' : 'New to this interview') : null;
  if (iv.hosted) {
    if (isHeldStatus(iv.status) && p.scorecard) scorecard = { text: 'Scorecard filed', tone: 'text-muted-foreground' };
  } else if (isHeldStatus(iv.status)) {
    if (p.scorecard) {
      const hours = Math.max(0, differenceInHours(p.scorecard.submittedAt, ended));
      const rec = recommendationLabel(p.scorecard.recommendation);
      // How long after the slot the card came in; a recorded sitting has no
      // slot to measure from (its day is the card's own), so nothing is said.
      const when = iv.status === 'recorded' ? null : hours < 1 ? 'within the hour' : hours < 48 ? `${hours}h after` : `${Math.round(hours / 24)}d after`;
      scorecard = { text: <>Scorecard in{rec ? <> · <span className={recommendationClass(p.scorecard.recommendation)}>{rec}</span></> : ' · no recommendation recorded'}{when ? ` · ${when}` : ''}</>, tone: 'text-foreground' };
    } else if (iv.candidateClosed) {
      // Nobody will file it now; it is a gap on the record, not a to-do.
      scorecard = { text: 'No scorecard filed · candidate closed', tone: 'text-muted-foreground' };
    } else {
      const owed = Math.max(0, differenceInHours(now, ended));
      scorecard = { text: `Scorecard owed · ${owed < 48 ? `${owed}h` : `${Math.round(owed / 24)}d`}`, tone: owed >= config.chaseAfterHours ? 'text-warning' : 'text-muted-foreground' };
    }
  }
  return (
    <li className="grid grid-cols-1 gap-1 sm:grid-cols-[1fr_auto] sm:items-start">
      <div className="min-w-0">
        {links && p.name && linkablePersonId(p.id) ? (
          // The name opens their numbers on Interviewers; the filter beside
          // it keeps the reader on the calendar, narrowed to their interviews.
          <div className="flex items-center gap-1 text-sm">
            <InAppLink title={`Open ${mask(p.name, 'name')} on Interviewers`} onClick={() => links.open(interviewerPath(p.id))} {...line}>{mask(p.name, 'name')}</InAppLink>
            <InfoTip content="Show only their interviews on this calendar">
              <IconButton
                aria-label={`Show only ${mask(p.name, 'name')}'s interviews`}
                onClick={() => links.showInterviewer(p.id, visit)}
                className="shrink-0 gap-1 px-2 md:-my-1 md:min-h-[28px] md:min-w-[28px] md:px-0"
              >
                <ListFilter className="h-4 w-4" aria-hidden="true" />
                {/* A phone shows no tooltip on hover: the button says what it does. */}
                <span className="text-xs md:hidden" aria-hidden="true">Only theirs</span>
              </IconButton>
            </InfoTip>
          </div>
        ) : (
          <p className="text-sm text-foreground">{p.name ? (line[PERSON_LINE_ATTR] ? <span {...line}>{mask(p.name, 'name')}</span> : mask(p.name, 'name')) : 'Unknown interviewer'}</p>
        )}
        {/* How practised they are, as words on their line, not a green pill: green is a yes vote's alone (owner, 2026-10-21). New to it stays amber. */}
        {!iv.hosted && <p className="text-xs text-muted-foreground">
          {experience && <span className={p.experienced ? 'text-xs font-medium text-foreground' : p.partial ? '' : 'text-xs font-medium text-warning'}>{experience}</span>}
          {!compact && <>{experience ? ' · ' : ''}{iv.kit ? experienceLine(p, config.kitWindowDays) : `${p.partial ? 'At least ' : ''}${p.windowCount} interviews in the past year`}</>}
        </p>}
        {/* A hosted sitting (a lunch, a greet) says the reply quietly: never a red or amber mark. */}
        {iv.status === 'booked' && <p className={`text-xs ${iv.hosted ? 'text-muted-foreground' : p.response === 'declined' ? 'text-destructive' : p.response === 'needs_action' ? 'text-warning' : 'text-muted-foreground'}`}>Invite: {responseLabel(p)}</p>}
        {scorecard && <p className={`text-xs ${scorecard.tone}`}>{scorecard.text}</p>}
      </div>
      {filed && (
        <span className="flex flex-wrap items-center gap-1.5 justify-self-start">
          <Badge tone={recommendationTone(filed.recommendation)}>
            {recommendationLabel(filed.recommendation) ?? 'No recommendation'}
          </Badge>
        </span>
      )}
    </li>
  );
}
