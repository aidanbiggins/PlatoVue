// The Hires panel's headline and its table: one number that opens its rows,
// a like-for-like comparison, and a keyboard route to every period.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { HiresTrendV2, hiresAxisCap, hiresAxisTicks } from '../HiresTrendV2';
import { buildHiringOutcomes } from '../../../services/hiringOutcomesService';
import type { Candidate, Requisition } from '../../../types/entities';
import { CandidateDisposition, CanonicalStage } from '../../../types/entities';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const at = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h);
function cand(o: Partial<Candidate> & { candidate_id: string }): Candidate {
  return { req_id: 'R1', name: null, source: 'Other', applied_at: at(2026, 1, 1), first_contacted_at: null, current_stage: CanonicalStage.APPLIED, current_stage_entered_at: null,
    disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}
const hire = (id: string, when: Date) => cand({ candidate_id: id, hired_at: when, offer_accepted_at: when, is_hire: true, disposition: CandidateDisposition.Hired });
const today = at(2026, 9, 21, 12);
const range = { startDate: at(2026, 9, 1), endDate: at(2026, 9, 21, 23) };
const rows = [hire('a', at(2026, 9, 3)), hire('b', at(2026, 9, 15)), hire('aug1', at(2026, 8, 5)), hire('aug2', at(2026, 8, 20)), hire('old', at(2025, 1, 10))];
const outcomes = buildHiringOutcomes({ candidates: rows, historicalCandidates: rows, perOffer: [], dateRange: range, requestedPeriod: 'week', basis: 'accepted', ledgerStatus: 'ready', today });

describe('HiresTrendV2 headline', () => {
  it('shows the one number with its basis and range, compares like for like, and opens its rows', () => {
    const onTotalClick = jest.fn();
    render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} onTotalClick={onTotalClick} onPeriodClick={jest.fn()} />);
    expect(screen.getByText('Hired · offers accepted')).toBeTruthy();
    const headline = screen.getByTestId('hires-headline');
    expect(headline.textContent).toBe('2');
    // Sep 1–21 is 21 days; the prior 21 days are Aug 11–31, holding aug2 only.
    const comparison = screen.getByTestId('hires-comparison');
    expect(within(comparison).getByText('1 more than the 1 in Aug 11 – Aug 31, same days elapsed').className).toContain('sr-only');
    expect(within(comparison).getByText('+1')).toBeTruthy();
    expect(within(comparison).getByText('vs 1 in Aug 11 – Aug 31, same days elapsed')).toBeTruthy();
    // A complete history is the ordinary state: no badge says so.
    expect(screen.queryByText('History complete')).toBeNull();
    fireEvent.click(headline);
    expect(onTotalClick).toHaveBeenCalledTimes(1);
  });

  it('offers the periods as a sortable table whose rows open the same drawer as the bars', () => {
    const onPeriodClick = jest.fn();
    render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} onPeriodClick={onPeriodClick} />);
    fireEvent.click(screen.getByRole('button', { name: /show as table/i }));
    const table = screen.getByRole('table');
    const headers = within(table).getAllByRole('columnheader').map(h => h.textContent);
    expect(headers.join(' ')).toContain('Week');
    expect(headers.join(' ')).toContain('Hired');
    const rowsInTable = within(table).getAllByRole('row').slice(1);
    expect(rowsInTable.length).toBe(outcomes.trend.buckets.length);
    fireEvent.click(rowsInTable[0]);
    expect(onPeriodClick).toHaveBeenCalledWith(expect.objectContaining({ periodStart: outcomes.trend.buckets[0].periodStart }));
  });

  it('says when the history is still loading or incomplete beside the number', () => {
    const { rerender } = render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="loading" />);
    expect(screen.getByText('History loading')).toBeTruthy();
    const onRetry = jest.fn();
    rerender(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="error" onRetryHistory={onRetry} />);
    const badge = screen.getByText('History incomplete');
    // Retry sits beside the badge it clears, not under the caption.
    const retry = within(badge.parentElement!).getByRole('button', { name: 'Retry' });
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('puts how a hire is dated in the panel\'s help, not over the chart, and the method in a footnote under it', () => {
    render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} />);
    expect(screen.queryByText(/Dated by when they were marked hired/)).toBeNull();
    // Sep 1–21 starts inside the week of Aug 31, so that week is cut short.
    expect(screen.getByTestId('hires-footnote').textContent).toContain('Striped bars are weeks the date range cuts short');
  });

  it('keeps the method behind "How this chart counts" and only the expected-hires line in the open', () => {
    const withPending = buildHiringOutcomes({
      candidates: [...rows, cand({ candidate_id: 'p1', offer_extended_at: at(2026, 9, 18) })],
      historicalCandidates: rows,
      perOffer: [{ candidateId: 'p1', rate: 0.5, sampleSize: 10, dimension: 'overall' }] as never,
      dateRange: range, requestedPeriod: 'week', basis: 'accepted', ledgerStatus: 'ready', today,
    });
    render(<HiresTrendV2 outcomes={withPending} requestedPeriod="week" onPeriodChange={jest.fn()} />);
    const toggle = screen.getByRole('button', { name: 'How this chart counts' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // The one line left in the open is the expected-hires sum.
    expect(screen.getByTestId('hires-expected').textContent).toMatch(/^Expected: 1 pending offer ≈ 0\.5 hires/);
    expect(screen.getByTestId('hires-expected').textContent).not.toContain('Striped bars');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('hires-footnote').textContent).toContain('Striped bars');
  });

  it('draws each legend layer\'s state: a filled swatch and a hint on, an outlined one and a struck label off', () => {
    localStorage.removeItem('cc-hires-layers');
    render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="ready" />);
    const average = screen.getByTestId('hires-average');
    expect(average.getAttribute('title')).toBe('Click to hide the average line');
    expect(average.querySelector('span[style*="solid"], span[style*="dashed"]')).toBeTruthy();
    fireEvent.click(average);
    expect(average.getAttribute('title')).toBe('Click to show the average line');
    expect(average.querySelector('span[style*="dotted"]')).toBeTruthy();
    expect(average.lastElementChild?.className).toContain('line-through');
    localStorage.removeItem('cc-hires-layers');
  });

  it('colors the bars by exempt status or level when asked, with each group\'s share of the range', () => {
    const reqs: Record<string, Requisition> = {
      a: { level: 'P3 - Band C', raw_data: { custom_fields: { exempt_status: 'Exempt' } } } as unknown as Requisition,
      b: { level: 'S1 - I', raw_data: { custom_fields: { exempt_status: 'Non-Exempt' } } } as unknown as Requisition,
    };
    const { rerender } = render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} />);
    // No requisition lookup: nothing to color by, so no control.
    expect(screen.queryByRole('group', { name: 'Color bars by' })).toBeNull();
    rerender(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} requisitionOfHire={id => reqs[id]} />);
    expect(screen.getByText('Hired')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Exempt status' }));
    expect(screen.getByTestId('hires-split-exempt').textContent).toBe('Exempt 1 (50%)');
    expect(screen.getByTestId('hires-split-non-exempt').textContent).toBe('Non-exempt 1 (50%)');
    fireEvent.click(screen.getByRole('button', { name: 'Level' }));
    expect(screen.getByTestId('hires-split-P').textContent).toBe('P levels 1 (50%)');
    expect(screen.getByTestId('hires-split-S').textContent).toBe('S levels 1 (50%)');
    expect(screen.queryByTestId('hires-split-M')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hires' }));
    expect(screen.getByText('Hired')).toBeTruthy();
  });

  it('names the filter in the title, and stays plain when unfiltered', () => {
    const { rerender } = render(<HiresTrendV2 outcomes={outcomes} scopeLabel="Odile Whitfield & team" requestedPeriod="week" onPeriodChange={jest.fn()} />);
    expect(screen.getByText('Hires · Odile Whitfield & team')).toBeTruthy();
    rerender(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} />);
    expect(screen.getByText('Hires')).toBeTruthy();
  });
});

