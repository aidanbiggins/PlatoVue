// The Posted column explains itself on the page (a phone cannot hover the
// title), says "Not synced" once instead of three dashed letters, and the
// Hires tile's subtitle describes the hires it shows; the offers awaiting an
// answer move to the Hiring momentum caption, where they still open their rows.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { LeaderViewReport } from '../LeaderViewReport';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { PostedMarks, postingUnknown } from '../PostedMarks';
import { buildLeaderView } from '../../../../services/leaderViewService';
import type { LeaderViewOpeners } from '../../../../services/leaderViewService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import { CandidateDisposition, CanonicalStage, LocationRegion, LocationType, RequisitionStatus } from '../../../../types/entities';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('file-saver', () => ({ saveAs: jest.fn() }));
// A role's offer lines name the application (the signed-in page's openers include them).
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, canViewCandidateNames: true }) }));
jest.mock('../../../../hooks/useCandidateNames', () => ({ useCandidateNames: () => ({ names: new Map(), status: 'ok', loading: false }) }));

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return { req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o } as Requisition;
}
function cand(o: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return { name: null, source: 'Other', applied_at: d('2026-08-01T00:00:00Z'), first_contacted_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-09-10T00:00:00Z'), disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}
const users: User[] = [{ user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager' } as User, { user_id: 'rec-1', name: 'Rae Recruiter', role: 'Recruiter' } as User];
const requisitions = [req({ req_id: 'R1', req_number: 'JR1' }), req({ req_id: 'R2', req_number: 'JR2' })];
const candidates = [
  cand({ candidate_id: 'c-hired', req_id: 'R1', disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED, hired_at: d('2026-09-01T00:00:00Z'), offer_extended_at: d('2026-08-25T00:00:00Z'), offer_accepted_at: d('2026-08-28T00:00:00Z') }),
  cand({ candidate_id: 'c-offer', req_id: 'R2', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-10T00:00:00Z') }),
];
const pack = buildLeaderView({ requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf });

describe('Posted column', () => {
  it('writes its key on the page, under the Every open role header, when any role shows a mark', () => {
    const marked = { ...pack, roles: pack.roles.map((r, i) => (i === 0 ? { ...r, posted: { careers: true, careersSince: null, linkedin: 0, indeed: 0 } } : r)) };
    render(<LeaderViewReport pack={marked} />);
    expect(screen.getByText('Posted: R careers page · L LinkedIn · i Indeed · dashed = unknown, not unposted')).toBeTruthy();
  });

  it('leaves the key out when every role reads Not synced: it would explain marks that are not on screen', () => {
    const unsynced = { ...pack, roles: pack.roles.map(r => ({ ...r, posted: { careers: null, careersSince: null, linkedin: 0, indeed: 0 } })) };
    render(<LeaderViewReport pack={unsynced} />);
    expect(screen.queryByText('Posted: R careers page · L LinkedIn · i Indeed · dashed = unknown, not unposted')).toBeNull();
  });

  it('says Not synced once when nothing is known, instead of three dashed letters', () => {
    const posted = { careers: null, careersSince: null, linkedin: 0, indeed: 0 };
    expect(postingUnknown(posted)).toBe(true);
    render(<PostedMarks posted={posted} />);
    expect(screen.getByText('Not synced').getAttribute('aria-label')).toContain('careers page: not synced yet');
  });

  it('keeps the three marks as soon as any one of them is known', () => {
    const { container } = render(<PostedMarks posted={{ careers: true, careersSince: null, linkedin: 0, indeed: 0 }} />);
    expect(screen.queryByText('Not synced')).toBeNull();
    expect(container.textContent).toBe('RLi');
  });
});

describe('Hires tile and offers awaiting an answer', () => {
  const openers = () => new Proxy({}, { get: () => jest.fn() }) as unknown as LeaderViewOpeners;

  it('shows the hires under a label that names the window, and no pending offers', () => {
    render(<LeaderViewReport pack={pack} open={openers()} />, { wrapper: DataMaskingProvider });
    expect(screen.getByRole('button', { name: 'Hires · last 90 days: 1' })).toBeTruthy();
    // The line under it repeated the label, so it is gone.
    expect(screen.queryByText('Hired on roles in scope, last 90 days')).toBeNull();
    // The old subtitle, a different metric under the hires number, is gone.
    expect(screen.queryByText(/^\d+ offers? out, awaiting an answer$/)).toBeNull();
  });

  it('carries the offers awaiting an answer on the Hiring momentum caption, and opens them', () => {
    const offers = jest.fn();
    const open = new Proxy({ offers }, { get: (target, key) => (key in target ? target[key as keyof typeof target] : jest.fn()) }) as unknown as LeaderViewOpeners;
    render(<LeaderViewReport pack={pack} open={open} />, { wrapper: DataMaskingProvider });
    const line = screen.getByRole('button', { name: '1 offer out now, awaiting an answer. Show them.' });
    fireEvent.click(line);
    expect(offers).toHaveBeenCalled();
  });
});

describe('Pending starts tile', () => {
  const withStart = buildLeaderView({
    requisitions,
    candidates: [...candidates, cand({ candidate_id: 'c-start', req_id: 'R1', disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED, hired_at: d('2026-09-12T00:00:00Z'), planned_start_at: d('2026-09-28T00:00:00Z') })],
    events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf,
  });

  it('counts the hires still to start, names the next start, and opens them', () => {
    const starts = jest.fn();
    const open = new Proxy({ starts }, { get: (target, key) => (key in target ? target[key as keyof typeof target] : jest.fn()) }) as unknown as LeaderViewOpeners;
    render(<LeaderViewReport pack={withStart} open={open} />, { wrapper: DataMaskingProvider });
    fireEvent.click(screen.getByRole('button', { name: 'Pending starts: 1' }));
    expect(starts).toHaveBeenCalled();
    expect(screen.getByText('next on Sep 28')).toBeTruthy();
  });

  it('shows no tile on a snapshot made before pending starts were counted', () => {
    const { pendingStarts: _rows, ...older } = withStart;
    const { pendingStarts: _count, ...summary } = withStart.summary;
    render(<LeaderViewReport pack={{ ...older, summary }} />, { wrapper: DataMaskingProvider });
    expect(screen.queryByText('Pending starts')).toBeNull();
  });

  it('lists the roles, never the people, on a shared link', () => {
    render(<LeaderViewReport pack={withStart} />, { wrapper: DataMaskingProvider });
    fireEvent.click(screen.getByRole('button', { name: 'Pending starts: 1' }));
    expect(screen.getByRole('table', { name: 'Pending starts' })).toBeTruthy();
    expect(screen.getByText(/The person starting is not part of a shared snapshot/)).toBeTruthy();
  });
});
