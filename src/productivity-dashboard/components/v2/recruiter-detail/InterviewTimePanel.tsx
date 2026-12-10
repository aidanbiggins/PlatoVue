/**
 * Time on screens and onsites for one recruiter: the screen load the
 * capacity model observed (screens a week, screen hours a week), then the
 * Productivity report's recent weeks for them (screens, HM screens, full
 * loops held). Every figure opens the interviews it counted; a figure the
 * data cannot give shows a dash with its reason. Where these numbers come
 * from is in interviewTime.ts and behind the panel's "?".
 */
import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { KPICardV2, type KPICardLine } from '../KPICardV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { InAppLink } from '../common/InAppLink';
import { NA } from '../format';
import { RECRUITER_PANEL_HELP } from '../../../help/pageHelp';
import type { HeldMeasure } from '../../../types/recruiterProductivityTypes';
import { WEEK_MEASURES, type InterviewWeek, type ScreenLoadRead } from './interviewTime';

/** Column headers, as Productivity names the measures. */
export const WEEK_MEASURE_LABEL: Record<HeldMeasure, string> = {
  screens: 'Screens',
  hm_screens: 'HM screens',
  full_loops: 'Full loops',
};

/** The week's name in the table: this week, or the Monday it starts on (and its days when the data window cut it). */
export function weekLabel(week: Pick<InterviewWeek, 'start' | 'daysCounted' | 'current'>): string {
  if (week.current) return 'This week';
  const name = `Week of ${format(new Date(week.start), 'MMM d')}`;
  return week.daysCounted < 7 ? `${name} · ${week.daysCounted}d` : name;
}

const hours = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}h`;
const CELL_LINK = '-my-3 min-w-[44px] tabular-nums md:my-0 md:min-w-0';

export interface InterviewTimePanelProps {
  screenLoad: ScreenLoadRead;
  /** Null when there are no recent weeks for this recruiter; `weeksReason` says why. */
  weeks: InterviewWeek[] | null;
  weeksReason: string;
  /** The team's median person (teamScreenLoadOf), or null with no one else to compare with. */
  team: { screensPerWeek: number; hoursPerWeek: number; people: number } | null;
  onOpenScreens: () => void;
  onOpenWeek: (week: InterviewWeek, measure?: HeldMeasure) => void;
}

/** "Team median: 9", a figure per person: the people are listed on Capacity, not as candidate rows. */
function teamLine(text: string, people: number): KPICardLine[] {
  return [{ key: 'team', label: 'Team median:', parts: [{ text, noEvidence: `The middle of ${people.toLocaleString()} recruiters' own figures; Capacity lists each recruiter's.` }] }];
}

export function InterviewTimePanel({ screenLoad, weeks, weeksReason, team, onOpenScreens, onOpenWeek }: InterviewTimePanelProps) {
  const [sort, setSort] = useState<{ column: string | null; direction: SortDirection }>({ column: null, direction: 'desc' });
  const load = screenLoad.load;
  const rows = useMemo(() => {
    const list = weeks ?? [];
    const column = sort.column;
    if (!column || column === 'week') return sort.direction === 'asc' && column ? [...list].reverse() : list;
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = a.cells[column as HeldMeasure]?.count ?? null;
      const y = b.cells[column as HeldMeasure]?.count ?? null;
      if (x === null || y === null) return x === y ? b.start - a.start : x === null ? 1 : -1;
      return (x - y) * dir || b.start - a.start;
    });
  }, [weeks, sort]);

  const columns: DataTableColumn<InterviewWeek>[] = [
    { key: 'week', header: 'Week', sortable: true, width: '34%', render: week => <span className="text-sm font-medium text-foreground">{weekLabel(week)}</span> },
    ...WEEK_MEASURES.map((measure): DataTableColumn<InterviewWeek> => ({
      key: measure,
      header: WEEK_MEASURE_LABEL[measure],
      sortable: true,
      align: 'right',
      render: week => {
        const cell = week.cells[measure];
        if (!cell) return <span className="text-muted-foreground" title={`The data records no ${WEEK_MEASURE_LABEL[measure].toLowerCase()} interviews`}>{NA}</span>;
        if (cell.count === 0) return <span className="tabular-nums text-muted-foreground">0</span>;
        return (
          <InAppLink className={CELL_LINK} aria-label={`${WEEK_MEASURE_LABEL[measure]}, ${weekLabel(week)}: ${cell.count}. Show them.`} onClick={(event) => { event.stopPropagation(); onOpenWeek(week, measure); }}>
            {cell.count.toLocaleString()}
          </InAppLink>
        );
      },
    })),
  ];

  return (
    <section className="glass-panel p-4" aria-label="Time on screens and onsites">
      <SectionHeaderV2 title="Time on screens and onsites" help={RECRUITER_PANEL_HELP.screenTime} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {load ? (
          <KPICardV2
            label="Screens a week"
            helpText={RECRUITER_PANEL_HELP.screensAWeek}
            value={load.screensPerWeek.toLocaleString()}
            subtitle={`Median of ${load.windowWeeks} full weeks`} // caption-ok: scope, the last full weeks, not the date range
            onClick={onOpenScreens}
            lines={team ? teamLine(team.screensPerWeek.toLocaleString(undefined, { maximumFractionDigits: 1 }), team.people) : undefined}
          />
        ) : (
          <KPICardV2 label="Screens a week" helpText={RECRUITER_PANEL_HELP.screensAWeek} value={NA} subtitle={screenLoad.reason} noEvidence={screenLoad.reason} /> // caption-ok: the reason for the dash
        )}
        {load ? (
          <KPICardV2
            label="Screen hours a week"
            helpText={RECRUITER_PANEL_HELP.screenHours}
            value={hours(load.hoursPerWeek)}
            subtitle={(load.estimatedHoursPerWeek ?? 0) > 0 ? `${hours(load.estimatedHoursPerWeek ?? 0)} estimated` : undefined} // caption-ok: a figure, the estimated part of the hours
            onClick={onOpenScreens}
            lines={team ? teamLine(hours(team.hoursPerWeek), team.people) : undefined}
          />
        ) : (
          <KPICardV2 label="Screen hours a week" helpText={RECRUITER_PANEL_HELP.screenHours} value={NA} subtitle={screenLoad.reason} noEvidence={screenLoad.reason} /> // caption-ok: the reason for the dash
        )}
      </div>
      <div className="mt-4">
        <DataTableV2
          columns={columns}
          data={rows}
          keyExtractor={week => String(week.start)}
          sortColumn={sort.column ?? undefined}
          sortDirection={sort.direction}
          onSort={(column, direction) => setSort({ column, direction })}
          onRowClick={week => onOpenWeek(week)}
          rowLabel={week => `${weekLabel(week)}: interviews held`}
          density="compact"
          caption="Interviews held by week"
          emptyState={<span className="text-sm text-muted-foreground">{weeksReason}</span>} // caption-ok: the reason the weeks are empty
          mobileCards={{ titleKey: 'week', primaryKeys: [...WEEK_MEASURES] }}
        />
      </div>
    </section>
  );
}
