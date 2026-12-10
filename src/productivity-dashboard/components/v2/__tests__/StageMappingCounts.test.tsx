/**
 * Stage mapping's counts add up (owner: "22 ATS stages, 21 mapped, 13
 * unmapped"). Every count is taken from the table's rows, the ATS stages in
 * the data, with the rule the Status column uses: mapped + unmapped + outcome
 * is the total. A saved mapping for a stage no longer in the data is kept but
 * not counted, a row already named for a funnel stage (the Greenhouse sync
 * writes SCREEN, HIRED…) counts as mapped, and a Rejected or Withdrew row is
 * an outcome. Each count opens the same rows it counts.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { StageMappingSettingsV2, countStageRows, stageRowStatus } from '../StageMappingSettingsV2';
import { CanonicalStage } from '../../../types/entities';
import type { StageMapping } from '../../../types/config';

let mockIsMobile = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockIsMobile }));
const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../OpenReqStageVisibilitySettings', () => ({ OpenReqStageVisibilitySettings: () => null }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

const cand = (id: string, stage: string) => ({ candidate_id: id, req_id: 'r', current_stage: stage, current_stage_entered_at: null });
const event = (id: string, from: string | null, to: string) => ({ event_id: id, candidate_id: 'a', req_id: 'r', event_type: 'STAGE_CHANGE', from_stage: from, to_stage: to, event_at: null });

const savedMappings: StageMapping[] = [
  { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN },
  { atsStage: 'Declined by us', canonicalStage: CanonicalStage.REJECTED },
  // Stale: no candidate or event names these any more.
  { atsStage: 'Old Onsite', canonicalStage: CanonicalStage.ONSITE },
  { atsStage: 'Old Offer', canonicalStage: CanonicalStage.OFFER },
];
const mockDashboard = {
  state: {
    dataStore: {
      candidates: [
        cand('a', 'Phone Screen'), // mapped
        cand('b', 'Declined by us'), // mapped to Rejected: outcome
        cand('c', 'Withdrawn'), // named for an outcome: outcome
        cand('d', 'Mystery Stage'), // unmapped
        cand('e', 'SCREEN'), // already a funnel stage: mapped, no mapping needed
      ],
      events: [
        event('e1', null, 'HIRED'), // already a funnel stage, seen only on an event
        event('e2', 'Take Home', 'REJECTED'), // unmapped (event only); outcome
      ],
      requisitions: [],
      users: [],
      config: { stageMapping: { mappings: savedMappings, unmappedStages: [], isComplete: false } },
    },
  },
  updateConfig: jest.fn(),
  refreshMetrics: jest.fn(),
  aiConfig: null,
  isAiEnabled: false,
};
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));

const countOf = (name: RegExp) => Number(screen.getByRole('button', { name }).textContent?.match(/^\d+/)?.[0]);

describe('countStageRows', () => {
  const stages = ['Declined by us', 'HIRED', 'Mystery Stage', 'Phone Screen', 'REJECTED', 'SCREEN', 'Take Home', 'Withdrawn'];

  it('puts every row in exactly one bucket, so the buckets add up to the total', () => {
    const c = countStageRows(stages, savedMappings);
    expect(c.mapped.length + c.unmapped.length + c.outcome.length).toBe(stages.length);
    expect(new Set([...c.mapped, ...c.unmapped, ...c.outcome]).size).toBe(stages.length);
    expect(c.mapped.sort()).toEqual(['HIRED', 'Phone Screen', 'SCREEN']);
    expect(c.unmapped.sort()).toEqual(['Mystery Stage', 'Take Home']);
    expect(c.outcome.sort()).toEqual(['Declined by us', 'REJECTED', 'Withdrawn']);
    expect(c.named).toBe(2);
    expect(c.stale).toBe(2);
  });

  it('never counts a saved mapping whose stage is not in the data', () => {
    const c = countStageRows(['Phone Screen'], savedMappings);
    expect(c.mapped).toEqual(['Phone Screen']);
    expect(c.unmapped).toEqual([]);
    expect(c.outcome).toEqual([]);
    expect(c.stale).toBe(3);
  });

  it('does not call a mapping absent when it reaches a row by another case, as normalizeStage applies it', () => {
    const c = countStageRows(['Phone Screen'], [{ atsStage: 'phone screen', canonicalStage: CanonicalStage.SCREEN }]);
    expect(c.stale).toBe(0);
  });

  it('adds up with no data, no mappings, and duplicate mappings', () => {
    expect(countStageRows([], [])).toEqual({ mapped: [], unmapped: [], outcome: [], named: 0, stale: 0 });
    const dup = countStageRows(['Phone Screen'], [
      { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN },
      { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.REJECTED },
    ]);
    // The first mapping listed wins, as the row reads it.
    expect(dup.mapped).toEqual(['Phone Screen']);
    expect(dup.outcome).toEqual([]);
  });

  it('reads a funnel stage name as mapped and an outcome name as an outcome', () => {
    expect(stageRowStatus('OFFER', undefined)).toBe('named');
    expect(stageRowStatus('WITHDREW', undefined)).toBe('outcome');
    expect(stageRowStatus('Offer', undefined)).toBe('unmapped');
  });
});

describe.each([false, true])('Stage mapping counts (phone: %s)', (phone) => {
  beforeEach(() => {
    mockIsMobile = phone;
    mockOpenEvidence.mockReset();
  });

  it('shows counts that add up to the ATS stages in the data and match the Status column', () => {
    render(<StageMappingSettingsV2 />);
    const total = countOf(/ATS stages in your data$/);
    const mapped = countOf(/^\d+\s*mapped$/);
    const unmapped = countOf(/^\d+\s*unmapped$/);
    const outcome = countOf(/^\d+\s*outcomes$/);
    expect(total).toBe(8);
    expect([mapped, unmapped, outcome]).toEqual([3, 2, 3]);
    expect(mapped + unmapped + outcome).toBe(total);
    // The same rule as the badges in the table.
    expect(screen.getAllByText(/^Mapped/)).toHaveLength(mapped);
    expect(screen.getAllByText('Mapped · standard name')).toHaveLength(2);
    expect(screen.getAllByText('Unmapped')).toHaveLength(unmapped);
    expect(screen.getAllByText('Outcome · from disposition')).toHaveLength(outcome);
  });

  it('opens the rows each count counts, and names the saved mappings it leaves out', () => {
    render(<StageMappingSettingsV2 />);
    fireEvent.click(screen.getByRole('button', { name: /^\d+\s*mapped$/ }));
    const opened = mockOpenEvidence.mock.calls[0][0];
    expect(opened.title).toBe('Mapped');
    // Sections are the stages with a candidate in them now; HIRED is seen only on an event.
    expect(opened.sections.map((s: { label: string }) => s.label).sort()).toEqual(['Phone Screen', 'SCREEN']);
    expect(opened.note).toBe('1 of these 3 stages has no candidate in it today (seen only in past events).');
    expect(opened.description).toContain('Not counted: 2 saved mappings are for stage names not in your data now.');

    fireEvent.click(screen.getByRole('button', { name: /^\d+\s*outcomes$/ }));
    const outcome = mockOpenEvidence.mock.calls[1][0];
    expect(outcome.sections.map((s: { label: string }) => s.label).sort()).toEqual(['Declined by us', 'Withdrawn']);

    // The total's drawer says how it splits, with the same numbers as the line.
    fireEvent.click(screen.getByRole('button', { name: /ATS stages in your data$/ }));
    const total = mockOpenEvidence.mock.calls[2][0];
    expect(total.title).toBe('ATS stages in your data');
    expect(total.description).toContain('3 are mapped, 2 unmapped and 3 are outcomes.');
  });

  it('says a row named for a funnel stage needs no mapping, and saves nothing for it', () => {
    render(<StageMappingSettingsV2 />);
    expect(screen.getAllByText('No mapping needed')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });
});
