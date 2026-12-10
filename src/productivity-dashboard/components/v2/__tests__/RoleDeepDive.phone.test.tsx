/**
 * The role page's deep-dive panels on a phone: the channels lead with their
 * numbers under a two-item legend, the steps named short and the percent left
 * to the label and the drawer; too few peers for a range is six small cells
 * whose peer value opens every peer, with its role page; the channel count is
 * a full 44px target.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { RoleSourcesPanel, RolePeerComparison, type RoleDeepDiveStore } from '../role-deep-dive';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../../types/entities';

// A phone: every width check below 768 answers yes.
let mockWidth = 390;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: (breakpoint = 768) => mockWidth < breakpoint, default: (breakpoint = 768) => mockWidth < breakpoint }));
const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));

const asOf = new Date('2026-10-05T12:00:00Z');
const day = (offset: number) => new Date(asOf.getTime() + offset * 86400000);
const req = (id: string, title: string, extra: Partial<Requisition> = {}): Requisition => ({
  req_id: id, req_number: id.toUpperCase(), req_title: title, status: RequisitionStatus.Open, raw_status: 'open',
  opened_at: day(-60), closed_at: null, function: 'Operations & Logistics', level: 'S1 - I', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', raw_data: {}, ...extra,
} as unknown as Requisition);
const cand = (id: string, reqId: string, source: string, extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, current_stage: 'APPLIED', source, normalized_source_category: source,
  applied_at: day(-50), offer_extended_at: null, offer_accepted_at: null, offer_declined_at: null, hired_at: null, ...extra,
} as unknown as Candidate);
const ev = (id: string, candidateId: string, reqId: string, toStage: string, at: Date): Event => ({
  event_id: id, candidate_id: candidateId, req_id: reqId, event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: toStage, event_at: at, actor_user_id: null, metadata_json: null,
} as unknown as Event);

function store(extraPeers = 0): RoleDeepDiveStore {
  const requisitions = [
    req('r0', 'Warehouse Lead'),
    req('p1', 'Warehouse Lead (Eugene)', { status: RequisitionStatus.Closed, opened_at: day(-200), closed_at: day(-120) }),
    req('p2', 'Warehouse Lead (Austin)', { opened_at: day(-90) }),
    req('x1', 'Software Engineer', { function: 'Engineering' }),
    ...Array.from({ length: extraPeers }, (_, index) => req(`q${index}`, `Warehouse Lead ${index}`, { opened_at: day(-90) })),
  ];
  const candidates = [
    cand('a1', 'r0', 'Applied (Job Board)', { disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: true, hired_at: day(-5), offer_extended_at: day(-12), offer_accepted_at: day(-10), current_stage: 'HIRED' }),
    cand('a2', 'r0', 'Applied (Job Board)'),
    cand('a3', 'r0', 'Referral'),
    cand('b1', 'p1', 'Applied (Job Board)', { disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: true, hired_at: day(-130), offer_extended_at: day(-140), offer_accepted_at: day(-135), current_stage: 'HIRED', applied_at: day(-190) }),
    cand('b2', 'p1', 'Referral', { applied_at: day(-190) }),
    cand('c1', 'p2', 'Applied (Job Board)'),
    cand('x', 'x1', 'Referral'),
    ...Array.from({ length: extraPeers }, (_, index) => cand(`q${index}-1`, `q${index}`, 'Referral')),
  ];
  const events = [
    ev('e1', 'a2', 'r0', 'SCREEN', day(-45)),
    ev('e2', 'a1', 'r0', 'SCREEN', day(-48)),
    ev('e3', 'b1', 'p1', 'SCREEN', day(-185)),
    ev('e4', 'c1', 'p2', 'SCREEN', day(-60)),
  ];
  return { requisitions, candidates, events, users: [], config: DEFAULT_CONFIG };
}

function LocationProbe() { useLocation(); return null; }

/** Both panels start folded on a phone; `open` unfolds them, as a reader would. */
function renderPanels(dataStore = store(), { open = true } = {}) {
  const view = render(
    <MemoryRouter initialEntries={['/open-req-status/r0']}>
      <RoleSourcesPanel reqId="r0" store={dataStore} asOf={asOf} />
      <RolePeerComparison reqId="r0" store={dataStore} asOf={asOf} />
      <LocationProbe />
    </MemoryRouter>,
  );
  if (open) for (const button of screen.queryAllByRole('button', { name: /^Show (Where the pipeline came from|Compared with similar roles)$/ })) fireEvent.click(button);
  return view;
}

