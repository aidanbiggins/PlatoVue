/**
 * The role's interviews, one row per candidate.
 *
 * The page used to list every interview as its own row, so a candidate with
 * four interviews read as four people. Here each candidate is one row: how
 * many interviews and the latest, the stages covered, everyone who
 * interviewed them (once each) with what each gave beside their name (each
 * filed scorecard's recommendation, or owed, overdue, not filed, booked), and
 * where the application stands now. The scorecards lead with a tally (yes,
 * no, overdue, owed, no vote, not filed) and the three people most behind; "+n more" opens the
 * row like a click. A row opens in place to that candidate's
 * interviews, each with its time, interview, stage, panel (each person's
 * result for that interview beside their name) and status as the calendar
 * list shows them; an interview opens the calendar's visit drawer, which
 * holds the scorecards themselves. Every column sorts; latest interview
 * first by default, and on a phone the candidates still in play first. A hosted sitting (a lunch, a walk-out) is listed with
 * its people and "No scorecard expected", and is no interview: no count,
 * owed card, vote or "new" beside a name.
 * An interviewer's name opens their page (EntityLink; plain text where links
 * are off, as on the landing).
 */
import React, { useMemo, useState } from 'react';
import { differenceInHours, format } from 'date-fns';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Candidate } from '../../../types/entities';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { CandidateLabel, useCandidateNamesScope } from '../common/CandidateLabel';
import { EntityLink } from '../common/EntityLink';
import { NA } from '../format';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';
import { candidateRowLabel } from '../../../services/atsLinks';
import { CALENDAR_STAGES, CALENDAR_STAGE_LABEL, HOSTED_SITTING_LABEL, interviewStatusLabel, isHeldStatus, type CalendarConfig, type CalendarInterview, type CalendarStage } from '../../../services/interviewCalendarService';
import { groupInterviewsByCandidate, interviewerResults, stageRank, voteOf, type CandidateInterviewGroup, type CandidateOutcome, type InterviewerResult, type VoteTally } from '../../../services/roleInterviewsService';
import { clock, stageColor } from '../interview-calendar/calendarFormat';
import { stageWord } from '../stageWords';
import { Marks } from '../common/InterviewerMarks';
import { PERSON_LINE_ATTR, personLineProps, useReportingLinesOn } from '../common/personLine';

type Row =
  | { kind: 'candidate'; group: CandidateInterviewGroup }
  | { kind: 'interview'; group: CandidateInterviewGroup; iv: CalendarInterview };

interface Props {
  interviews: CalendarInterview[];
  /** The loaded applications, for where each candidate stands now. */
  candidateById: ReadonlyMap<string, Candidate>;
  now: Date;
  config: CalendarConfig;
  onOpenInterview: (iv: CalendarInterview) => void;
  caption?: string;
  /** This page's name, for "Back to <from>" on an interviewer's page. */
  from?: string;
}

/**
 * Where the application stands, in recruiting terms: the company rejects; the
 * candidate withdraws or declines. An active one names its stage as the
 * Stages column and the other pages of one thing do ("Active · HM screen").
 */
export function outcomeText(outcome: CandidateOutcome): { text: string; tone: 'success' | 'warning' | 'destructive' | 'muted' | 'default' } {
  switch (outcome.kind) {
    case 'hired': return { text: 'Hired', tone: 'success' };
    case 'offerOut': return { text: 'Offer out', tone: 'default' };
    case 'declined': return { text: 'Declined offer', tone: 'warning' };
    case 'rejected': return { text: 'Rejected', tone: 'destructive' };
    case 'withdrew': return { text: 'Withdrew', tone: 'warning' };
    case 'transferred': return { text: 'Moved to another role', tone: 'muted' };
    case 'active': return { text: outcome.stage ? `Active · ${stageWord(outcome.stage)}` : 'Active', tone: 'default' };
    default: return { text: NA, tone: 'muted' };
  }
}

const TONE_CLASS = { success: 'text-success font-medium', warning: 'text-warning', destructive: 'text-destructive', muted: 'text-muted-foreground', default: 'text-foreground' } as const;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** A candidate's interviews as the Interviews cell counts them: a hosted sitting (a lunch, a walk-out) is not one. */
const interviewCount = (group: CandidateInterviewGroup) => group.interviews.filter(iv => !iv.hosted).length;