describe('hiresAxisCap', () => {
  it('scales the axis to hires when one period of expected hires would flatten the rest', () => {
    // Busiest week 10 hires; one week stacks 78 expected on 2 hired.
    expect(hiresAxisCap([{ hires: 5, expected: null }, { hires: 10, expected: null }, { hires: 2, expected: 78 }])).toBe(15);
  });

  it('leaves the axis alone when every bar fits, or when nothing is hired yet', () => {
    expect(hiresAxisCap([{ hires: 10, expected: 2 }, { hires: 4, expected: null }])).toBeNull();
    expect(hiresAxisCap([{ hires: 0, expected: 3 }])).toBeNull();
  });

  it('claims no cap when rounding the top up clears every bar', () => {
    // 1.25 x 10 = 12.5 rounds to 15, above the tallest stack (13): nothing is cut.
    expect(hiresAxisCap([{ hires: 10, expected: 3 }])).toBeNull();
  });
});

describe('hiresAxisTicks', () => {
  it('ends on the cap in whole, even steps, four to six ticks where the cap allows', () => {
    expect(hiresAxisTicks(25)).toEqual([0, 5, 10, 15, 20, 25]);
    expect(hiresAxisTicks(15)).toEqual([0, 5, 10, 15]);
    expect(hiresAxisTicks(10)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(hiresAxisTicks(6)).toEqual([0, 2, 4, 6]);
    for (const cap of [2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30, 35, 40, 45, 50]) {
      const t = hiresAxisTicks(cap);
      expect(t[0]).toBe(0);
      expect(t[t.length - 1]).toBe(cap);
      expect(t.every(Number.isInteger)).toBe(true);
    }
  });

  it('a prime cap keeps whole steps and drops the one crowding the cap', () => {
    expect(hiresAxisTicks(7)).toEqual([0, 2, 4, 7]);
  });
});

describe('HiresTrendV2 unknown states', () => {
  const empty = buildHiringOutcomes({ candidates: [], historicalCandidates: [], perOffer: [], dateRange: range, requestedPeriod: 'week', basis: 'accepted', ledgerStatus: 'error', today });

  it('shows the total as unknown, not 0, while nothing is loaded and the history is not in; the button stays (disabled when the read failed)', () => {
    const onTotalClick = jest.fn();
    const { rerender } = render(<HiresTrendV2 outcomes={empty} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="error" onTotalClick={onTotalClick} />);
    const headline = screen.getByTestId('hires-headline');
    expect(headline.textContent).toBe('—');
    expect(headline.tagName).toBe('BUTTON');
    // The read failed and no hire is loaded: no rows to show, so it cannot be pressed.
    expect((headline as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(headline);
    expect(onTotalClick).not.toHaveBeenCalled();
    rerender(<HiresTrendV2 outcomes={empty} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="loading" onTotalClick={onTotalClick} />);
    expect(screen.getByTestId('hires-headline').textContent).toBe('—');
    fireEvent.click(screen.getByTestId('hires-headline'));
    expect(onTotalClick).toHaveBeenCalledTimes(1);
    // With the whole history in, an empty range is a real 0.
    rerender(<HiresTrendV2 outcomes={empty} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="ready" onTotalClick={onTotalClick} />);
    expect(screen.getByTestId('hires-headline').textContent).toBe('0');
  });

  it('writes Expected as unknown in the table on a period with no pending offers', () => {
    render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} onPeriodClick={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /show as table/i }));
    const firstRow = within(screen.getByRole('table')).getAllByRole('row')[1];
    const cells = within(firstRow).getAllByRole('cell');
    expect(cells[cells.length - 1].textContent).toBe('—');
  });

  it('labels the chart as a group, so the focusable chart inside it is announced', () => {
    render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} />);
    expect(screen.getByRole('group', { name: /^Hires per week/ })).toBeTruthy();
  });
});