beforeEach(() => { mockWidth = 390; mockOpenEvidence.mockReset(); });

describe('the role deep dive on a phone', () => {
  it('starts both panels folded to their header row, and a chevron opens each in place', () => {
    renderPanels(store(), { open: false });
    for (const title of ['Where the pipeline came from', 'Compared with similar roles']) {
      const panel = screen.getByRole('region', { name: title });
      expect(within(panel).queryByRole('table')).toBeNull();
      expect(within(panel).queryByRole('list')).toBeNull();
      const toggle = within(panel).getByRole('button', { name: `Show ${title}` });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggle);
      expect(within(panel).getByRole('button', { name: `Hide ${title}` }).getAttribute('aria-expanded')).toBe('true');
    }
  });

  it('reads Where the pipeline came from as a legend, then the channels with short step names', () => {
    renderPanels();
    const panel = screen.getByRole('region', { name: 'Where the pipeline came from' });
    // The bars' legend replaces the method sentence; how they are counted is behind the ?.
    expect(within(panel).getByText('Reached the step')).toBeTruthy();
    expect(within(panel).getByText('Similar roles')).toBeTruthy();
    expect(within(panel).queryByText(/^Bar: share/)).toBeNull();
    const list = within(panel).getByRole('list', { name: 'Applications by source channel and how far they got' });
    // Each channel's count is a full-size target.
    const counts = within(list).getAllByRole('button', { name: /applications?\. Open the applications$/ });
    expect(counts).toHaveLength(2);
    counts.forEach(button => expect(button.className).toContain('min-w-11'));
    // Short step names fit five across; the percent is in the label, not on screen.
    const applied = list.querySelector('[data-source-row="Applied (Job Board)"]') as HTMLElement;
    expect(within(applied).getByText('HM')).toBeTruthy();
    expect(within(applied).queryByText('HM screen')).toBeNull();
    expect(within(applied).queryByText('100%')).toBeNull();
    expect(within(applied).getByRole('button', { name: /^Applied \(Job Board\), Screen: 2 of 2 applications \(100%\)/ })).toBeTruthy();
    // The phone picks the order above the channels, and flips it: most applications first, then fewest.
    expect(within(panel).getByText('Sort by')).toBeTruthy();
    const order = () => [...list.querySelectorAll<HTMLElement>('[data-source-row]')].map(row => row.dataset.sourceRow);
    const first = order();
    fireEvent.click(within(panel).getByRole('button', { name: 'Sort ascending' }));
    expect(order()).toEqual([...first].reverse());
    expect(within(panel).getByRole('button', { name: 'Sort descending' })).toBeTruthy();
  });

  it('reads too few peers as six cells, two across; a peer value opens every peer, and the cohort rule is in its drawer', () => {
    renderPanels();
    const panel = screen.getByRole('region', { name: 'Compared with similar roles' });
    expect(panel.querySelectorAll('[data-peer-dot]')).toHaveLength(0);
    expect(within(panel).queryAllByRole('button', { name: /Open its role page$/ })).toHaveLength(0);
    expect(within(panel).queryByText('Middle half of peers')).toBeNull();
    expect(within(panel).getByRole('list', { name: 'Measures compared with similar roles' }).className).toContain('grid-cols-2');
    expect(within(panel).queryByText(/the cohort the historical stage timing uses/)).toBeNull();
    const ranges = within(panel).getAllByRole('button', { name: /peers measured\. Open every role's value and rows$/ });
    expect(ranges).toHaveLength(6);
    ranges.forEach(button => expect(button.className).toContain('min-h-[44px]'));
    fireEvent.click(ranges[0]);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const request = mockOpenEvidence.mock.calls[0][0] as { description: string };
    expect(request.description).toContain('the cohort the historical stage timing uses');
    expect(request.description).toContain('never counted as zero');
  });

  it('keeps the wide panels from 768px up, with the bars once there are enough peers', () => {
    mockWidth = 1024;
    renderPanels(store(3));
    const panel = screen.getByRole('region', { name: 'Compared with similar roles' });
    expect(within(panel).getAllByRole('button', { name: /peers measured\. Open every role's value and rows$/ }).length).toBe(6);
    expect(within(panel).getByText('Middle half of peers')).toBeTruthy();
    const sources = screen.getByRole('region', { name: 'Where the pipeline came from' });
    expect(within(sources).getByRole('table', { name: 'Applications by source channel and how far they got' })).toBeTruthy();
    expect(within(sources).queryByText('Sort by')).toBeNull();
  });
});
