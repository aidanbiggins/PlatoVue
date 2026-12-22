/**
 * Every stage one application entered, with the date and the days to its
 * next move (services/candidateStoryService buildCandidateTimeline). The
 * table is the application's own record, so its rows open nothing more.
 * Dates that cannot both be true are named above it and left off. The stage
 * an open application is in now has no next move yet: when it is the stage,
 * and the day, the header counts from, its days read as the header's count
 * so far; otherwise the cell stays a dash.
 */
import React, { useMemo, useState } from 'react';
import { isSameDay } from 'date-fns';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { Notice } from '../../common/controls';
import { NA } from '../format';
import { stageWord } from '../stageWords';
import { CANDIDATE_PANEL_HELP } from '../../../help/pageHelp/entities';
import type { CandidateTimeline, StoryStep } from '../../../services/candidateStoryService';
import { dayCount, dayText } from './candidateWords';

/** The stage an open application is in now, and the header's day count in it (from the recorded move it is dated by). */
export interface CurrentStay {
  stage: string;
  at: Date | null;
  days: number | null;
}

interface Row {
  key: string;
  order: number;
  step: StoryStep;
  /** The header's count for the stage it is in now, on that stage's row; null on every other row. */
  soFar: number | null;
}

export function CandidateTimelinePanel({ timeline, current = null }: { timeline: CandidateTimeline; current?: CurrentStay | null }) {
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'at', direction: 'asc' });
  const rows = useMemo<Row[]>(() => {
    // The latest dated step (dated steps come first, in time order), when it is
    // the stage the header counts and was entered on the day it counts from.
    const dated = timeline.steps.filter(step => step.at);
    const latest = dated.length ? dated[dated.length - 1] : null;
    const running = latest && latest.days === null && current && current.days !== null && current.at && latest.stage === current.stage && isSameDay(latest.at as Date, current.at)
      ? latest : null;
    return timeline.steps.map((step, order) => ({
      key: `${step.stage}:${step.at ? step.at.getTime() : 'undated'}:${order}`,
      order,
      step,
      soFar: step === running && current ? current.days : null,
    }));
  }, [timeline.steps, current]);
  const sorted = useMemo(() => {
    const direction = sort.direction === 'asc' ? 1 : -1;
    const value = ({ step, order, soFar }: Row): number | string | null => (
      sort.column === 'stage' ? stageWord(step.stage)
        : sort.column === 'days' ? step.days ?? soFar
        : step.at ? order : null
    );
    return [...rows].sort((a, b) => {
      const first = value(a);
      const second = value(b);
      // Undated rows and rows with no day count sort last, both ways.
      if (first === null || second === null) return first === second ? a.order - b.order : first === null ? 1 : -1;
      const order = typeof first === 'number' && typeof second === 'number' ? first - second : String(first).localeCompare(String(second));
      return order * direction || a.order - b.order;
    });
  }, [rows, sort]);

  const columns: DataTableColumn<Row>[] = [
    { key: 'stage', header: 'Stage', sortable: true, width: '30%', render: ({ step }) => <span className="text-sm font-medium text-foreground">{stageWord(step.stage)}{step.undone && <span className="block text-xs font-normal text-muted-foreground">Moved back, no offer sent</span>}</span> },
    {
      key: 'at', header: 'Entered', sortable: true, width: '40%',
      render: ({ step }) => (step.at
        ? <span className="tabular-nums">{dayText(step.at)}</span>
        : <span className="text-muted-foreground">{NA} {step.leftOut.length ? 'left off: dates out of order' : 'date not recorded'}</span>),
    },
    {
      key: 'days', header: 'Days in stage', sortable: true, width: '30%', align: 'right',
      render: ({ step, soFar }) => (step.days !== null
        ? <span className="tabular-nums">{dayCount(step.days)}</span>
        : soFar !== null
          ? <span className="tabular-nums">{dayCount(soFar)} so far</span>
          : <span className="text-muted-foreground">{NA}</span>),
    },
  ];

  return (
    <section className="glass-panel p-4" aria-label="Timeline">
      <SectionHeaderV2 title="Timeline" help={CANDIDATE_PANEL_HELP.timeline} />
      {timeline.flags.length > 0 && (
        <Notice tone="warning" compact className="mb-3">Dates out of order: {timeline.flags.map(flag => flag.label).join('; ')}.</Notice>
      )}
      {rows.length === 0 ? (
        <EmptyStateV2 size="sm" title="No stage moves recorded" />
      ) : (
        <DataTableV2
          columns={columns}
          data={sorted}
          keyExtractor={row => row.key}
          sortColumn={sort.column}
          sortDirection={sort.direction}
          onSort={(column, direction) => setSort({ column, direction })}
          noEvidence="These rows are the application's own stage moves"
          density="compact"
          mobileCards={{ titleKey: 'stage', primaryKeys: ['at', 'days'], mobilePageSize: 20 }}
          caption="Timeline: every stage the application entered"
        />
      )}
    </section>
  );
}

export default CandidateTimelinePanel;
