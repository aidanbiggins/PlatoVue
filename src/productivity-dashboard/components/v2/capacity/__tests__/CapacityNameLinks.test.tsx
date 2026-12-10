/**
 * Capacity: a recruiter's name opens the recruiter page from the workload
 * table and the phone card, a suggested move links its role and both
 * recruiters, and the workload drawer links the recruiter and each role.
 * Rows, cards and the drawer's req headers still do what they did.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RecruiterWorkloadTableV2 } from '../RecruiterWorkloadTableV2';
import { RebalanceRecommendationsV2 } from '../RebalanceRecommendationsV2';
import { WorkloadExplainDrawerV2 } from '../WorkloadExplainDrawerV2';
import type { RecruiterWorkloadSummary, ReqWorkloadBreakdown } from '../../../../types/workloadTypes';
import type { RebalanceRecommendation } from '../../../../types/capacityTypes';

const mockIsMobile = jest.fn(() => false);
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockIsMobile() }));

let location: { pathname: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, state: here.state };
  return null;
}
function renderAt(node: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/plan/capacity']}>
      <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
    </MemoryRouter>,
  );
}
beforeEach(() => { location = null; mockIsMobile.mockReturnValue(false); });

const req = {
  reqId: 'req-1', reqTitle: 'Process Engineer', recruiterId: 'rec-1', recruiterName: 'Rae Nolan', hiringManagerId: 'hm-1',
  currentPipelineCount: 0, pipelineTarget: 12, candidatesNeeded: 12, stageCounts: { hmScreen: 0, onsite: 0, final: 0, offer: 0 },
  complexityFactors: {}, complexityMultiplier: 1, buildHoursBase: 8, buildHours: 8, runHoursBase: 0, runHours: 0, totalHours: 8, phase: 'Build',
  provenance: { steps: [{ label: 'Build hours (base)', formula: '12 × 40 / 60', value: 8, source: 'config' }], confidence: 'MED', confidenceReasons: [] },
} as unknown as ReqWorkloadBreakdown;
const summary = {
  recruiterId: 'rec-1', recruiterName: 'Rae Nolan', reqCount: 1, totalCandidates: 0, buildHours: 8, runHours: 0, totalHours: 8,
  capacityHours: 40, utilization: 0.2, status: 'underutilized', confidence: 'MED',
  activityBreakdown: { sourcing: 3, screens: 2.5, scheduling: 1, coordination: 0, offers: 0 }, bottlenecks: [], reqBreakdowns: [req],
} as unknown as RecruiterWorkloadSummary;

describe('RecruiterWorkloadTableV2', () => {
  it("the table's name opens the recruiter page; the row still opens their workload", () => {
    const onRecruiterClick = jest.fn();
    renderAt(<RecruiterWorkloadTableV2 rows={[summary]} onRecruiterClick={onRecruiterClick} />);
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: 'Rae Nolan' }));
    expect(location).toEqual({ pathname: '/diagnose/recruiter/rec-1', state: { from: '/plan/capacity', fromLabel: 'Capacity' } });
    expect(onRecruiterClick).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole('table')).getByText('1'));
    expect(onRecruiterClick).toHaveBeenCalledWith('rec-1');
  });

  it("the phone card's name opens the recruiter page; the card still opens their workload", () => {
    mockIsMobile.mockReturnValue(true);
    const onRecruiterClick = jest.fn();
    renderAt(<RecruiterWorkloadTableV2 rows={[summary]} onRecruiterClick={onRecruiterClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rae Nolan' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    expect(onRecruiterClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Rae Nolan: open their workload' }));
    expect(onRecruiterClick).toHaveBeenCalledWith('rec-1');
  });
});

describe('RebalanceRecommendationsV2', () => {
  it('a suggested move links its role and both recruiters', () => {
    const rec: RebalanceRecommendation = {
      reqId: 'req-1', reqTitle: 'Process Engineer', fromRecruiterId: 'rec-1', fromRecruiterName: 'Rae Nolan', fromUtilization: 1.3,
      toRecruiterId: 'rec-2', toRecruiterName: 'Sam Lee', toUtilization: 0.4, rationale: 'Moves 8h', fitScoreImprovement: null, demandImpact: 8, rank: 1,
    };
    renderAt(
      <RebalanceRecommendationsV2
        recommendations={[rec]} decisions={{}} onDecide={jest.fn()} onExportCSV={jest.fn()} onCopyAgenda={jest.fn(async () => true)}
        metrics={null} recToDecisionId={{}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Process Engineer' }));
    expect(location?.pathname).toBe('/open-req-status/req-1');
    fireEvent.click(screen.getByRole('button', { name: 'Rae Nolan' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    fireEvent.click(screen.getByRole('button', { name: 'Sam Lee' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-2');
  });
});

describe('WorkloadExplainDrawerV2', () => {
  it("links the recruiter's page and each role, closing the drawer; the req header still expands", () => {
    const onClose = jest.fn();
    renderAt(<WorkloadExplainDrawerV2 isOpen onClose={onClose} recruiterSummary={summary} />);
    fireEvent.click(screen.getByRole('button', { name: 'Process Engineer: show the calculation' }));
    expect(screen.getByText('Calculation trace')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Process Engineer' }));
    expect(location?.pathname).toBe('/open-req-status/req-1');
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Recruiter page' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
