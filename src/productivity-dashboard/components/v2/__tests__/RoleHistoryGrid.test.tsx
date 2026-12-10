import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { RoleHistoryGrid, heldMarksText } from '../RoleHistoryGrid';
import { heldVerdictOf, type HeldVerdict } from '../../../services/panelScorecards';
import { PIPELINE_REVIEW_COLUMNS, type PipelineReviewHeldVerdicts, type PipelineReviewWeek } from '../../../services/pipelineReviewService';

const NOV_2 = new Date(2026, 10, 2);
const NOV_9 = new Date(2026, 10, 9);

function week(weekStart: Date, counts: Partial<PipelineReviewWeek> = {}): PipelineReviewWeek {
  const zeros = Object.fromEntries(PIPELINE_REVIEW_COLUMNS.map(column => [column.key, 0])) as Record<string, number>;
  return { ...zeros, weekStart, partial: false, ...counts } as PipelineReviewWeek;
}

type Seat = Parameters<typeof heldVerdictOf>[0][number];
const vote = (recommendation: string): Seat => ({ state: 'vote', recommendation });
const owed: Seat = { state: 'owed', recommendation: null };
const verdict = (...seats: Seat[]): HeldVerdict => heldVerdictOf(seats);
const held = (weekStart: Date, panels: HeldVerdict[] | null, rest: Partial<PipelineReviewHeldVerdicts> = {}): PipelineReviewHeldVerdicts => ({ weekStart, screens: [], hmScreens: [], panels, ...rest });

const cellOf = (column: string, container: HTMLElement) => [...container.querySelectorAll<HTMLButtonElement>(`[data-history-cell="${column}"]`)];
const marksIn = (cell: HTMLElement) => [...cell.querySelectorAll<HTMLElement>('[data-verdict]')];

describe('RoleHistoryGrid held marks', () => {
  it('draws one mark per interview the Held cell counts', () => {
    const weeks = [week(NOV_2, { panels: 3, screens: 2 }), week(NOV_9, { panels: 1 })];
    const verdicts = [
      held(NOV_2, [verdict(vote('yes'), vote('strong_yes')), verdict(vote('no')), verdict(owed)], { screens: [verdict(vote('yes')), verdict(vote('definitely_not'))] }),
      held(NOV_9, [verdict(vote('yes'), vote('yes'), vote('yes'), owed)]),
    ];
    const { container } = render(<RoleHistoryGrid weeks={weeks} verdicts={verdicts} onCell={jest.fn()} />);
    const panels = cellOf('panels', container);
    expect(panels.map(cell => marksIn(cell).length)).toEqual(panels.map(cell => Number(cell.firstChild?.textContent)));
    expect(panels.map(cell => marksIn(cell).length)).toEqual([3, 1]);
    expect(marksIn(cellOf('screens', container)[0])).toHaveLength(2);
    // Entered lines carry no marks.
    expect(container.querySelectorAll('[data-history-cell="panelsEntered"] [data-held-marks]')).toHaveLength(0);
  });

  it('reads mixed votes as warning, never success', () => {
    const { container } = render(<RoleHistoryGrid
      weeks={[week(NOV_2, { panels: 1 })]}
      verdicts={[held(NOV_2, [verdict(vote('yes'), vote('no'))])]}
      onCell={jest.fn()}
    />);
    const [mark] = marksIn(cellOf('panels', container)[0]);
    expect(mark.dataset.verdict).toBe('mixed');
    expect(mark.className).toContain('bg-warning');
    expect(mark.className).not.toMatch(/success/);
  });

  it('shows waiting, muted and outlined, when no scorecard is filed', () => {
    const { container } = render(<RoleHistoryGrid
      weeks={[week(NOV_2, { panels: 1 })]}
      verdicts={[held(NOV_2, [verdict(owed, owed)])]}
      onCell={jest.fn()}
    />);
    const [mark] = marksIn(cellOf('panels', container)[0]);
    expect(mark.dataset.verdict).toBe('waiting');
    expect(mark.dataset.complete).toBe('false');
    expect(mark.className).toContain('ring-muted-foreground');
    expect(mark.className).not.toMatch(/success|destructive|warning/);
  });

  it('outlines a yes in its own colour while a card is still owed, and fills it once all are in', () => {
    const { container } = render(<RoleHistoryGrid
      weeks={[week(NOV_2, { panels: 2 })]}
      verdicts={[held(NOV_2, [verdict(vote('yes'), owed), verdict(vote('yes'), vote('yes'))])]}
      onCell={jest.fn()}
    />);
    const marks = marksIn(cellOf('panels', container)[0]);
    expect(marks.map(mark => [mark.dataset.complete, /ring-success/.test(mark.className), /bg-success/.test(mark.className)]))
      .toEqual([['true', false, true], ['false', true, false]]);
  });

  it('says the panel in the cell label, never "passed", and keeps the cell opening its rows', () => {
    const onCell = jest.fn();
    render(<RoleHistoryGrid
      weeks={[week(NOV_2, { panels: 1 })]}
      verdicts={[held(NOV_2, [verdict(vote('yes'), vote('yes'), vote('yes'), owed)])]}
      onCell={onCell}
    />);
    const cell = screen.getByRole('button', { name: 'Onsite, held: 1 in the week of Nov 2. Panel 3 yes, 1 owed. Open the rows' });
    fireEvent.click(cell);
    expect(onCell).toHaveBeenCalledWith(expect.objectContaining({ weekStart: NOV_2 }), 'panels');
    expect(document.body.textContent).not.toMatch(/pass/i);
  });

  it('shows the legend only when a mark is drawn', () => {
    const { rerender } = render(<RoleHistoryGrid weeks={[week(NOV_2, { panels: 1 })]} verdicts={[held(NOV_2, [verdict(vote('no'))])]} onCell={jest.fn()} />);
    const legend = screen.getByRole('list', { name: 'Held interview marks' });
    // Only the kinds drawn: one no.
    expect(legend.textContent).toBe('No');
    rerender(<RoleHistoryGrid weeks={[week(NOV_2, { panels: 1 })]} onCell={jest.fn()} />);
    expect(screen.queryByRole('list', { name: 'Held interview marks' })).toBeNull();
  });

  it('draws nothing when the verdicts do not match the count, and keeps the old label without verdicts', () => {
    const { container, rerender } = render(<RoleHistoryGrid
      weeks={[week(NOV_2, { panels: 2 })]}
      verdicts={[held(NOV_2, [verdict(vote('yes'))])]}
      onCell={jest.fn()}
    />);
    expect(container.querySelector('[data-held-marks]')).toBeNull();
    rerender(<RoleHistoryGrid weeks={[week(NOV_2, { panels: 2 })]} onCell={jest.fn()} />);
    expect(container.querySelector('[data-held-marks]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Onsite, held: 2 in the week of Nov 2. Open the rows' })).toBeTruthy();
  });
});

describe('heldMarksText', () => {
  it('names a mixed panel and several interviews by verdict', () => {
    expect(heldMarksText([verdict(vote('yes'), vote('no'))])).toBe('Panel mixed, 1 yes, 1 no');
    expect(heldMarksText([verdict(vote('no')), verdict(vote('yes')), verdict(owed), verdict(vote('yes'), owed)]))
      .toBe('4 interviews: 2 yes, 1 no, 1 waiting on scorecards; scorecards still owed on 2');
    expect(heldMarksText([verdict()])).toBe('No interviewer recorded on the panel');
  });
});
