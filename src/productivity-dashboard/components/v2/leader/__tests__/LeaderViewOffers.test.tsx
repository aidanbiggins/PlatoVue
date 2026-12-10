/**
 * A Leader View role at the offer step says who, in the role page's words:
 * each offer out with when it went out and when it lapses (toned as the
 * Offers out table tones it), and anyone at Offer with nothing sent apart.
 * A line opens its own rows, never the role's; the name opens the
 * candidate's page. A shared link carries none of it.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { LeaderViewReport } from '../LeaderViewReport';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { EntityLinksOff } from '../../common/EntityLink';
import { buildLeaderView, stripLeaderViewIds, LEADER_AT_OFFER_NOT_SENT, type LeaderViewOpeners } from '../../../../services/leaderViewService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import { CandidateDisposition, CanonicalStage, LocationRegion, LocationType, RequisitionStatus } from '../../../../types/entities';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false, default: () => false }));
jest.mock('file-saver', () => ({ saveAs: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, canViewCandidateNames: true }) }));
const mockNames = new Map<string, string>([['gh-app-1', 'Avery Offer'], ['gh-app-3', 'Vance Waiting']]);
const mockAskedFor: string[][] = [];
jest.mock('../../../../hooks/useCandidateNames', () => ({ useCandidateNames: (ids: readonly string[]) => { mockAskedFor.push([...ids]); return { names: mockNames, status: 'ok', loading: false }; } }));

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return { req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o } as Requisition;
}
function cand(o: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return { name: null, source: 'Other', applied_at: d('2026-08-01T00:00:00Z'), first_contacted_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-09-10T12:00:00Z'), disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}
const users = [
  { user_id: 'hm-a', name: 'Manager A', role: 'HiringManager' } as User,
  { user_id: 'rec-1', name: 'Recruiter One', role: 'Recruiter' } as User,
];
const requisitions = [
  req({ req_id: 'R1', req_number: 'JR1', req_title: 'Customer Success Manager' }),
  req({ req_id: 'R2', req_number: 'JR2', req_title: 'Key Account Manager' }),
  req({ req_id: 'R3', req_number: 'JR3', req_title: 'Legal Counsel' }),
];
const candidates = [
  // Out six days, lapsing in two: amber.
  cand({ candidate_id: 'gh-app-1', req_id: 'R1', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-10T12:00:00Z'), offer_expires_at: d('2026-09-18T12:00:00Z') }),
  cand({ candidate_id: 'gh-app-2', req_id: 'R1', current_stage: CanonicalStage.ONSITE }),
  cand({ candidate_id: 'gh-app-3', req_id: 'R2', current_stage: CanonicalStage.OFFER, current_stage_entered_at: d('2026-09-11T12:00:00Z') }),
  cand({ candidate_id: 'gh-app-4', req_id: 'R3', current_stage: CanonicalStage.SCREEN }),
];
const pack = buildLeaderView({ requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf } as Parameters<typeof buildLeaderView>[0]);

let path = '';
function Probe() { path = useLocation().pathname; return null; }
function renderReport(report: React.ReactElement) {
  render(
    <DataMaskingProvider>
      <MemoryRouter initialEntries={['/leader']}>
        <Routes><Route path="*" element={<>{report}<Probe /></>} /></Routes>
      </MemoryRouter>
    </DataMaskingProvider>,
  );
}
function openers() {
  const calls: Record<string, jest.Mock> = {};
  const open = new Proxy({}, { get: (_target, key: string) => (calls[key] ??= jest.fn()) }) as unknown as LeaderViewOpeners;
  return { open, calls };
}
const offerList = (title: string) => screen.getByRole('list', { name: `Offers on ${title}` });

describe('Leader View offer lines', () => {
  it('names the offer out, when it went out and when it lapses, toned as it nears', () => {
    const { open } = openers();
    renderReport(<LeaderViewReport pack={pack} open={open} />);
    const list = offerList('Customer Success Manager');
    expect(within(list).getByRole('button', { name: /^Offer out, extended Sep 10 · 6 days out, expires Sep 18 · in 2 days$/ })).toBeTruthy();
    expect(within(list).getByText('Avery Offer')).toBeTruthy();
    expect(within(list).getByText('expires Sep 18 · in 2 days').classList.contains('text-warning')).toBe(true);
    // The line says "Offer out"; the reason above it does not say it again.
    const cell = list.parentElement as HTMLElement;
    expect(within(cell).getAllByText(/Offer out/)).toHaveLength(1);
  });

  it('lists an application at Offer with nothing sent apart, and says so on the role', () => {
    const { open } = openers();
    renderReport(<LeaderViewReport pack={pack} open={open} />);
    const list = offerList('Key Account Manager');
    expect(within(list).getByText('At Offer, nothing sent')).toBeTruthy();
    expect(within(list).getByText('at Offer since Sep 11 · 5 days')).toBeTruthy();
    expect(pack.roles.find(role => role.reqId === 'R2')!.furthest).toBe(LEADER_AT_OFFER_NOT_SENT);
    // A role with nobody at the offer step has no lines.
    expect(screen.queryByRole('list', { name: 'Offers on Legal Counsel' })).toBeNull();
  });

  it('opens the line\'s own rows, not the role\'s', () => {
    const { open, calls } = openers();
    renderReport(<LeaderViewReport pack={pack} open={open} />);
    fireEvent.click(within(offerList('Customer Success Manager')).getByText('extended Sep 10 · 6 days out'));
    expect(calls.offer).toHaveBeenCalledTimes(1);
    expect(calls.offer.mock.calls[0][0].reqId).toBe('R1');
    expect(calls.offer.mock.calls[0][1]).toMatchObject({ candidateId: 'gh-app-1', kind: 'out' });
    expect(calls.role).not.toHaveBeenCalled();
  });

  it('opens the candidate\'s page from the name, and nothing else', () => {
    const { open, calls } = openers();
    renderReport(<LeaderViewReport pack={pack} open={open} />);
    fireEvent.click(within(offerList('Key Account Manager')).getByRole('button', { name: 'Vance Waiting' }));
    expect(path).toBe('/candidates/gh-app-3');
    expect(calls.offer).not.toHaveBeenCalled();
    expect(calls.role).not.toHaveBeenCalled();
  });

  it('asks for the names on the page of roles on screen only', () => {
    const many = Array.from({ length: 30 }, (_, i) => req({ req_id: `M${i}`, req_number: `JR${100 + i}`, req_title: `Role ${i}` }));
    const offers = many.map((r, i) => cand({ candidate_id: `gh-app-${100 + i}`, req_id: r.req_id, current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-10T12:00:00Z') }));
    const big = buildLeaderView({ requisitions: many, candidates: offers, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf } as Parameters<typeof buildLeaderView>[0]);
    mockAskedFor.length = 0;
    const { open } = openers();
    renderReport(<LeaderViewReport pack={big} open={open} />);
    expect(screen.getAllByRole('list', { name: /^Offers on / })).toHaveLength(25);
    expect(mockAskedFor[mockAskedFor.length - 1]).toHaveLength(25);
  });

  it('shows none on a shared link', () => {
    renderReport(<EntityLinksOff><LeaderViewReport pack={stripLeaderViewIds(pack)} /></EntityLinksOff>);
    expect(screen.queryByRole('list', { name: /^Offers on / })).toBeNull();
    expect(screen.queryByText('Avery Offer')).toBeNull();
  });
});