/** The recorded votes in words, "3 yes · 1 no · 2 no decision" (no decision only when there is one); empty when none is recorded. */
export function voteTallyParts(votes: VoteTally): Array<{ text: string; className: string }> {
  const parts: Array<{ text: string; className: string }> = [];
  if (votes.yes > 0) parts.push({ text: `${votes.yes.toLocaleString()} yes`, className: 'text-success' });
  if (votes.no > 0) parts.push({ text: `${votes.no.toLocaleString()} no`, className: 'text-destructive' });
  if (votes.noDecision > 0) parts.push({ text: `${votes.noDecision.toLocaleString()} no decision`, className: 'text-muted-foreground' });
  return parts;
}

const StageDot = ({ stage }: { stage: CalendarInterview['stage'] }) => (
  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: stageColor(stage) }} aria-hidden="true" />
);

const isCalendarStage = (stage: string | null): stage is CalendarStage => !!stage && (CALENDAR_STAGES as string[]).includes(stage);
/** Still in play: active, or an offer out. */
const inPlay = (group: CandidateInterviewGroup) => group.outcome.kind === 'active' || group.outcome.kind === 'offerOut';

/** The Status column's words: an active one is its stage, never "Active ·"; the column sorts by these. */
const statusText = (outcome: CandidateOutcome): string => (outcome.kind === 'active' && outcome.stage ? stageWord(outcome.stage) : outcomeText(outcome).text);

/** Where the application stands, in this table: an active one is its stage (the dot where the calendar has a colour). */
function StatusText({ outcome }: { outcome: CandidateOutcome }) {
  if (outcome.kind === 'active' && outcome.stage) return <span className="inline-flex items-center gap-1.5 text-foreground">
    {isCalendarStage(outcome.stage) && <StageDot stage={outcome.stage} />}{statusText(outcome)}
  </span>;
  const { text, tone } = outcomeText(outcome);
  return <span className={TONE_CLASS[tone]}>{text}</span>;
}

/**
 * The scorecards in one line: "1 yes · 1 no · 3 overdue · 2 owed · 1 no vote
 * · 2 not filed", zero parts left out; amber only on the overdue total. A card
 * filed with no recommendation (or one Greenhouse does not define) is "no
 * vote"; a card never filed for a closed candidate is "not filed". "No
 * scorecards due" only when nothing was filed and nothing is owed.
 */
function Tally({ votes, filed, overdue, owed, notFiled }: { votes: VoteTally; filed: number; overdue: number; owed: number; notFiled: number }) {
  const noVote = Math.max(0, filed - (votes.yes + votes.no + votes.noDecision));
  const parts = [
    ...voteTallyParts(votes),
    ...(overdue > 0 ? [{ text: `${overdue.toLocaleString()} overdue`, className: 'text-warning font-medium' }] : []),
    ...(owed > 0 ? [{ text: `${owed.toLocaleString()} owed`, className: 'text-muted-foreground' }] : []),
    ...(noVote > 0 ? [{ text: `${noVote.toLocaleString()} no vote`, className: 'text-muted-foreground' }] : []),
    ...(notFiled > 0 ? [{ text: `${notFiled.toLocaleString()} not filed`, className: 'text-muted-foreground' }] : []),
  ];
  if (!parts.length) return <p className="text-xs text-muted-foreground">No scorecards due</p>;
  return <p className="text-xs tabular-nums">{parts.map((part, index) => <React.Fragment key={part.text}>
    {index > 0 && <span className="text-muted-foreground"> · </span>}
    <span className={part.className}>{part.text}</span>
  </React.Fragment>)}</p>;
}
/** Owed cards not yet overdue, from the marks beside the names. */
const owedOf = (people: InterviewerResult[]) => people.reduce((sum, p) => sum + p.marks.filter(mark => mark.kind === 'owed' && !mark.overdue).length, 0);
/** Cards never filed for a closed candidate, from the marks beside the names. */
const notFiledOf = (people: InterviewerResult[]) => people.reduce((sum, p) => sum + p.marks.filter(mark => mark.kind === 'notFiled').length, 0);
const overdueOf = (p: InterviewerResult) => p.marks.filter(mark => mark.kind === 'owed' && mark.overdue).length;
/** A list row's "overdue" is a word among many: muted, so the tally's total is the one amber figure. */
const QUIET_OVERDUE = '[&_.text-warning]:text-muted-foreground';
/** How many names a collapsed row shows before "+n more". */
const NAMES_SHOWN = 3;

