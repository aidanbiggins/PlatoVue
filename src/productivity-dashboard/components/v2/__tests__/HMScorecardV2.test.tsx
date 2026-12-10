// HM scorecard: an unknown req age renders as an em dash, never "0d".
//
// Regression cover. HMReqRollup.reqAgeDays used to be a non-nullable number
// that buildReqFacts set to 0 whenever the requisition had no opened_at, so a
// req with no open date rendered "0d" in the Age column — indistinguishable
// from a req opened today. It is now `number | null`; null renders "—" and
// sorts last in both directions.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { HMScorecardV2 } from '../HMScorecardV2';
import { HMDecisionBucket, StallReasonCode } from '../../../types/hmTypes';
import type { HMReqRollup } from '../../../types/hmTypes';
import { HIRING_MANAGERS_PAGE_HELP } from '../../../help/pageHelp';

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));


// AnimatedEntry observes the viewport; jsdom has no IntersectionObserver.
class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(window, 'IntersectionObserver', {
  writable: true,
  value: MockIntersectionObserver,
});

Object.defineProperty(global, 'IntersectionObserver', {
  writable: true,
  value: MockIntersectionObserver,
});

const EMPTY_BUCKETS: Record<HMDecisionBucket, number> = {
  [HMDecisionBucket.OTHER]: 0,
  [HMDecisionBucket.HM_REVIEW]: 0,
  [HMDecisionBucket.HM_INTERVIEW_DECISION]: 0,
  [HMDecisionBucket.HM_FEEDBACK]: 0,
  [HMDecisionBucket.HM_FINAL_DECISION]: 0,
  [HMDecisionBucket.OFFER_DECISION]: 0,
  [HMDecisionBucket.DONE]: 0,
};

function rollup(reqId: string, reqAgeDays: number | null): HMReqRollup {
  return {
    reqId,
    reqNumber: reqId,
    reqTitle: `Role ${reqId}`,
    hmUserId: 'hm_1',
    hmName: 'HM One',
    function: 'Engineering',
    level: 'IC3',
    location: 'Eugene',
    recruiterId: 'rec_1',
    recruiterName: 'Rec One',
    reqAgeDays,
    lastMovementDate: null,
    daysSinceLastMovement: 3,
    pipelineDepth: 5,
    candidatesByBucket: { ...EMPTY_BUCKETS },
    riskFlags: [],
    primaryStallReason: {
      code: StallReasonCode.NONE,
      explanation: 'Progressing',
      evidence: 'Req is progressing normally',
      priority: 3,
    },
    forecast: null,
  } as HMReqRollup;
}

function ageCellsInOrder(): string[] {
  const ageColumn = screen.getAllByRole('columnheader').findIndex(header => header.textContent?.includes('Days open'));
  return screen
    .getAllByRole('row')
    .slice(1) // drop the header row
    .map(row => within(row).getAllByRole('cell')[ageColumn].textContent?.trim() ?? '');
}

function renderScorecard(rollups: HMReqRollup[]) {
  return render(
    <HMScorecardV2 reqRollups={rollups} selectedHmUserIds={new Set<string>()} />
  );
}

describe('HMScorecardV2 age column', () => {
  it('renders an em dash, not "0d", when the req age is unknown', () => {
    renderScorecard([rollup('R_NO_OPEN', null)]);

    expect(ageCellsInOrder()).toEqual(['—']);
    expect(screen.queryByText('0d')).toBeNull();
  });

  it('still renders a real age when it is known', () => {
    renderScorecard([rollup('R_YOUNG', 12), rollup('R_OLD', 200)]);

    expect(ageCellsInOrder()).toContain('12d');
    expect(ageCellsInOrder()).toContain('200d');
  });

  it('renders a genuine 0-day-old req as "0d" and an unknown one as "—"', () => {
    renderScorecard([rollup('R_TODAY', 0), rollup('R_NO_OPEN', null)]);

    const cells = ageCellsInOrder();
    expect(cells).toContain('0d');
    expect(cells).toContain('—');
  });

  it('sorts unknown ages last in both directions', () => {
    renderScorecard([
      rollup('R_NO_OPEN', null),
      rollup('R_OLD', 200),
      rollup('R_YOUNG', 12),
    ]);

    const ageHeader = screen.getByRole('columnheader', { name: /^Days open,/ });

    // First click: descending.
    fireEvent.click(ageHeader);
    expect(ageCellsInOrder()).toEqual(['200d', '12d', '—']);

    // Second click: ascending. The unknown still sorts last.
    fireEvent.click(ageHeader);
    expect(ageCellsInOrder()).toEqual(['12d', '200d', '—']);
  });
});

