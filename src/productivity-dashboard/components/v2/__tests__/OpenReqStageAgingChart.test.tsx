/**
 * The stage-aging chart in a role's Next step: one line per flagged stage in
 * pipeline order, a count bar with the share waiting too long, the numbers
 * beside it, and the stage (or its "too long" count) opening the applications
 * in the shared evidence drawer. The bars carry the figures, so the stage
 * sentences are gone and the ask is said once.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { OpenReqDetailBody } from '../OpenReqDetail';
import { OpenReqStageAgingChart } from '../OpenReqStageAgingChart';
import { evidenceLookup } from '../../../services/evidenceRows';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { addStageAgeSignals } from '../../../services/openReqDiagnostics';
import { openReqStageLabel } from '../../../services/openReqScan';
import type { OperationalStageBaseline } from '../../../services/openReqStageBaselines';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
// useDashboard lives beside the context object; these screens import it from there.
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
jest.mock('../OpenReqActivityChart', () => ({ OpenReqActivityChart: () => null }));
// The wide screen unless a test says it is a phone (below 768).
let mockPhone = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone, default: () => mockPhone }));

const cutoff = new Date('2026-09-12T12:00:00Z');
const req = { req_id: 'role', req_number: 'REQ-1', req_title: 'Buyer', status: RequisitionStatus.Open, hiring_manager_id: 'hm' } as unknown as Requisition;
const application = (id: string, stage: string, entered: string | null) => ({
  candidate_id: id, req_id: 'role', disposition: CandidateDisposition.Active, current_stage: stage, source: 'Referral',
  current_stage_entered_at: entered ? new Date(entered) : null,
} as unknown as Candidate);
// Screen: 34, 34 and 5 days. Onsite: 30 and 25 days. Applied: 1 day (not flagged).
const applications = [
  application('csv-1', 'SCREEN', '2026-08-09T12:00:00Z'),
  application('csv-2', 'SCREEN', '2026-08-09T12:00:00Z'),
  application('csv-3', 'SCREEN', '2026-09-07T12:00:00Z'),
  application('csv-4', 'ONSITE', '2026-08-13T12:00:00Z'),
  application('csv-5', 'ONSITE', '2026-08-18T12:00:00Z'),
  application('csv-6', 'APPLIED', '2026-09-11T12:00:00Z'),
];
const mockStore = { requisitions: [req], users: [{ user_id: 'hm', name: 'Hiring manager' }], candidates: applications, config: DEFAULT_CONFIG };
const baseline = (medianDays: number): OperationalStageBaseline => ({ medianDays, sampleSize: 212, cohort: 'Operations & Logistics · S1 - I', periodStart: '2025-10-05T00:00:00.000Z', periodEnd: '2026-10-05T00:00:00.000Z', basis: 'Completed intervals' });
const usual: Record<string, number> = { SCREEN: 6.3, ONSITE: 10, APPLIED: 5 };
const [row] = addStageAgeSignals(buildOpenReqInventory([req], applications, [], DEFAULT_CONFIG, cutoff), () => (unused, stage) => baseline(usual[stage]), 1.5, { events: [], cutoff });
const lastRequest = (): EvidenceRequest => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
const renderBody = () => render(<OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={row} requisitions={[req]} events={[]} cutoff={cutoff} />);

beforeEach(() => { mockOpenEvidence.mockReset(); mockPhone = false; });

it('draws a line per flagged stage with how many wait too long, the median and the multiple', () => {
  renderBody();
  const findings = row.signals.filter(signal => signal.id.startsWith('stage-aging:')).map(signal => signal.stageAging!.stage);
  expect(findings).toEqual(['SCREEN', 'ONSITE']);
  const rows = within(screen.getByTestId('stage-aging-rows')).getAllByRole('listitem');
  expect(rows.map(item => item.getAttribute('data-stage-row'))).toEqual(findings);
  // Screen: 34, 34 past 9.45 days; 5 within. One count scale: screen's 3 is the longest bar.
  expect(within(rows[0]).getByText('2 of 3 too long')).not.toBeNull();
  expect(within(rows[0]).getByText('median 34 days · 5.4×')).not.toBeNull();
  expect(within(rows[0]).getByText(`usual 6.3 days`)).not.toBeNull();
  expect((within(rows[0]).getByTestId('stage-aging-bar') as HTMLElement).style.width).toBe('100%');
  expect((within(rows[1]).getByTestId('stage-aging-bar') as HTMLElement).style.width).toMatch(/^66\.6/);
  expect((within(rows[0]).getByTestId('stage-aging-past') as HTMLElement).style.width).toMatch(/^66\.6/);
  // No dots, no axis, no source footnote on screen: the source is in the drawer.
  expect(screen.queryAllByTestId('stage-aging-dot')).toHaveLength(0);
  expect(screen.queryByText(/^Usual times from/)).toBeNull();
});

it('says the ask once under the bars, with no stage sentence and no per-stage "How this is measured"', () => {
  renderBody();
  expect(screen.getByRole('heading', { name: 'Next step' })).not.toBeNull();
  expect(screen.getAllByText('Review the stage evidence with the hiring team and agree the next step.')).toHaveLength(1);
  expect(screen.queryByText(/have waited a median/)).toBeNull();
  expect(screen.queryByText(/longer than the historical comparison/)).toBeNull();
  expect(screen.queryByText('How this is measured')).toBeNull();
  // How the wait is measured sits behind the block's ?, once.
  expect(screen.getAllByRole('button', { name: 'How waiting in stage is measured' })).toHaveLength(1);
});

it('opens only the applications waiting too long from the count', () => {
  renderBody();
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${openReqStageLabel('SCREEN')}: 2 of 3 waiting past 9\\.4 days`) }));
  const request = lastRequest();
  expect(request.title).toBe(`${openReqStageLabel('SCREEN')} · waiting too long`);
  expect(request.sections[0].measureHeader).toBe('Days in stage');
  expect(request.sections[0].rows.map(item => [item.candidateId, item.measure?.text])).toEqual([['csv-1', '34 days'], ['csv-2', '34 days']]);
  expect(request.description).toContain('212 completed waits in Operations & Logistics · S1 - I');
  expect(request.note).toContain('Usual time from Oct 5, 2025 to Oct 5, 2026.');
  expect(request.note).not.toContain('Operations & Logistics');
  expect(request.note).toContain('a long wait is a reason to talk, not proof of fault');
});

describe('four flagged stages, listed in the data out of pipeline order', () => {
  // Onsite 30 days (usual 10), HM screen 20 (usual 1), Applied 15 (usual 5), Screen 34 (usual 6.3).
  const people = [
    application('o-1', 'ONSITE', '2026-08-13T12:00:00Z'),
    application('h-1', 'HM_SCREEN', '2026-08-23T12:00:00Z'),
    application('a-1', 'APPLIED', '2026-08-28T12:00:00Z'),
    application('s-1', 'SCREEN', '2026-08-09T12:00:00Z'),
  ];
  const usualFour: Record<string, number> = { ONSITE: 10, HM_SCREEN: 1, APPLIED: 5, SCREEN: 6.3 };
  const [four] = addStageAgeSignals(buildOpenReqInventory([req], people, [], DEFAULT_CONFIG, cutoff), () => (unused, stage) => baseline(usualFour[stage]), 1.5, { events: [], cutoff });
  const renderFour = () => render(<OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={four} requisitions={[req]} events={[]} cutoff={cutoff} />);

  it('draws the rows in pipeline order; the signals keep their own order', () => {
    renderFour();
    expect(four.signals.filter(signal => signal.stageAging).map(signal => signal.stageAging!.stage)).toEqual(['ONSITE', 'HM_SCREEN', 'APPLIED', 'SCREEN']);
    const rows = within(screen.getByTestId('stage-aging-rows')).getAllByRole('listitem');
    expect(rows.map(item => item.getAttribute('data-stage-row'))).toEqual(['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE']);
  });

  it('says the ask once for all four', () => {
    renderFour();
    expect(screen.getAllByText('Review the stage evidence with the hiring team and agree the next step.')).toHaveLength(1);
    expect(screen.queryByText('How this is measured')).toBeNull();
  });

  it('writes a usual time of one day in the singular, on the row and in its drawer', () => {
    renderFour();
    const hm = within(screen.getByTestId('stage-aging-rows')).getAllByRole('listitem')[2];
    expect(within(hm).getByText('usual 1 day')).not.toBeNull();
    fireEvent.click(within(hm).getByRole('button', { name: new RegExp(`^${openReqStageLabel('HM_SCREEN')}: 1 waiting, median 20 days, 20\\.0× the usual 1 day\\.`) }));
    expect(lastRequest().description).toContain('The usual time here is 1 day (');
  });
});

it('leaves anyone past the line with an interview booked out of "too long", as the stale count does', () => {
  const findings = row.signals.flatMap(signal => (signal.stageAging ? [{ aging: signal.stageAging, count: signal.count }] : []));
  render(<OpenReqStageAgingChart row={row} findings={findings} lookup={evidenceLookup([req], [])} booked={new Set(['csv-2'])} />);
  const rows = within(screen.getByTestId('stage-aging-rows')).getAllByRole('listitem');
  // Screen: csv-1 and csv-2 are both past 9.45 days; csv-2 has an interview booked.
  expect(within(rows[0]).getByText('1 of 3 too long')).not.toBeNull();
  expect((within(rows[0]).getByTestId('stage-aging-past') as HTMLElement).style.width).toMatch(/^33\.3/);
  expect((within(rows[0]).getByTestId('stage-aging-booked') as HTMLElement).style.width).toMatch(/^33\.3/);
  expect(screen.getByText('Past it, interview booked')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${openReqStageLabel('SCREEN')}: 1 of 3 waiting past 9\\.4 days with no interview booked`) }));
  expect(lastRequest().sections[0].rows.map(item => item.candidateId)).toEqual(['csv-1']);
});

it('opens every application in the stage from its row, longest wait first', () => {
  renderBody();
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${openReqStageLabel('ONSITE')}: 2 waiting, median`) }));
  const request = lastRequest();
  expect(request.sections[0].rows.map(item => [item.candidateId, item.measure?.value])).toEqual([['csv-4', 30], ['csv-5', 25]]);
  expect(request.sections[0].rows[0].reqTitle).toBe('Buyer');
});

describe('on a phone', () => {
  beforeEach(() => { mockPhone = true; });

  it('keeps the same line; the 44px stage opens its waiting applications together', () => {
    renderBody();
    const stage = screen.getByRole('button', { name: new RegExp(`^${openReqStageLabel('SCREEN')}: 3 waiting, median`) });
    expect(stage.className).toContain('min-h-11');
    expect(screen.getByRole('button', { name: new RegExp(`^${openReqStageLabel('SCREEN')}: 2 of 3 waiting past`) }).className).toContain('min-h-11');
    fireEvent.click(stage);
    expect(lastRequest().sections[0].rows.map(item => item.candidateId)).toEqual(['csv-1', 'csv-2', 'csv-3']);
  });

  it('opens Openings & postings from the openings figure, as on a desktop, never a drawer with no rows', () => {
    const onViewChange = jest.fn();
    render(<OpenReqDetailBody view="overview" onViewChange={onViewChange} showSections={false} selected={row} requisitions={[req]} events={[]} cutoff={cutoff} />);
    fireEvent.click(screen.getByRole('button', { name: /^Openings to fill: .*\. See the openings$/ }));
    expect(onViewChange).toHaveBeenCalledWith('openings');
    expect(mockOpenEvidence).not.toHaveBeenCalled();
  });
});
