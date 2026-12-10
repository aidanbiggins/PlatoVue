/**
 * End to end, with nothing faked but the drawer: a real workspace pack, a real
 * answer resolved against it (the way a model's answer and the built-in answer
 * both are), the real number → rows mapping, and the rows the shared drawer is
 * handed. The tile a reader presses opens exactly the people the pack counted.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { subDays } from 'date-fns';
import { AnswerBlocks } from '../AnswerBlocks';
import { buildAskEvidenceLedger, buildSimpleFactPack, type SimpleFactPackContext } from '../../../../services/askFactPackService';
import { createWorkspaceEvidence } from '../../../../services/assistantEvidence';
import { resolveAnswer } from '../../../../services/assistantBlocks';
import { buildFallbackAnswer, NO_KEY_REASON } from '../../../../services/assistantService';
import type { AssistantAnswer, AssistantModelOutput } from '../../../../types/assistantTypes';
import {
  CandidateDisposition,
  CanonicalStage,
  Function as JobFunction,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
  type Candidate,
  type Requisition,
  type User,
} from '../../../../types/entities';

const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({
  useEvidence: () => ({ openEvidence: (request: unknown) => mockOpenEvidence(request), closeEvidence: () => undefined }),
}));

const NOW = new Date();
const daysAgo = (n: number) => subDays(NOW, n);

const requisition: Requisition = {
  req_id: 'REQ-1', req_title: 'Software Engineer', function: JobFunction.Engineering, job_family: 'Engineering', level: 'L4',
  location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null, comp_band_min: 1, comp_band_max: 2,
  opened_at: daysAgo(200), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'HM-1', recruiter_id: 'REC-1',
  business_unit: 'Product', headcount_type: HeadcountType.New, priority: null, target_start_date: null,
  candidate_slate_required: false, search_firm_used: false,
};

function candidate(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id, req_id: 'REQ-1', name: `Name ${id}`, email: `${id}@example.com`, phone: null, source: 'LinkedIn',
    applied_at: daysAgo(60), hired_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: daysAgo(55),
    disposition: CandidateDisposition.Active, recruiter_id: 'REC-1', first_contacted_at: null, offer_extended_at: null,
    offer_accepted_at: null, offer_declined_at: null, rejected_at: null, withdrawn_at: null, ...overrides,
  };
}

const hire = (id: string, ago: number) => candidate(id, {
  applied_at: daysAgo(ago + 40), offer_extended_at: daysAgo(ago + 5), offer_accepted_at: daysAgo(ago + 2), hired_at: daysAgo(ago),
  current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired,
});

const users: User[] = [{ user_id: 'REC-1', name: 'Jane Recruiter', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: 'j@c.com' }];

const context: SimpleFactPackContext = {
  requisitions: [requisition],
  candidates: [
    hire('H1', 10), hire('H2', 40),
    candidate('P1', { offer_extended_at: daysAgo(8), current_stage: CanonicalStage.OFFER }),
    candidate('A1'), candidate('A2'),
  ],
  events: [], users, aiEnabled: false, dataHealthScore: 80,
  filters: { dateRange: { startDate: daysAgo(120), endDate: NOW } },
  now: NOW,
};

const pack = buildSimpleFactPack(context);
const scope = { kind: 'workspace' as const, pack };
const evidence = createWorkspaceEvidence({
  pack,
  getLedger: () => buildAskEvidenceLedger(context),
  candidates: context.candidates,
  requisitions: context.requisitions,
  users,
});

/** A model's output, as it names paths: a bare KPI object, a scalar with `.value`, a funnel cell, a table. */
const output: AssistantModelOutput = {
  headline: 'Offers and the funnel',
  blocks: [
    {
      type: 'metrics',
      items: [
        { label: 'Offers out', key_path: 'control_tower.kpis.offer_count' },
        { label: 'Stalled reqs', key_path: 'control_tower.kpis.stalled_reqs.value' },
        { label: 'Applied', key_path: 'velocity.funnel[0].candidate_count' },
        { label: 'HM latency', key_path: 'control_tower.kpis.hm_latency.value' },
      ],
    },
    {
      type: 'table',
      title: 'Sources',
      rows_key_path: 'sources.top_by_volume',
      columns: [{ field: 'source_name', label: 'Source' }, { field: 'candidate_count', label: 'Candidates', format: 'number' }],
    },
  ],
  citations: [],
};