describe('HMScorecardV2 unknown values sort last', () => {
  function cellsIn(header: RegExp): string[] {
    const col = screen.getAllByRole('columnheader').findIndex(h => header.test(h.textContent ?? ''));
    return screen.getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell')[col].textContent?.trim() ?? '');
  }

  it('puts a req with no movement date last in both directions', () => {
    renderScorecard([
      { ...rollup('R_NONE', 30), daysSinceLastMovement: null },
      { ...rollup('R_SLOW', 30), daysSinceLastMovement: 40 },
      { ...rollup('R_FAST', 30), daysSinceLastMovement: 2 },
    ]);
    // Default sort is No movement, descending.
    expect(cellsIn(/^No movement/)).toEqual(['40d', '2d', '—']);
    fireEvent.click(screen.getByRole('columnheader', { name: /^No movement,/ }));
    expect(cellsIn(/^No movement/)).toEqual(['2d', '40d', '—']);
  });

  it('puts a req with no estimated fill last in both directions', () => {
    const withForecast = (id: string, likelyDate: string | null) =>
      ({ ...rollup(id, 30), forecast: likelyDate ? { likelyDate: new Date(likelyDate) } : null } as unknown as HMReqRollup);
    renderScorecard([
      withForecast('R_NONE', null),
      withForecast('R_LATE', '2026-12-01T12:00:00Z'),
      withForecast('R_SOON', '2026-10-15T12:00:00Z'),
    ]);
    const header = screen.getByRole('columnheader', { name: /^Estimated fill,/ });
    fireEvent.click(header);
    const first = cellsIn(/^Estimated fill/);
    expect(first[2]).toBe('—');
    fireEvent.click(header);
    const second = cellsIn(/^Estimated fill/);
    expect(second[2]).toBe('—');
    expect(second.slice(0, 2)).toEqual([...first.slice(0, 2)].reverse());
  });
});

it('separates role health from fully named decision stages without losing feedback or other candidates', () => {
  renderScorecard([rollup('R_ONE', 12)]);
  expect(screen.getAllByRole('columnheader')).toHaveLength(6);
  expect(screen.getByRole('columnheader', { name: /^Estimated fill,/ })).not.toBeNull();
  // How to read the estimate is in the page's help, not under the switch.
  expect(screen.queryByText(/rough planning date/)).toBeNull();
  expect(HIRING_MANAGERS_PAGE_HELP.whatYouSee).toContain('estimated fill is a rough planning date, not a commitment');
  fireEvent.click(screen.getByRole('button', { name: 'Decision stages', exact: true }));
  for (const label of ['Resume review', 'Interview decision', 'Feedback due', 'Final decision', 'Offer decision', 'Other stages']) {
    expect(screen.getByRole('columnheader', { name: new RegExp(`^${label},`) })).not.toBeNull();
  }
  expect(screen.queryByRole('columnheader', { name: /^Estimated fill,/ })).toBeNull();
  expect(screen.getByRole('columnheader', { name: /^Active candidates,/ }).getAttribute('aria-sort')).toBe('descending');
  fireEvent.click(screen.getByRole('button', { name: 'Role health', exact: true }));
  expect(screen.getByRole('columnheader', { name: /^No movement,/ }).getAttribute('aria-sort')).toBe('descending');
});

it('keeps requisition context visible and does not truncate names or split estimate dates', () => {
  const entry = rollup('R_LONG', 12);
  entry.reqTitle = 'Senior Embedded Software Engineer, Platform';
  entry.forecast = { likelyDate: new Date('2026-10-04T12:00:00Z') } as HMReqRollup['forecast'];
  renderScorecard([entry]);
  expect(screen.getByText(entry.reqTitle).className).not.toContain('truncate');
  expect(screen.getByRole('columnheader', { name: /^Requisition,/ }).className).toContain('sticky left-0');
  expect(screen.getByText('Oct 4, 2026').className).toContain('whitespace-nowrap');
  expect(screen.getByText('Hiring manager: HM One')).not.toBeNull();
});

it('pages large scorecards while searching all records, not just the visible page', () => {
  renderScorecard(Array.from({ length: 61 }, (_, index) => rollup(`R_${index}`, index)));
  expect(screen.getAllByRole('row')).toHaveLength(26);
  expect(screen.getByText('1–25 of 61')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(screen.getByText('26–50 of 61')).not.toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search requisitions' }), { target: { value: 'Role R_60' } });
  expect(screen.getAllByRole('row')).toHaveLength(2);
  expect(screen.getByText('Role R_60')).not.toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search requisitions' }), { target: { value: '' } });
  expect(screen.getByText('1–25 of 61')).not.toBeNull();
});