describe('HiresTrendV2 pace lines', () => {
  it('names the average and the trend of the complete weeks, and draws neither on an incomplete history', () => {
    // Sep 1–21: weeks of Aug 31 (cut: starts Sep 1), Sep 7, Sep 14 (complete) and Sep 21 (under way).
    const { rerender } = render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="ready" />);
    expect(screen.getByTestId('hires-average').textContent).toBe('Average 0.5 a week, over 2 complete weeks');
    // Two complete weeks are too few for a trend.
    expect(screen.queryByTestId('hires-trend')).toBeNull();
    rerender(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="error" />);
    expect(screen.queryByTestId('hires-average')).toBeNull();
  });
  it('adds an Open reqs line on its own axis, a table column and the hold caveat, only when reqs are given', () => {
    const req = (id: string, opened: Date | null, closed: Date | null) => ({ req_id: id, opened_at: opened, closed_at: closed, status: closed ? 'Closed' : 'Open' }) as unknown as Requisition;
    // Open through the range: r1 since August, r2 closed Sep 10, r3 has no opening date.
    const reqs = [req('r1', at(2026, 8, 1), null), req('r2', at(2026, 8, 1), at(2026, 9, 10)), req('r3', null, null)];
    const { rerender } = render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} />);
    expect(screen.queryByTestId('hires-open-reqs')).toBeNull();
    rerender(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} requisitions={reqs} />);
    expect(screen.getByTestId('hires-open-reqs').textContent).toBe('Open reqs (right axis)');
    const note = screen.getByTestId('hires-footnote').textContent ?? '';
    expect(note).toContain('a paused role counts as open');
    expect(note).toContain('1 req has no dates to place and is left out');
    fireEvent.click(screen.getByRole('button', { name: /show as table/i }));
    const table = screen.getByRole('table');
    const headers = within(table).getAllByRole('columnheader').map(h => h.textContent ?? '');
    const col = headers.findIndex(h => h.includes('Open reqs'));
    expect(col).toBeGreaterThan(0);
    const counts = within(table).getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell')[col].textContent);
    // Weeks ending before Sep 10 hold both reqs; later weeks only r1.
    expect(counts[0]).toBe('2');
    expect(counts[counts.length - 1]).toBe('1');
  });
  it('adds Openings opened bars beside the hires, counting each opening on its own date, with a table column and its own toggle', () => {
    localStorage.removeItem('cc-hires-layers');
    // r1 opened in August and was reopened Sep 16 (a second opening); r2 has two openings on Sep 2; r3 came from a file (no opening records).
    const reqs = [
      { req_id: 'r1', opened_at: at(2026, 8, 1), closed_at: null, status: 'Open', raw_data: { openings: [{ id: 1, opened_at: at(2026, 8, 1).toISOString() }, { id: 2, opened_at: at(2026, 9, 16).toISOString() }] } },
      { req_id: 'r2', opened_at: at(2026, 9, 2), closed_at: null, status: 'Open', raw_data: { openings: [{ id: 3, opened_at: at(2026, 9, 2).toISOString() }, { id: 4, opened_at: at(2026, 9, 2).toISOString() }] } },
      { req_id: 'r3', opened_at: at(2026, 9, 9), closed_at: null, status: 'Open' },
    ] as unknown as Requisition[];
    render(<HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="ready" requisitions={reqs} />);
    expect(screen.getByTestId('hires-openings').textContent).toBe('Openings opened');
    const note = screen.getByTestId('hires-footnote').textContent ?? '';
    expect(note).toContain('reopening a req adds only the opening it opened, never a second req');
    expect(note).toContain('1 req has no opening records and counts once');
    fireEvent.click(screen.getByRole('button', { name: /show as table/i }));
    const table = screen.getByRole('table');
    const headers = within(table).getAllByRole('columnheader').map(h => h.textContent ?? '');
    const col = headers.findIndex(h => h.includes('Openings opened'));
    expect(col).toBeGreaterThan(0);
    const counts = within(table).getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell')[col].textContent);
    // Weeks in order: Sep 1-6 holds r2's two openings, Sep 7-13 r3, Sep 14-20 r1's reopening; none after.
    expect(counts.slice(0, 3)).toEqual(['2', '1', '1']);
    fireEvent.click(screen.getByTestId('hires-openings'));
    expect(screen.getByTestId('hires-openings').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('hires-footnote').textContent).not.toContain('Openings opened counts');
    localStorage.removeItem('cc-hires-layers');
  });
  it('switches the average and open reqs lines off from the legend, keeps them listed, and remembers the choice', () => {
    localStorage.removeItem('cc-hires-layers');
    const reqs = [{ req_id: 'r1', opened_at: at(2026, 8, 1), closed_at: null, status: 'Open' } as unknown as Requisition];
    const view = () => <HiresTrendV2 outcomes={outcomes} requestedPeriod="week" onPeriodChange={jest.fn()} historyStatus="ready" requisitions={reqs} />;
    const { unmount } = render(view());
    const figure = () => screen.getByRole('group', { name: /^Hires per week/ });
    const average = screen.getByTestId('hires-average');
    expect(average.getAttribute('aria-pressed')).toBe('true');
    expect(figure().getAttribute('aria-label')).toContain('averaging 0.5 a week');
    fireEvent.click(average);
    expect(average.getAttribute('aria-pressed')).toBe('false');
    expect(average.textContent).toBe('Average 0.5 a week, over 2 complete weeks');
    expect(figure().getAttribute('aria-label')).not.toContain('averaging');
    fireEvent.click(screen.getByTestId('hires-open-reqs'));
    expect(screen.getByTestId('hires-footnote').textContent).not.toContain('Open reqs (right axis)');
    unmount();
    render(view());
    expect(screen.getByTestId('hires-average').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('hires-open-reqs').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByTestId('hires-average'));
    expect(screen.getByTestId('hires-average').getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(localStorage.getItem('cc-hires-layers') ?? '{}')).toEqual({ average: true, trend: true, openReqs: false, openings: true });
    localStorage.removeItem('cc-hires-layers');
  });
});
