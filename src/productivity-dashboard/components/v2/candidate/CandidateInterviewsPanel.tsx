/**
 * One application's interviews and scorecards, as the interview calendar
 * records them and the role page's "Interviews for this role" groups them
 * (roleInterviewsService groupInterviewsByCandidate): each interview with its
 * date, stage, interviewers (each linking to their page) and, beside each
 * name, their result in the role page's words (Mark: the vote, owed, overdue
 * or not filed). The tally opens every filed scorecard, the owed count every
 * card still owed; an interview opens itself with its scorecards in the
 * shared drawer. On a phone each card shows its interviewers and results on
 * its face: this page is one application, so nothing folds away. A hosted
 * sitting (a lunch, a walk-out) shows its people and "No scorecard
 * expected": nothing owed, and nothing in the tally.
 */
import React, { useMemo, useState } from 'react';
import { differenceInHours, format } from 'date-fns';
import { CalendarDays } from 'lucide-react';
import { useEvidence } from '../evidence';
import { useMask } from '../../../contexts/DataMaskingContext';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { EntityLink } from '../common/EntityLink';
import { Marks } from '../common/InterviewerMarks';
import { CANDIDATE_PANEL_HELP } from '../../../help/pageHelp/entities';
import { evidenceSection, scorecardEvidenceRow } from '../../../services/evidenceRows';
import { CALENDAR_STAGE_LABEL, HOSTED_SITTING_LABEL, groupVisits, interviewStatusLabel, isHeldStatus, visitEvidenceRow, type CalendarConfig, type CalendarInterview } from '../../../services/interviewCalendarService';
import type { CandidateInterviewGroup, FiledScorecard } from '../../../services/roleInterviewsService';
import type { EvidenceSectionSpec } from '../../../types/evidence';
import { clock } from '../interview-calendar/calendarFormat';
import { voteTallyParts } from '../role-page/RoleInterviewsByCandidate';
import { CANDIDATE_PAGE_FROM } from './candidateWords';