export function RoleInterviewsByCandidate({ interviews, candidateById, now, config, onOpenInterview, caption = 'Interviews for this role, by candidate', from }: Props) {
  const { mask } = useMask();
  const linesOn = useReportingLinesOn();
  // Below md the table is cards: a card draws its own chevron (the row's
  // unfold), so the name has none of its own, and the outcome is a full line
  // under the name. The landing's example also says the latest date without
  // the year.
  const compact = useCompactPresentation();
  const narrow = useIsMobile();
  const { names } = useCandidateNamesScope();
  // No choice yet: the default order, latest first; on a phone the candidates still in play first.
  const [sortChoice, setSortChoice] = useState<string | null>(null);
  const sortColumn = sortChoice ?? (narrow ? 'inPlay' : 'interviews');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const person = (name: string | null) => (name ? mask(name, 'name') : NA);
  // An interviewer by name opens their page; an unnamed one stays a dash.
  const interviewer = (p: { id: string; name: string | null }) => (p.name ? <EntityLink kind="interviewer" id={p.id} from={from}>{mask(p.name, 'name')}</EntityLink> : NA);
  const labelOf = (candidateId: string) => {
    const name = names.get(candidateId) ?? null;
    return name ? mask(candidateRowLabel(name, candidateId)) : candidateRowLabel(null, candidateId);
  };
  // A sitting recorded only by its scorecard has a day and no clock.
  const timeOf = (iv: CalendarInterview) => (iv.status === 'recorded' ? 'time not recorded' : `${clock(iv.startedAt)}${iv.endedAt ? `–${clock(iv.endedAt)}` : ''}`);

  const groups = useMemo(() => groupInterviewsByCandidate(interviews, candidateById, now, config), [interviews, candidateById, now, config]);
  const results = useMemo(() => new Map(groups.map(group => [group.candidateId, interviewerResults(group, now, config)])), [groups, now, config]);

  const sorted = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const latest = (a: CandidateInterviewGroup, b: CandidateInterviewGroup) => a.latestAt.getTime() - b.latestAt.getTime();
    const compare = (a: CandidateInterviewGroup, b: CandidateInterviewGroup): number => {
      switch (sortColumn) {
        case 'candidate': return labelOf(a.candidateId).localeCompare(labelOf(b.candidateId));
        case 'stages': return stageRank(a.furthestStage) - stageRank(b.furthestStage) || a.stages.length - b.stages.length;
        // Most overdue scorecards first when descending, then most owed, then the larger panel.
        case 'interviewers': return a.scorecards.overdue - b.scorecards.overdue || a.scorecards.owed - b.scorecards.owed || a.interviewers.length - b.interviewers.length;
        case 'outcome': return statusText(a.outcome).localeCompare(statusText(b.outcome));
        case 'inPlay': return Number(inPlay(a)) - Number(inPlay(b)) || latest(a, b);
        default: return latest(a, b) || interviewCount(a) - interviewCount(b);
      }
    };
    return [...groups].sort((a, b) => dir * compare(a, b) || latest(b, a) || a.candidateId.localeCompare(b.candidateId));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labelOf reads names and mask
  }, [groups, sortColumn, sortDirection, names, mask]);
  const { pageRows, pagination } = useTablePagination(sorted, 25, [sortColumn, sortDirection, mask]);

  // An open candidate's interviews follow its row, latest first.
  const rows = useMemo(() => pageRows.flatMap<Row>(group => [
    { kind: 'candidate', group },
    ...(expanded.has(group.candidateId) ? group.interviews.map(iv => ({ kind: 'interview' as const, group, iv })) : []),
  ]), [pageRows, expanded]);

  // The next interview booked ahead (as `upcoming` counts them), else the latest one held (an interview before a hosted
  // sitting); a candidate with neither (only cancelled, lapsed or closed slots) reads the neutral "Latest". The year only when it is not this year's.
  const day = (date: Date) => format(date, date.getFullYear() === now.getFullYear() ? 'MMM d' : 'MMM d, yyyy');
  const nextOrLast = (group: CandidateInterviewGroup) => {
    const ahead = group.interviews.filter(iv => iv.status === 'booked' && !iv.hosted && iv.startedAt > now).map(iv => iv.startedAt.getTime());
    if (ahead.length) return { word: 'Next', date: new Date(Math.min(...ahead)), ahead: true };
    // Latest first: the first one held. "Last" says it happened, so a cancelled, lapsed or closed slot never is it.
    const heldBefore = (iv: CalendarInterview) => isHeldStatus(iv.status) && iv.startedAt <= now;
    const past = group.interviews.find(iv => heldBefore(iv) && !iv.hosted) ?? group.interviews.find(heldBefore);
    return past ? { word: 'Last', date: past.startedAt, ahead: false } : { word: 'Latest', date: group.latestAt, ahead: false };
  };

  const toggle = (candidateId: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(candidateId)) next.delete(candidateId); else next.add(candidateId);
    return next;
  });

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'candidate', header: 'Candidate', sortable: true, width: '20%',
      render: row => {
        if (row.kind === 'interview') {
          const { iv } = row;
          return (
            <div className="space-y-0.5 border-l-2 border-border pl-3 md:ml-5">
              <p className="tabular-nums">{format(iv.startedAt, 'EEE MMM d, yyyy')}</p>
              <p className="text-xs text-muted-foreground tabular-nums">{timeOf(iv)}</p>
            </div>
          );
        }
        const open = expanded.has(row.group.candidateId);
        const Icon = open ? ChevronDown : ChevronRight;
        return (
          <span className="flex items-start gap-1.5">
            {!narrow && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            {/* A phone's Greenhouse link is a full 44px tall (inline padding alone left it at 41). */}
            <span className="min-w-0 font-medium"><CandidateLabel candidateId={row.group.candidateId} atsCandidateId={row.group.atsCandidateId} className={narrow && !compact ? 'inline-block min-h-11' : undefined} /></span>
          </span>
        );
      },
    },
    {
      key: 'interviews', header: 'Interviews', sortable: true, width: '17%',
      render: row => {
        if (row.kind === 'interview') return (
          <div className="space-y-0.5">
            <p>{row.iv.kit ?? CALENDAR_STAGE_LABEL[row.iv.stage]}</p>
            {row.iv.hosted && <p className="text-xs text-muted-foreground">{HOSTED_SITTING_LABEL}{/* caption-ok: state, the step expects no scorecard */}</p>}
          </div>
        );
        const { group } = row;
        // A lunch or a walk-out is not an interview: the count leaves it out, and a candidate with only those says so.
        const counted = interviewCount(group);
        const when = nextOrLast(group);
        // "Next" already names one booked ahead; a count follows only when it adds to that.
        const ahead = group.upcoming > (when.ahead ? 1 : 0);
        return (
          <div className="space-y-0.5">
            <p className="tabular-nums">{counted > 0 ? plural(counted, 'interview') : HOSTED_SITTING_LABEL}</p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {when.word} {day(when.date)}
              {ahead && (compact ? ` · ${group.upcoming.toLocaleString()} ahead` : ` · ${group.upcoming.toLocaleString()} booked ahead`)}
            </p>
          </div>
        );
      },
    },
    {
      key: 'stages', header: 'Stages', sortable: true, width: '15%',
      render: row => {
        const stages = row.kind === 'interview' ? [row.iv.stage] : row.group.stages;
        return (
          <ul className="space-y-0.5 text-xs">
            {stages.map(stage => (
              <li key={stage} className="flex items-center gap-1.5"><StageDot stage={stage} />{CALENDAR_STAGE_LABEL[stage]}</li>
            ))}
          </ul>
        );
      },
    },
    {
      key: 'interviewers', header: 'Interviewers and scorecards', sortable: true, width: '32%',
      render: row => {
        if (row.kind === 'candidate') {
          const { group } = row;
          const people = results.get(group.candidateId) ?? [];
          if (people.length === 0) return <span className="text-muted-foreground">None recorded</span>;
          // The people most behind first (overdue, then owed); the rest keep the order they first interviewed.
          const shown = people
            .map((p, index) => ({ p, index, overdue: overdueOf(p), owed: p.marks.filter(mark => mark.kind === 'owed').length }))
            .sort((a, b) => b.overdue - a.overdue || b.owed - a.owed || a.index - b.index)
            .slice(0, NAMES_SHOWN)
            .map(item => item.p);
          const more = people.length - shown.length;
          const open = expanded.has(group.candidateId);
          return (
            <div className="space-y-1">
              {/* A phone carries the tally on the card's face (the Scorecards column). */}
              {!narrow && <Tally votes={group.votes} filed={group.scorecards.filed} overdue={group.scorecards.overdue} owed={owedOf(people)} notFiled={notFiledOf(people)} />}
              <ul className="space-y-0.5 text-xs">{shown.map(p => <li key={p.id}>{interviewer(p)}<span className={QUIET_OVERDUE}><Marks marks={p.marks} /></span></li>)}</ul>
              {more > 0 && <button
                type="button"
                onClick={event => { event.stopPropagation(); toggle(group.candidateId); }}
                aria-expanded={open}
                aria-label={`${plural(more, 'more interviewer')}. ${open ? 'Hide' : 'Show'} every interview`}
                className="min-h-[44px] rounded-md text-xs text-foreground underline decoration-muted-foreground/40 underline-offset-4 hover:text-primary hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0"
              >+{more.toLocaleString()} more</button>}
            </div>
          );
        }
        // One interview: each person's result for it, after how often they have run this interview.
        // A hosted sitting shows its people alone: no practice count, card or vote.
        const { iv } = row;
        const held = isHeldStatus(iv.status) && !iv.hosted;
        const overdue = !iv.candidateClosed && differenceInHours(now, iv.endedAt ?? iv.startedAt) >= config.chaseAfterHours;
        return iv.interviewers.length === 0 ? <span className="text-muted-foreground">None recorded</span> : (
          <ul className="space-y-0.5 text-xs">
            {iv.interviewers.map(p => (
              <li key={p.id}>
                {interviewer(p)}
                {iv.kit && !iv.hosted && (p.experienced
                  ? <span className="text-muted-foreground"> · {p.kitCount}×</span>
                  : p.partial
                    ? <span className="text-muted-foreground"> · {p.kitCount}×, history incomplete</span>
                    : <span className="text-warning"> · new</span>)}
                {held && <span className={QUIET_OVERDUE}><Marks marks={[p.scorecard
                  ? { kind: 'vote', recommendation: p.scorecard.recommendation, eventId: iv.eventId }
                  : iv.candidateClosed ? { kind: 'notFiled', eventId: iv.eventId } : { kind: 'owed', overdue, eventId: iv.eventId }]} /></span>}
              </li>
            ))}
          </ul>
        );
      },
    },
    {
      key: 'outcome', header: 'Status', sortable: true, width: '16%',
      render: row => {
        if (row.kind === 'interview') {
          const { iv } = row;
          const declined = iv.status === 'booked' && !iv.hosted && iv.interviewers.some(p => p.response === 'declined');
          const scheduler = personLineProps(iv.scheduledById, linesOn);
          return (
            <div className="space-y-0.5 text-xs">
              <p className={iv.status === 'lapsed' && !iv.hosted ? 'text-warning' : iv.status === 'closed' || iv.status === 'cancelled' ? 'text-muted-foreground' : 'text-foreground'}>
                {interviewStatusLabel(iv, now)}
                {declined && <span className="text-destructive"> · interviewer declined</span>}
              </p>
              {(iv.scheduledByName || iv.rescheduleCount > 0) && (
                <p className="text-muted-foreground">
                  {iv.scheduledByName ? <>Scheduled by {scheduler[PERSON_LINE_ATTR] ? <span {...scheduler}>{person(iv.scheduledByName)}</span> : person(iv.scheduledByName)}</> : ''}
                  {iv.scheduledByName && iv.rescheduleCount > 0 ? ' · ' : ''}
                  {iv.rescheduleCount > 0 ? `rescheduled ${iv.rescheduleCount}×` : ''}
                </p>
              )}
            </div>
          );
        }
        return <StatusText outcome={row.group.outcome} />;
      },
    },
    {
      // A phone's card face: the scorecards in one line, without opening the names.
      key: 'scorecards', header: 'Scorecards', hidden: !narrow,
      render: row => {
        if (row.kind === 'candidate') {
          const people = results.get(row.group.candidateId) ?? [];
          return <Tally votes={row.group.votes} filed={row.group.scorecards.filed} overdue={row.group.scorecards.overdue} owed={owedOf(people)} notFiled={notFiledOf(people)} />;
        }
        const { iv } = row;
        if (!isHeldStatus(iv.status) || iv.hosted) return <span className="text-xs text-muted-foreground">{NA}</span>;
        const votes: VoteTally = { yes: 0, no: 0, noDecision: 0, unrecorded: 0 };
        let filed = 0;
        let overdue = 0;
        let owed = 0;
        let notFiled = 0;
        const late = !iv.candidateClosed && differenceInHours(now, iv.endedAt ?? iv.startedAt) >= config.chaseAfterHours;
        for (const p of iv.interviewers) {
          if (p.scorecard) { filed++; const vote = voteOf(p.scorecard.recommendation); if (vote) votes[vote]++; else votes.unrecorded++; }
          else if (iv.candidateClosed) notFiled++;
          else if (late) overdue++; else owed++;
        }
        return <Tally votes={votes} filed={filed} overdue={overdue} owed={owed} notFiled={notFiled} />;
      },
    },
  ];

  return (
    <DataTableV2
      columns={columns.map(c => ({ ...c, cellClass: 'align-top [overflow-wrap:anywhere]' }))}
      data={rows}
      keyExtractor={row => (row.kind === 'candidate' ? `c:${row.group.candidateId}` : `i:${row.iv.eventId}`)}
      sortColumn={sortColumn}
      sortDirection={sortDirection}
      onSort={(column, direction) => { setSortChoice(column); setSortDirection(direction); }}
      onRowClick={row => (row.kind === 'candidate' ? toggle(row.group.candidateId) : onOpenInterview(row.iv))}
      // A candidate's interviews fold out of their row, top to bottom.
      unfoldRow={row => (row.kind === 'interview' ? { step: row.group.interviews.indexOf(row.iv) } : null)}
      rowLabel={row => {
        if (row.kind === 'interview') {
          const { iv } = row;
          return `${format(iv.startedAt, 'EEE MMM d')} ${iv.status === 'recorded' ? 'time not recorded' : clock(iv.startedAt)}, ${iv.kit ?? CALENDAR_STAGE_LABEL[iv.stage]} with ${labelOf(iv.candidateId)}${iv.hosted ? `, ${HOSTED_SITTING_LABEL.toLowerCase()}` : ''}. Open the visit`;
        }
        const { group } = row;
        const open = expanded.has(group.candidateId);
        const counted = interviewCount(group);
        const when = nextOrLast(group);
        return `${labelOf(group.candidateId)}, ${counted > 0 ? plural(counted, 'interview') : HOSTED_SITTING_LABEL.toLowerCase()}, ${when.word.toLowerCase()} ${format(when.date, 'MMM d')}. ${open ? 'Hide' : 'Show'} their interviews`;
      }}
      pagination={pagination}
      density="compact"
      // The landing's example frame is narrower than the app's page: there the
      // columns wrap instead, so the table fits the frame from 768px up.
      minWidth={compact ? '40rem' : '60rem'}
      // A card carries the status under the name, a full line, so it never wraps into a narrow column, and the scorecards' tally on its face.
      mobileCards={{ titleKey: 'candidate', subtitleKey: 'outcome', primaryKeys: ['interviews', 'stages', 'scorecards'], wideKeys: ['scorecards'], disclosureLabel: 'Interviewers and scorecards', defaultSortLabel: 'Active first', mobilePageSize: 4 }}
      caption={caption}
    />
  );
}