function renderResolved(answer: AssistantAnswer) {
  return render(<AnswerBlocks answer={answer} onOpenTab={jest.fn()} onAsk={jest.fn()} evidence={evidence} />);
}

function modelAnswer(): AssistantAnswer {
  const resolved = resolveAnswer(output, scope);
  return {
    headline: resolved.headline, blocks: resolved.blocks, citations: resolved.citations, suggested_questions: [],
    usage: null, used_fallback: false, dropped: resolved.dropped, generated_at: NOW.toISOString(),
  };
}

beforeEach(() => mockOpenEvidence.mockClear());

describe('a real answer opening real rows', () => {
  it('opens exactly the offers the pack counted when the Offers out tile is pressed', () => {
    renderResolved(modelAnswer());
    fireEvent.click(screen.getByRole('button', { name: /Offers out, 3\. Show the rows behind this number/ }));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Offers extended');
    expect(request.sections[0].rows.map((row: { candidateId: string }) => row.candidateId).sort()).toEqual(['H1', 'H2', 'P1']);
  });

  it('opens the funnel stage\'s candidates from a cell path, and a source row from the table', () => {
    renderResolved(modelAnswer());
    const applied = pack.velocity.funnel[0].candidate_count;
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Applied, ${applied}\\.`) }));
    expect(mockOpenEvidence.mock.calls[0][0].sections[0].rows).toHaveLength(applied);

    mockOpenEvidence.mockClear();
    fireEvent.click(screen.getByText('LinkedIn'));
    expect(mockOpenEvidence.mock.calls[0][0].sections[0].rows.map((row: { candidateId: string }) => row.candidateId).sort())
      .toEqual(['A1', 'A2', 'H1', 'H2', 'P1']);
  });

  it('shows a number with no rows as plain text with its reason', () => {
    renderResolved(modelAnswer());
    expect(screen.queryByRole('button', { name: /HM latency/ })).toBeNull();
    const tile = screen.getByText('HM latency').closest('[data-no-evidence]');
    expect(tile?.getAttribute('data-no-evidence')).toMatch(/median of each hiring manager/);
  });

  it('reads the built-in answer the same way: its table is text and says so, its links still work', () => {
    const fallback = buildFallbackAnswer(scope, 'show me the funnel', NO_KEY_REASON);
    expect(fallback.used_fallback).toBe(true);
    renderResolved(fallback);
    // A pipe table written into the answer's text has no list in the data behind it.
    expect(fallback.blocks.map(block => block.type)).toContain('table');
    expect(screen.getAllByText(/part of the answer's text/).length).toBeGreaterThan(0);
    expect(mockOpenEvidence).not.toHaveBeenCalled();
  });

  it('refuses, and says why, once the data has moved under the answer', () => {
    const moved: SimpleFactPackContext = { ...context, candidates: [...context.candidates, hire('H3', 5)] };
    const movedEvidence = createWorkspaceEvidence({
      pack, getLedger: () => buildAskEvidenceLedger(moved), candidates: moved.candidates, requisitions: moved.requisitions, users,
    });
    render(<AnswerBlocks answer={modelAnswer()} onOpenTab={jest.fn()} onAsk={jest.fn()} evidence={movedEvidence} />);
    fireEvent.click(screen.getByRole('button', { name: /Offers out/ }));
    expect(mockOpenEvidence).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/data changed/);
  });
});
