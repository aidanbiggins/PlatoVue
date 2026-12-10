/**
 * The interview calendar, as the app draws it: the week board from 768px,
 * the day's agenda below it, the "Needs a look" chips above both, and the
 * app's visit drawer behind every block (its links out left off). The week
 * is this one from Wednesday on, and last week on Monday and Tuesday, when
 * this week's interviews are mostly still ahead (demoDataset's board week).
 */
import React, { useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { addDays, addWeeks, format, isSameDay } from 'date-fns';
import { WeekBoard } from '../../../productivity-dashboard/components/v2/interview-calendar/WeekBoard';
import { DayTimeline } from '../../../productivity-dashboard/components/v2/interview-calendar/DayTimeline';
import { InterviewDetailDrawer } from '../../../productivity-dashboard/components/v2/interview-calendar/InterviewDetailDrawer';
import { CandidateNamesScope } from '../../../productivity-dashboard/components/v2/common/CandidateLabel';
import { LabelTitle } from '../../../productivity-dashboard/components/v2/HeadingsV2';
import { useEvidence } from '../../../productivity-dashboard/components/v2/evidence/EvidenceProvider';
import { useIsMobile } from '../../../productivity-dashboard/hooks/useIsMobile';
import { CALENDAR_STAGES, visitEvidenceRow, visitFlags, weekDays, type CalendarVisit } from '../../../productivity-dashboard/services/interviewCalendarService';
import { LandingDemoProvider, useDemoModel } from './LandingDemoProvider';
import { Reveal } from './Reveal';
import type { DemoModel } from './demoModel';

function Calendar({ model }: { model: DemoModel }) {
  const { openEvidence } = useEvidence();
  const narrow = useIsMobile(768);
  const { now } = model;
  const cal = model.calendar();
  const { config } = cal.data;
  const [selected, setSelected] = useState<CalendarVisit | null>(null);
  const allDays = weekDays(cal.weekStart);
  const days = allDays.filter((d, i) => i < 5 || cal.week.some(iv => isSameDay(iv.startedAt, d)));
  // The day the agenda opens on: today, else the last working day with interviews.
  const busiest = [...days].reverse().find(d => d <= now && cal.visits.some(v => isSameDay(v.day, d))) ?? days[0];
  const [day, setDay] = useState<Date>(() => (days.some(d => isSameDay(d, now)) && cal.visits.some(v => isSameDay(v.day, now)) ? days.find(d => isSameDay(d, now))! : busiest));
  const candidateIds = useMemo(() => [...new Set(cal.week.map(iv => iv.candidateId))], [cal.week]);

  const openRows = (title: string, description: string, rows: CalendarVisit[]) => openEvidence({
    title,
    subtitle: 'Interview calendar',
    description,
    sections: [{ key: 'interviews', label: title, dateHeader: 'When', shape: 'interview', rows: rows.map(v => visitEvidenceRow(v, now)) }],
  });
  const flagged = (pick: (f: ReturnType<typeof visitFlags>) => number) => cal.visits.filter(v => pick(visitFlags(v, now, config)) > 0);
  const attention = [
    { key: 'scorecards', label: 'Scorecards overdue', rows: flagged(f => f.overdueScorecards), description: `Interviews with feedback still missing ${config.chaseAfterHours}+ hours after the interview ended. Only people still in the running.` },
    { key: 'inexperienced', label: 'No experienced interviewer', rows: flagged(f => f.inexperienced), description: 'Interviews where no one on the panel has run that interview often.' },
    { key: 'declined', label: 'Invite declined', rows: flagged(f => f.declined), description: 'Booked interviews where an interviewer declined the invite.' },
  ].filter(item => item.rows.length > 0);

  return (
    <CandidateNamesScope candidateIds={candidateIds} notice={false}>
      <div className="space-y-4">
        <p className="text-sm font-semibold text-foreground">
          {now >= cal.weekStart && now < addWeeks(cal.weekStart, 1) ? 'This week' : 'Last week'}
          <span className="font-normal text-muted-foreground"> · {format(cal.weekStart, 'MMM d')} – {format(addDays(cal.weekStart, 4), 'MMM d')}</span>
        </p>
        {/* Wraps on a phone rather than scrolling: every chip is read whole. */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="shrink-0 whitespace-nowrap text-muted-foreground">Needs a look:</span>
          {attention.length === 0 ? <span className="text-muted-foreground">nothing this week</span> : attention.map(item => (
            <button
              key={item.key}
              type="button"
              onClick={() => openRows(item.label, item.description, item.rows)}
              className="inline-flex shrink-0 whitespace-nowrap min-h-[44px] md:min-h-[32px] items-center gap-1.5 rounded-full border border-warning/40 bg-warning/10 px-3 text-xs font-medium text-foreground hover:bg-warning/20 focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
            >
              {item.label}
              <span className="tabular-nums">{item.rows.length}</span>
            </button>
          ))}
        </div>
        {narrow ? (
          <>
            {/* The week's days side by side, all in view at 360px: the day on
                one line, how many candidates under it. */}
            <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }} role="group" aria-label="Day">
              {days.map(d => {
                const n = new Set(cal.visits.filter(v => isSameDay(v.day, d)).map(v => v.first.candidateId)).size;
                const selectedDay = isSameDay(d, day);
                return (
                  <button
                    key={d.toISOString()}
                    type="button"
                    aria-pressed={selectedDay}
                    onClick={() => setDay(d)}
                    className={`flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg border px-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 ${selectedDay ? 'border-primary/60 bg-primary/10 text-foreground' : 'border-border bg-card text-muted-foreground hover:bg-muted/40 hover:text-foreground'}`}
                  >
                    <span className="whitespace-nowrap font-medium">{format(d, 'EEE d')}{isSameDay(d, now) && <span className="sr-only">, today</span>}</span>
                    <span className="inline-flex items-center gap-1 tabular-nums" aria-hidden="true"><Users className="h-3 w-3" />{n}</span>
                    <span className="sr-only">{n} {n === 1 ? 'candidate' : 'candidates'}</span>
                  </button>
                );
              })}
            </div>
            <LabelTitle>{format(day, 'EEEE, MMM d')}</LabelTitle>
            {/* A busy day runs long on a phone: its first interviews, and the rest one tap away. */}
            <Reveal key={day.toISOString()} height={440} label="Show the whole day">
              <DayTimeline day={day} visits={cal.visits.filter(v => isSameDay(v.day, day))} now={now} config={config} onOpenVisit={setSelected} />
            </Reveal>
          </>
        ) : (
          <WeekBoard
            days={days}
            stages={CALENDAR_STAGES}
            visits={cal.visits}
            prior={cal.prior}
            next={cal.next}
            weekStart={cal.weekStart}
            now={now}
            config={config}
            onOpenVisit={setSelected}
            onOpenDay={d => openRows(format(d, 'EEEE, MMM d'), `Candidates interviewed on ${format(d, 'EEEE, MMM d')}, one row per candidate per stage.`, cal.visits.filter(v => isSameDay(v.day, d)))}
            onOpenRows={openRows}
          />
        )}
      </div>
      <InterviewDetailDrawer visit={selected} now={now} config={config} historyNote={null} onClose={() => setSelected(null)} />
    </CandidateNamesScope>
  );
}

export default function InterviewsDemo() {
  const model = useDemoModel();
  return <LandingDemoProvider model={model}><Calendar model={model} /></LandingDemoProvider>;
}
