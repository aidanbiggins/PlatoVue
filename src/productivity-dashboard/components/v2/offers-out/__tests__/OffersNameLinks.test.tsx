/**
 * Offers: the role, recruiter and hiring manager named on an offer open their
 * pages, and the row or line they sit in still opens what it opened. An owner
 * with no id, or a placeholder, stays text.
 */
import React from 'react';
import { fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { OffersOutTable } from '../OffersOutTable';
import { OffersTabV2 } from '../../OffersTabV2';
import { useOffersOut } from '../useOffersOut';
import type { EvidenceRow } from '../../../../types/evidence';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { MetricFilters } from '../../../../types/metrics';

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../common/CandidateLabel', () => ({
  CandidateLabel: ({ candidateId }: { candidateId: string }) => <span>{candidateId}</span>,
  CandidateNamesScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: jest.fn() }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../evidence', () => ({ useEvidence: jest.fn() }));

const { useDashboard } = require('../../../../hooks/useDashboardContext');
const { useEvidence } = require('../../evidence');

let location: { pathname: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, state: here.state };
  return null;
}
function renderAt(node: React.ReactNode, at = '/diagnose/offers') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
    </MemoryRouter>,
  );
}
beforeEach(() => { location = null; });

describe('OffersOutTable', () => {
  const row = (id: string): EvidenceRow => ({
    candidateId: id, atsCandidateId: null, reqId: `req-${id}`, reqNumber: `R-${id}`, reqTitle: `Role ${id}`,
    currentStage: 'OFFER', reason: null, at: new Date(), recruiterName: `Rae ${id}`, hiringManagerName: `Hal ${id}`,
    offerOutcome: 'pending',
    outstanding: { roleOpenedAt: null, proposedStart: null, expiresAt: null, finalBackups: 0, otherOffers: 0, openings: null },
  } as EvidenceRow);
  const owners = new Map([
    ['a', { recruiterId: 'rec-1', hmId: 'gh-hm-8' }],
    ['b', { recruiterId: 'rec-unassigned', hmId: null }],
  ]);

  it('the role, hiring manager and recruiter open their pages; the row still opens the offer', () => {
    const onOpenOffer = jest.fn();
    renderAt(<OffersOutTable rows={[row('a')]} odds={new Map()} onOpenOffer={onOpenOffer} owners={owners} from="Command Center" />, '/');
    fireEvent.click(screen.getByRole('button', { name: 'Role a' }));
    expect(location).toEqual({ pathname: '/open-req-status/req-a', state: { from: '/', fromLabel: 'Command Center' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hal a' }));
    expect(location?.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    fireEvent.click(screen.getByRole('button', { name: 'Rae a' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    expect(onOpenOffer).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Unestimated'));
    expect(onOpenOffer).toHaveBeenCalledWith('a');
  });

  it('an owner with no id or a placeholder id stays text', () => {
    renderAt(<OffersOutTable rows={[row('b')]} odds={new Map()} onOpenOffer={jest.fn()} owners={owners} />);
    expect(screen.getByText('Hal b').closest('button')).toBeNull();
    expect(screen.getByText('Rae b').closest('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Role b' })).toBeTruthy();
  });
});

describe('Offers page', () => {
  const range = { startDate: new Date('2026-06-01T00:00:00Z'), endDate: new Date('2026-09-01T00:00:00Z') };
  const req = { req_id: 'R1', req_title: 'Platform Engineer', recruiter_id: 'u1', hiring_manager_id: 'u2', status: 'Open', opened_at: new Date('2026-01-01T00:00:00Z') };
  const offer = (id: string, day: number, extra: Record<string, unknown> = {}) => ({
    candidate_id: id, req_id: 'R1', disposition: 'Active', applied_at: new Date('2026-05-01T00:00:00Z'),
    offer_extended_at: new Date(Date.UTC(2026, 6, day)), offer_accepted_at: null, ...extra,
  });

  function renderOffers() {
    const openEvidence = jest.fn();
    useDashboard.mockReturnValue({
      state: {
        isLoading: false, workerCCDone: true, loadingState: { hasOverviewMetrics: true },
        dataStore: {
          requisitions: [req],
          candidates: [
            offer('C1', 1, { offer_accepted_at: new Date(Date.UTC(2026, 6, 3)), disposition: 'Hired', hired_at: new Date(Date.UTC(2026, 7, 1)) }),
            offer('C2', 2, { offer_accepted_at: new Date(Date.UTC(2026, 6, 4)), disposition: 'Hired', hired_at: new Date(Date.UTC(2026, 7, 2)) }),
          ],
          events: [],
          users: [{ user_id: 'u1', name: 'Rae Recruiter' }, { user_id: 'u2', name: 'Hal Manager' }],
          config: DEFAULT_CONFIG, lastImportAt: null,
        },
        filters: { dateRange: range, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      },
    });
    useEvidence.mockReturnValue({ openEvidence, closeEvidence: () => {} });
    renderAt(<OffersTabV2 />);
    return openEvidence;
  }

  it('the offer detail table links the role and the credited recruiter; the row still opens the offer', () => {
    const openEvidence = renderOffers();
    const table = screen.getByRole('table', { name: /comp band position/i });
    fireEvent.click(within(table).getAllByRole('button', { name: 'Platform Engineer' })[0]);
    expect(location).toEqual({ pathname: '/open-req-status/R1', state: { from: '/diagnose/offers', fromLabel: 'Offers' } });
    fireEvent.click(within(table).getAllByRole('button', { name: 'Rae Recruiter' })[0]);
    expect(location?.pathname).toBe('/diagnose/recruiter/u1');
    expect(openEvidence).not.toHaveBeenCalled();

    fireEvent.click(within(table).getAllByText('Accepted')[0]);
    expect(openEvidence).toHaveBeenCalledTimes(1);
  });

  it("a top performer's name opens the recruiter page; the line still opens their offers", () => {
    const openEvidence = renderOffers();
    const panel = screen.getAllByText('Top performers')[0].closest('.glass-panel') as HTMLElement;
    fireEvent.click(within(panel).getByRole('button', { name: 'Rae Recruiter' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/u1');
    expect(openEvidence).not.toHaveBeenCalled();

    fireEvent.click(within(panel).getByRole('button', { name: /^Rae Recruiter: 100% offer acceptance/ }));
    expect(openEvidence).toHaveBeenCalledTimes(1);
    expect(openEvidence.mock.calls[0][0].title).toBe('Rae Recruiter');
  });
});

describe('useOffersOut owners', () => {
  it("each offer names the recruiter credited with it, not the req's owner, and the role's hiring manager", () => {
    useDashboard.mockReturnValue({
      state: {
        dataStore: {
          requisitions: [{ req_id: 'r1', recruiter_id: 'owner', hiring_manager_id: 'gh-hm-8', status: 'Open' }],
          candidates: [], users: [], events: [], config: DEFAULT_CONFIG,
        },
      },
    });
    useEvidence.mockReturnValue({ openEvidence: jest.fn() });
    const sent = { candidate_id: 'c1', req_id: 'r1', disposition: 'Active', current_stage: 'OFFER', offer_extended_at: new Date('2026-10-20T12:00:00Z'), credited_to_id: 'credited' };
    const { result } = renderHook(() => useOffersOut([sent] as never));
    expect(result.current.owners?.get('c1')).toEqual({ recruiterId: 'credited', hmId: 'gh-hm-8' });
  });
});
