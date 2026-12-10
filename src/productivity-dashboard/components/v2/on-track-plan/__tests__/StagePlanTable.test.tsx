/**
 * StagePlanTable contract: the one stage table.
 * Columns: Stage | Now | Need (75% plan) | Gap | Need-by | Owner | Status.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { StagePlanTable, STAGE_OWNER_TYPE, gapOf, needOf, bindingMilestoneStage } from '../StagePlanTable';
import type { BackwardPlanMilestone } from '../../../../types/onTrackPlanTypes';
import type { HiringWaterfall } from '../../../../types/waterfallTypes';

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: {
        candidates: [],
        requisitions: [],
        users: [
          { user_id: 'rec1', name: 'Rae Recruiter' },
          { user_id: 'gone', name: 'Gone Person', recruiter_status: 'disabled' },
          { user_id: 'hm1', name: 'Hana Manager' },
        ],
      },
    },
  }),
}));

// Names go through the mask: this one tags them so a test can tell.
jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => `masked(${value})`, isMasked: true }),
}));

const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: () => {} }),
}));

const milestones: BackwardPlanMilestone[] = [
  {
    stage: 'Applicants', requiredP50: 20, requiredP75: 24,
    milestoneDateP50: null, milestoneDateP75: new Date(Date.UTC(2026, 10, 2)), current: 25, gap: 5,
    currentCandidateIds: ['a1'],
  },
  {
    stage: 'Screen', requiredP50: 10, requiredP75: 12,
    milestoneDateP50: null, milestoneDateP75: new Date(Date.UTC(2026, 10, 9)), current: 3, gap: -7,
    currentCandidateIds: ['s1', 's2', 's3'],
  },
  {
    stage: 'HM Screen', requiredP50: 5, requiredP75: 6,
    milestoneDateP50: null, milestoneDateP75: null, current: 6, gap: 1,
  },
  {
    stage: 'Onsite', requiredP50: 3, requiredP75: 4,
    milestoneDateP50: null, milestoneDateP75: null, current: 1, gap: -2,
  },
  {
    stage: 'Offer', requiredP50: null, requiredP75: null,
    milestoneDateP50: null, milestoneDateP75: null, current: 0, gap: null,
  },
];

const waterfall = {
  stages: [
    { stage: 'SCREEN', stageStatus: 'tight' },
    { stage: 'ONSITE', stageStatus: 'breaks' },
    { stage: 'OFFER', stageStatus: 'ok' },
  ],
  provenance: { cohortKey: 'ENG/L4', sampleSize: 12, capacitySources: {}, notes: [] },
} as unknown as HiringWaterfall;

function renderTable(extra: Partial<React.ComponentProps<typeof StagePlanTable>> = {}) {
  return render(
    <StagePlanTable
      milestones={milestones}
      totalCandidates={252}
      activeCandidates={35}
      recruiterId="rec1"
      hmId="hm1"
      {...extra}
    />,
  );
}

const bodyRows = () => screen.getAllByRole('row').slice(1);

describe('StagePlanTable', () => {
  beforeEach(() => mockOpenEvidence.mockClear());

  test('has the seven columns, all sortable headers', () => {
    renderTable();
    for (const header of ['Stage', 'Now', 'Need (75% plan)', 'Gap', 'Need-by', 'Owner', 'Status']) {
      expect(screen.getByRole('columnheader', { name: new RegExp(header.replace(/[()]/g, '\\$&'), 'i') })).toBeTruthy();
    }
  });

  test('rows are the funnel in order and the headline splits total and active', () => {
    renderTable();
    expect(bodyRows().map(r => within(r).getAllByRole('cell')[0].textContent)).toEqual([
      'Applicants', 'Screen', 'HM Screen', 'Onsite', 'Offer',
    ]);
    expect(screen.getByText(/252 candidates/)).toBeTruthy();
    expect(screen.getByText(/35 active/)).toBeTruthy();
  });

  test('Need is the 75% plan and Gap is Now minus it, not the kernel 50% gap', () => {
    expect(needOf(milestones[1])).toBe(12);
    expect(gapOf(milestones[1])).toBe(-9); // 3 - 12, not the kernel's -7
    renderTable();
    const screenRow = bodyRows()[1];
    expect(screenRow.textContent).toContain('12');
    expect(screenRow.textContent).toContain('-9');
    expect(screenRow.textContent).not.toContain('-7');
    expect(bodyRows()[0].textContent).toContain('+1'); // 25 - 24
  });

  test('Need-by is the 75% milestone date, a dash when unknown', () => {
    renderTable();
    expect(bodyRows()[1].textContent).toContain('Nov 9, 2026');
    expect(bodyRows()[2].textContent).toContain('—');
  });

  test('a stage with no achievable target shows the dash and no status, never a zero', () => {
    renderTable();
    const offer = bodyRows()[4];
    expect(gapOf(milestones[4])).toBeNull();
    expect(within(offer).queryByText(/Short by|Covered/)).toBeNull();
    const cells = within(offer).getAllByRole('cell').map(c => c.textContent);
    // Need, Gap, Need-by and Status are all the dash.
    expect(cells.filter(t => t === '—').length).toBeGreaterThanOrEqual(3);
  });

  test('status reads the gap: Short by N, or Covered', () => {
    renderTable();
    expect(within(bodyRows()[1]).getByText('Short by 9')).toBeTruthy();
    expect(within(bodyRows()[0]).getByText('Covered')).toBeTruthy();
    // HM Screen: 6 - 6 = 0 is covered, not short.
    expect(within(bodyRows()[2]).getByText('Covered')).toBeTruthy();
  });

  test('owners: masked names for recruiter and HM, the panel for onsite; departed users are not named', () => {
    expect(STAGE_OWNER_TYPE).toEqual({
      Applicants: 'recruiter', Screen: 'recruiter', 'HM Screen': 'hm', Onsite: 'panel', Offer: 'recruiter',
    });
    renderTable();
    expect(bodyRows()[1].textContent).toContain('masked(Rae Recruiter)');
    expect(bodyRows()[2].textContent).toContain('masked(Hana Manager)');
    expect(bodyRows()[3].textContent).toContain('Interview panel');
    expect(document.body.textContent).not.toContain('Rae Recruiter)Rae');
  });

  test('a departed recruiter is not named; the role stands in', () => {
    renderTable({ recruiterId: 'gone' });
    expect(document.body.textContent).not.toContain('Gone Person');
    expect(bodyRows()[1].textContent).toContain('Recruiter');
  });

  test('the primary constraint stage carries a Binding badge', () => {
    expect(bindingMilestoneStage('HM_SCREEN')).toBe('HM Screen');
    expect(bindingMilestoneStage('APPLIED')).toBe('Applicants');
    expect(bindingMilestoneStage(undefined)).toBeNull();
    renderTable({ bindingStageKey: 'HM_SCREEN' });
    expect(within(bodyRows()[2]).getByText('Binding')).toBeTruthy();
    expect(screen.getAllByText('Binding')).toHaveLength(1);
  });

  test('the waterfall capacity read is a separate chip, labelled capacity, only when tight or over', () => {
    renderTable({ waterfall });
    expect(within(bodyRows()[1]).getByText('Capacity tight')).toBeTruthy();
    expect(within(bodyRows()[3]).getByText('Over capacity')).toBeTruthy();
    expect(within(bodyRows()[4]).queryByText(/capacity/i)).toBeNull();
    expect(screen.getByTestId('stage-plan-provenance').textContent).toContain('ENG/L4');
  });

  test('a row opens the Now candidates, and says what Need and Gap are measured against', () => {
    renderTable();
    fireEvent.click(bodyRows()[1]);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const payload = mockOpenEvidence.mock.calls[0][0];
    expect(payload.title).toBe('Stage plan · Screen');
    expect(payload.description).toContain('(3)');
    expect(payload.description).toContain('Need is 12');
    expect(payload.description).toContain('Gap is Now minus Need: -9');
    expect(payload.sections).toHaveLength(1);
    expect(payload.note).toBeUndefined();
  });

  test('a plan built without candidate ids says its rows cannot be shown', () => {
    renderTable();
    fireEvent.click(bodyRows()[2]);
    expect(mockOpenEvidence.mock.calls[0][0].note).toMatch(/cannot be shown/);
  });

  test('a stage with no target explains that in its evidence', () => {
    renderTable();
    fireEvent.click(bodyRows()[4]);
    expect(mockOpenEvidence.mock.calls[0][0].description).toContain('no achievable target');
  });

  test('sorting by Gap puts the widest shortfall first', () => {
    renderTable();
    const gapHeader = () => screen.getByRole('columnheader', { name: /^Gap/i });
    fireEvent.click(gapHeader());
    const order = () => bodyRows().map(r => within(r).getAllByRole('cell')[0].textContent);
    // One click, then two: the two directions are mirror images, and the
    // unknown stage (no Need, so no Gap) sorts last in both.
    const first = order();
    fireEvent.click(gapHeader());
    const second = order();
    expect(first[4]).toBe('Offer');
    expect(second[4]).toBe('Offer');
    expect([first[0], second[0]].sort()).toEqual(['Applicants', 'Screen']);
  });

  test('Onsite includes the active Final candidates, and opens them', () => {
    renderTable({ finalIdsInOnsite: ['c-1'] });
    const line = screen.getByTestId('final-in-onsite');
    expect(line.textContent).toBe('Onsite includes 1 active candidate in Final');
    fireEvent.click(line);
    const payload = mockOpenEvidence.mock.calls[0][0];
    expect(payload.title).toBe('Stage plan · Final');
    expect(payload.description).toContain('The plan counts them in its Onsite row.');
  });

  test('no Final line when no active candidate is in Final', () => {
    renderTable({ finalIdsInOnsite: [] });
    expect(screen.queryByTestId('final-in-onsite')).toBeNull();
  });
});
