/**
 * Bottlenecks: every role, recruiter and hiring manager named for one thing
 * opens that thing's page, and the card, row or drawer it sits in still does
 * what it did. A placeholder owner and an Ops owner stay text.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { BreachTableV2 } from '../BreachTableV2';
import { OwnerLeaderboardV2 } from '../OwnerLeaderboardV2';
import { ReqDrilldownDrawerV2 } from '../ReqDrilldownDrawerV2';
import { OwnerDetailDrawerV2 } from '../OwnerDetailDrawerV2';
import type { OwnerBreachSummary, ReqBreachSummary, StageDwellMetric } from '../../../../types/slaTypes';
import type { Requisition } from '../../../../types/entities';

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (v: string) => v, isMasked: false }),
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], users: [] } } }),
}));

let location: { pathname: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, state: here.state };
  return null;
}
function renderAt(node: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/diagnose/bottlenecks']}>
      <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
    </MemoryRouter>,
  );
}
const button = (name: string) => screen.getByRole('button', { name });
beforeEach(() => { location = null; });

function breach(id: string, overrides: Partial<ReqBreachSummary> = {}): ReqBreachSummary {
  return {
    req_id: id, req_title: `Role ${id}`,
    recruiter_id: 'rec-1', recruiter_name: 'Rae Recruiter',
    hiring_manager_id: 'gh-hm-8', hiring_manager_name: 'Hal Manager',
    breach_count: 2, total_breach_hours: 30, worst_stage: 'SCREEN', worst_breach_hours: 30,
    days_open: 10, candidate_count: 3, breach_records: [], candidate_ids: [],
    ...overrides,
  };
}

describe('BreachTableV2', () => {
  it('the role, recruiter and hiring manager open their pages; the card still opens its breaches', () => {
    const onReqClick = jest.fn();
    renderAt(<BreachTableV2 breaches={[breach('R1')]} onReqClick={onReqClick} />);

    fireEvent.click(button('Role R1'));
    expect(location).toEqual({ pathname: '/open-req-status/R1', state: { from: '/diagnose/bottlenecks', fromLabel: 'Bottlenecks' } });
    fireEvent.click(button('Rae Recruiter'));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    fireEvent.click(button('Hal Manager'));
    expect(location?.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    expect(onReqClick).not.toHaveBeenCalled();

    fireEvent.click(button('Role R1: open its breaches'));
    expect(onReqClick).toHaveBeenCalledWith('R1');
  });

  it('a placeholder hiring manager stays text', () => {
    renderAt(<BreachTableV2 breaches={[breach('R2', { hiring_manager_id: 'gh-hm-unknown', hiring_manager_name: 'Unknown HM' })]} />);
    expect(screen.getByText('Unknown HM').closest('button')).toBeNull();
  });
});

describe('OwnerLeaderboardV2', () => {
  const owner = (type: OwnerBreachSummary['owner_type'], id: string, name: string): OwnerBreachSummary => ({
    owner_type: type, owner_id: id, owner_name: name, breach_count: 5, total_breach_hours: 50,
    avg_breach_hours: 10, breach_stages: ['HM_SCREEN'], req_ids: ['R1'], records: [],
  } as OwnerBreachSummary);

  it("an HM's name opens their page and the row still opens their breaches; Ops is not a person's page", () => {
    const onOwnerClick = jest.fn();
    renderAt(
      <OwnerLeaderboardV2
        owners={[owner('HM', 'gh-hm-8', 'Hal Manager'), owner('OPS', 'ops', 'Ops Desk')]}
        breachByOwnerType={{ HM: 5, RECRUITER: 0, OPS: 5, UNKNOWN: 0 }}
        onOwnerClick={onOwnerClick}
      />,
    );
    fireEvent.click(button('Hal Manager'));
    expect(location?.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    expect(onOwnerClick).not.toHaveBeenCalled();

    fireEvent.click(button('Open breach detail for Hal Manager'));
    expect(onOwnerClick).toHaveBeenCalledWith('gh-hm-8', 'HM');
    expect(screen.getByText('Ops Desk').closest('button')).toBeNull();
  });
});

describe('ReqDrilldownDrawerV2', () => {
  it('the role page and both owners link, and leaving closes the drawer first', () => {
    const onClose = jest.fn();
    renderAt(
      <ReqDrilldownDrawerV2
        isOpen
        onClose={onClose}
        reqId="gh-job-1"
        reqTitle="Lab Technician"
        recruiterName="Rae Recruiter"
        hiringManagerName="Hal Manager"
        recruiterId="rec-1"
        hiringManagerId="gh-hm-8"
        daysOpen={42}
        dwellMetrics={[] as StageDwellMetric[]}
      />,
    );
    fireEvent.click(button('Rae Recruiter'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    fireEvent.click(button('Hal Manager'));
    expect(location?.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    fireEvent.click(button('Role page'));
    expect(location?.pathname).toBe('/open-req-status/gh-job-1');
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

describe('OwnerDetailDrawerV2', () => {
  it("a req's title opens the role page; the row still opens the req's breaches", () => {
    const onClose = jest.fn();
    const onReqClick = jest.fn();
    const metric = {
      req_id: 'R1', candidate_id: 'c1', stage_key: 'HM_SCREEN', entered_at: new Date('2026-08-01T00:00:00Z'), exited_at: null,
      dwell_hours: 200, breached: true, breach_hours: 128, attribution_owner_type: 'HM', attribution_owner_id: 'gh-hm-8',
    } as unknown as StageDwellMetric;
    renderAt(
      <OwnerDetailDrawerV2
        isOpen
        onClose={onClose}
        owner={{ owner_type: 'HM', owner_id: 'gh-hm-8', owner_name: 'Hal Manager', breach_count: 1, total_breach_hours: 128, avg_breach_hours: 128, breach_stages: ['HM_SCREEN'], req_ids: ['R1'], records: [] } as unknown as OwnerBreachSummary}
        dwellMetrics={[metric]}
        requisitions={new Map([['R1', { req_id: 'R1', req_title: 'Build Engineer' } as Requisition]])}
        onReqClick={onReqClick}
      />,
    );
    fireEvent.click(button('Build Engineer'));
    expect(location?.pathname).toBe('/open-req-status/R1');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReqClick).not.toHaveBeenCalled();

    fireEvent.click(button('Build Engineer: open its breaches'));
    expect(onReqClick).toHaveBeenCalledWith('R1');
  });
});
