import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { PipelineCells } from '../OpenReqPipelineIntelligence';
import { buildOpenReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';

// A phone (the cells read the hook at 768px).
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [{ req_id: 'one', req_number: 'JR-1', req_title: 'Engineer' }], users: [], events: [] } } }),
}));
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }),
}));

const cutoff = new Date('2026-09-12');
const req = { req_id: 'one', req_number: 'JR-1', req_title: 'Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', status: RequisitionStatus.Open } as Requisition;
const person = (id: string, stage: string) => ({ candidate_id: id, req_id: 'one', disposition: CandidateDisposition.Active, current_stage: stage, current_stage_entered_at: new Date('2026-09-01') }) as Candidate;
const make = (people: Candidate[]) => buildOpenReqPipelineEvidence([req], people, [], DEFAULT_CONFIG, cutoff)(buildOpenReqInventory([req], people, [], DEFAULT_CONFIG, cutoff)[0]);
const screenPeople = [person('gh-app-1', 'SCREEN'), person('gh-app-2', 'SCREEN')];
const withExpected = (expected: number) => {
  const evidence = make(screenPeople);
  evidence.stages[1].transition!.projection = { expected, modeled: 2, total: 2, sourceModeled: 0, feedbackModeled: 0, estimates: [null, null] };
  return evidence;
};
const lastRequest = () => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0] as EvidenceRequest;

beforeEach(() => { mockOpenEvidence.mockClear(); });

describe('the strip on a phone card', () => {
  it('draws one box per stage, named and toned as the full cell, with a dot for stale and no rates or marks', () => {
    const evidence = withExpected(0.4);
    evidence.stages[1].stale = [evidence.stages[1].current[0]];
    const onSelect = jest.fn();
    const { container } = render(<PipelineCells evidence={evidence} metric="current" onSelect={onSelect} roleTitle="Engineer" variant="strip" />);
    const boxes = container.querySelectorAll('[data-pipeline-signal]');
    expect(boxes).toHaveLength(evidence.stages.filter(stage => stage.key !== 'Other').length + (evidence.visibleStageKeys ? 0 : 1));
    // The same button as the full cell: its name and its drawer.
    const screenBox = screen.getByRole('button', { name: /^Recruiter screen: 2 current \/ 2 ever reached, 1 stale/ });
    expect(screenBox.textContent).toBe('2');
    expect(screenBox.querySelector('[data-stale-dot]')).not.toBeNull();
    fireEvent.click(screenBox);
    expect(lastRequest().title).toBe('Recruiter screen · 2 current');
    // The gap stays red on its box; its words and the rates are the full cells'.
    expect(boxes[2].getAttribute('data-pipeline-signal')).toBe('danger');
    expect(screen.queryByRole('button', { name: /is a gap:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /stale in Recruiter screen/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Recruiter screen to HM screen/ })).toBeNull();
  });

  it('keeps the role coverage for screen readers when the card already shows it', () => {
    render(<PipelineCells evidence={make(screenPeople)} metric="current" onSelect={jest.fn()} health={{ tone: 'warning', label: 'Pipeline at risk', detail: 'Two people, one opening.' }} variant="strip" />);
    expect(screen.getByText('Role coverage · Pipeline at risk').closest('p')?.className).toContain('sr-only');
  });
});

describe('the full cells on a phone', () => {
  it('lists one stage per row: the box with ever reached, the line to the next stage in words, and the marks beside the name', () => {
    const evidence = withExpected(0.4);
    evidence.stages[1].stale = [evidence.stages[1].current[0]];
    render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} roleTitle="Engineer" health={{ tone: 'danger', label: 'More pipeline needed', detail: '' }} />);
    const list = screen.getByRole('list', { name: 'Pipeline for Engineer' });
    expect(list.querySelectorAll('li')).toHaveLength(evidence.stages.filter(stage => !evidence.visibleStageKeys || evidence.visibleStageKeys.includes(stage.key)).length);
    expect(screen.getByRole('button', { name: /^Recruiter screen: 2 current \/ 2 ever reached/ }).textContent).toBe('2/2');
    // The marks keep their names and drawers.
    expect(screen.getByRole('button', { name: '1 stale in Recruiter screen: see who and why' }).textContent).toBe('1 stale');
    const gap = screen.getByRole('button', { name: 'HM screen is a gap: empty, and about 0.4 expected from Recruiter screen. See why' });
    expect(gap.textContent).toBe('gap · ≈0.4 due');
    // The line to the next stage, in words: the rate, then the ≈ figure as its own unbroken part.
    const line = screen.getByRole('button', { name: /^Recruiter screen to HM screen/ });
    expect(line.textContent).toMatch(/to HM screen( \(other roles\))?≈0\.4 expected$/);
    // The coverage badge shows under the list when the card does not.
    expect(screen.getByText('Role coverage · More pipeline needed').closest('p')?.className).not.toContain('sr-only');
  });
});