export interface CandidateInterviewsState {
  /** The calendar is still being built. */
  building: boolean;
  error: string | null;
  /** The earliest week the calendar keeps; null until it is built. */
  from: Date | null;
  config: CalendarConfig | null;
  /** This application's interviews, on the page's clock. */
  interviews: CalendarInterview[];
  group: CandidateInterviewGroup | null;
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

function scorecardRows(cards: FiledScorecard[], now: Date) {
  return cards.map(({ iv, interviewer }) => scorecardEvidenceRow({
    candidateId: iv.candidateId,
    atsCandidateId: iv.atsCandidateId,
    reqId: iv.reqId,
    reqNumber: iv.reqNumber,
    reqTitle: iv.reqTitle,
    recruiterName: iv.recruiterName,
    hiringManagerName: iv.hiringManagerName,
    stageLabel: CALENDAR_STAGE_LABEL[iv.stage],
    kit: iv.kit,
    startedAt: iv.startedAt,
    endedAt: iv.endedAt,
    statusLabel: interviewStatusLabel(iv, now),
    interviewerName: interviewer.name,
    submittedAt: interviewer.scorecard.submittedAt,
    recommendation: interviewer.scorecard.recommendation,
    // A recorded sitting has a day, not a time: the drawer prints no clock.
    dateOnly: iv.status === 'recorded' && !iv.endedAt,
  }));
}

export function CandidateInterviewsPanel({ state, now }: { state: CandidateInterviewsState; now: Date }) {
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'when', direction: 'desc' });
  const { group, config } = state;
  const person = (name: string | null) => (name ? mask(name, 'name') : 'Unknown interviewer');
  const timeOf = (iv: CalendarInterview) => (iv.status === 'recorded' ? 'time not recorded' : `${clock(iv.startedAt)}${iv.endedAt ? `–${clock(iv.endedAt)}` : ''}`);

  const sorted = useMemo(() => {
    const direction = sort.direction === 'asc' ? 1 : -1;
    const text = (iv: CalendarInterview) => (sort.column === 'interview' ? iv.kit || CALENDAR_STAGE_LABEL[iv.stage] : interviewStatusLabel(iv, now));
    return [...state.interviews].sort((a, b) => (sort.column === 'when'
      ? direction * (a.startedAt.getTime() - b.startedAt.getTime())
      : direction * text(a).localeCompare(text(b))) || b.startedAt.getTime() - a.startedAt.getTime() || a.eventId.localeCompare(b.eventId));
  }, [state.interviews, sort, now]);

  // A hosted sitting (a lunch) carries no scorecards: a card filed on it anyway is no vote, as on the calendar.
  const filedOn = (iv: CalendarInterview): FiledScorecard[] => (group && !iv.hosted ? group.filedScorecards.filter(card => card.iv.eventId === iv.eventId) : []);
  const openInterview = (iv: CalendarInterview) => {
    const visit = groupVisits([iv])[0];
    const cards = filedOn(iv);
    const sections: EvidenceSectionSpec[] = [evidenceSection('interview', 'Interview', [visitEvidenceRow(visit, now)], 'When', 'interview')];
    if (cards.length) sections.push(evidenceSection('scorecards', 'Scorecards in', scorecardRows(cards, now), 'Filed on', 'scorecard'));
    openEvidence({
      title: `${iv.kit || CALENDAR_STAGE_LABEL[iv.stage]} · ${format(iv.startedAt, 'MMM d, yyyy')}`,
      description: 'The interview as the calendar records it, and each scorecard filed for it with the overall recommendation Greenhouse recorded.',
      sections,
    });
  };
  // Every card the count says is owed (not filed, once closed): one per interviewer on a held interview with no card from them. A hosted sitting owes none.
  const owedCards = useMemo(() => state.interviews.flatMap(iv => (isHeldStatus(iv.status) && !iv.hosted ? iv.interviewers.filter(p => !p.scorecard).map(p => ({ iv, p })) : [])), [state.interviews]);
  const openOwed = () => {
    if (!group) return;
    const closed = group.candidateClosed;
    const { overdue } = group.scorecards;
    // One row per card: the interview, with the one interviewer who has not filed.
    const rows = owedCards.map(({ iv, p }) => visitEvidenceRow(groupVisits([{ ...iv, interviewers: [p] }])[0], now));
    openEvidence({
      title: closed ? 'Scorecards not filed' : 'Scorecards owed',
      description: closed
        ? `${plural(rows.length, 'scorecard')} never filed on this application's held interviews, one row per interviewer. The application has closed, so none is chased.`
        : `${plural(rows.length, 'scorecard')} still owed on this application's held interviews, one row per interviewer who has not filed${overdue > 0 && config ? `; ${overdue.toLocaleString()} overdue, ${config.chaseAfterHours} hours or more since the interview ended` : ''}.`,
      sections: [evidenceSection('owed', closed ? 'Not filed' : 'Owed', rows, 'When', 'interview')],
    });
  };
  const openScorecards = () => {
    if (!group) return;
    const tally = voteTallyParts(group.votes).map(part => part.text).join(', ');
    openEvidence({
      title: 'Scorecards in',
      description: `${plural(group.scorecards.filed, 'scorecard')} filed on this application's interviews, with each interviewer's overall recommendation as Greenhouse recorded it${tally ? ` (${tally})` : ''}. "None recorded" means the scorecard was filed with no recommendation.`,
      sections: [evidenceSection('scorecards', 'Scorecards in', scorecardRows(group.filedScorecards, now), 'Filed on', 'scorecard')],
    });
  };

  const columns: DataTableColumn<CalendarInterview>[] = [
    {
      key: 'when', header: 'When', sortable: true, width: '20%',
      render: iv => (
        <div className="space-y-0.5">
          <p className="tabular-nums">{format(iv.startedAt, 'EEE MMM d, yyyy')}</p>
          <p className="text-xs tabular-nums text-muted-foreground">{timeOf(iv)}</p>
        </div>
      ),
    },
    {
      key: 'interview', header: 'Interview', sortable: true, width: '22%',
      render: iv => (
        <div className="space-y-0.5">
          <p>{iv.kit || CALENDAR_STAGE_LABEL[iv.stage]}</p>
          {iv.kit && <p className="text-xs text-muted-foreground">{CALENDAR_STAGE_LABEL[iv.stage]}</p>}
          {iv.hosted && <p className="text-xs text-muted-foreground">{HOSTED_SITTING_LABEL}{/* caption-ok: state, the step expects no scorecard */}</p>}
        </div>
      ),
    },
    {
      key: 'panel', header: 'Interviewers and scorecards', width: '36%',
      render: iv => {
        if (iv.interviewers.length === 0) return <span className="text-muted-foreground">None recorded</span>;
        // A hosted sitting shows its people alone: nothing is owed on it.
        const held = isHeldStatus(iv.status) && !iv.hosted;
        // The role page's rule and words: owed until filed, overdue once the interview is chaseAfterHours past on a candidate still in play.
        const overdue = !iv.candidateClosed && !!config && differenceInHours(now, iv.endedAt ?? iv.startedAt) >= config.chaseAfterHours;
        return (
          <ul className="space-y-0.5 text-sm">
            {iv.interviewers.map(p => (
              <li key={p.id}>
                <EntityLink kind="interviewer" id={p.id} from={CANDIDATE_PAGE_FROM}>{person(p.name)}</EntityLink>
                {held && <Marks marks={[p.scorecard
                  ? { kind: 'vote', recommendation: p.scorecard.recommendation, eventId: iv.eventId }
                  : iv.candidateClosed ? { kind: 'notFiled', eventId: iv.eventId } : { kind: 'owed', overdue, eventId: iv.eventId }]} />}
              </li>
            ))}
          </ul>
        );
      },
    },
    {
      key: 'status', header: 'Status', sortable: true, width: '22%',
      render: iv => <span className={iv.status === 'lapsed' && !iv.hosted ? 'text-warning' : iv.status === 'closed' || iv.status === 'cancelled' ? 'text-muted-foreground' : 'text-foreground'}>{interviewStatusLabel(iv, now)}</span>,
    },
  ];

  const tally = group ? voteTallyParts(group.votes) : [];
  const COUNT_BUTTON = 'inline-flex min-h-[44px] items-center gap-x-1 rounded-md px-1 tabular-nums outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0';
  const owedWords = (owed: number, overdue: number): string => {
    if (group?.candidateClosed) return `${owed.toLocaleString()} not filed`;
    // Overdue is a part of owed: when every owed card is overdue, one number says it.
    if (overdue === owed) return `${overdue.toLocaleString()} overdue`;
    return `${owed.toLocaleString()} owed${overdue > 0 ? ` (${overdue.toLocaleString()} overdue)` : ''}`;
  };
  const badge = group && group.scorecards.filed + group.scorecards.owed > 0 ? (
    <span className="inline-flex flex-wrap items-center gap-x-2 text-xs">
      {group.scorecards.filed > 0 ? (
        <button
          type="button"
          onClick={openScorecards}
          aria-label={`${plural(group.scorecards.filed, 'scorecard')} in${tally.length ? `: ${tally.map(part => part.text).join(', ')}` : ''}. Open each scorecard`}
          className={COUNT_BUTTON}
        >
          <span>{group.scorecards.filed.toLocaleString()} in</span>
          {tally.map(part => (
            <React.Fragment key={part.text}>
              <span aria-hidden="true" className="text-muted-foreground">·</span>
              <span className={part.className}>{part.text}</span>
            </React.Fragment>
          ))}
        </button>
      ) : <span className="tabular-nums">0 in</span>}
      {group.scorecards.owed > 0 && (
        <button
          type="button"
          onClick={openOwed}
          aria-label={`${plural(group.scorecards.owed, 'scorecard')} ${group.candidateClosed ? 'not filed' : `owed${group.scorecards.overdue > 0 ? `, ${group.scorecards.overdue.toLocaleString()} overdue` : ''}`}. Open each one`}
          className={`${COUNT_BUTTON} ${group.scorecards.overdue > 0 ? 'text-warning' : 'text-muted-foreground'}`}
        >
          {owedWords(group.scorecards.owed, group.scorecards.overdue)}
        </button>
      )}
    </span>
  ) : undefined;

  return (
    <section className="glass-panel p-4" aria-label="Interviews and scorecards">
      <SectionHeaderV2 title="Interviews and scorecards" help={CANDIDATE_PANEL_HELP.interviews} badge={badge} />
      {state.building && !state.interviews.length ? (
        <div aria-busy="true"><TableSkeletonV2 rows={3} /></div>
      ) : state.error ? (
        <EmptyStateV2 size="sm" tone="danger" title={state.error} />
      ) : state.interviews.length === 0 ? (
        <EmptyStateV2
          size="sm"
          icon={CalendarDays}
          title="No interviews on the calendar for this application"
          description={state.from ? `The interview calendar keeps interviews from ${format(state.from, 'MMM d, yyyy')} on, and everything booked ahead.` : undefined}
        />
      ) : (
        <DataTableV2
          columns={columns.map(column => ({ ...column, cellClass: 'align-top [overflow-wrap:anywhere]' }))}
          data={sorted}
          keyExtractor={iv => iv.eventId}
          sortColumn={sort.column}
          sortDirection={sort.direction}
          onSort={(column, direction) => setSort({ column, direction })}
          onRowClick={openInterview}
          rowLabel={iv => `${format(iv.startedAt, 'EEE MMM d')}, ${iv.kit || CALENDAR_STAGE_LABEL[iv.stage]}${iv.hosted ? `, ${HOSTED_SITTING_LABEL.toLowerCase()}` : ''}. Open the interview and its scorecards`}
          density="compact"
          // One application: the status rides the title row and who interviewed, with each result, is on the card's face.
          mobileCards={{ titleKey: 'when', badgeKey: 'status', primaryKeys: ['interview', 'panel'], wideKeys: ['interview', 'panel'], mobilePageSize: 10 }}
          caption="Interviews and scorecards"
        />
      )}
    </section>
  );
}

export default CandidateInterviewsPanel;
