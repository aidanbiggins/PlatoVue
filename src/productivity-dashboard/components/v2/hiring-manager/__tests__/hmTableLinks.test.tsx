/**
 * In the Hiring managers and HM friction tables, a hiring manager's name
 * opens their page and a role's name opens the role page, each saying where
 * Back goes; any other click on the row still does what it did (opens the
 * row's rows, or picks the manager).
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { HMScorecardV2 } from '../../HMScorecardV2';
import { HMActionQueueV2 } from '../../HMActionQueueV2';
import { HMOverviewV2 } from '../../HMOverviewV2';
import { HMFrictionTabV2 } from '../../HMFrictionTabV2';
import { evidenceLookup } from '../../../../services/evidenceRows';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { HMActionType, HMDecisionBucket, StallReasonCode, type HMPendingAction, type HMReqRollup, type HMRollup } from '../../../../types/hmTypes';
import type { HiringManagerFriction } from '../../../../types/metrics';
import type { Requisition } from '../../../../types/entities';
import type { HMEvidenceContext } from '../../HiringManagersTabV2';

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../evidence', () => ({ useEvidence: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn(() => false) }));
jest.mock('../../common/CandidateLabel', () => ({
  CandidateNamesScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  CandidateNamesNotice: () => null,
  useCandidateNamesScope: () => ({ status: 'off' }),
  CandidateLabel: ({ candidateId }: { candidateId: string }) => <span>{`Application ${candidateId}`}</span>,
}));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../../../../services', () => ({ exportHMFrictionCSV: jest.fn() }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useEvidence } = jest.requireMock('../../evidence') as { useEvidence: jest.Mock };
const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };

let openEvidence: jest.Mock;
let here = { pathname: '', state: null as unknown };
function Probe() { const location = useLocation(); here = { pathname: location.pathname, state: location.state }; return null; }
const inRouter = (node: React.ReactNode, at = '/diagnose/hiring-managers') => render(
  <MemoryRouter initialEntries={[at]}>
    <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
  </MemoryRouter>,
);
const evidence: HMEvidenceContext = { candidateById: new Map(), lookup: evidenceLookup([], []), rangeLabel: 'Aug 3 – Nov 1, 2026', asOfLabel: 'Nov 1, 2026' };
const BUCKETS = Object.fromEntries(Object.values(HMDecisionBucket).map(b => [b, 0])) as Record<HMDecisionBucket, number>;
const BUCKET_IDS = Object.fromEntries(Object.values(HMDecisionBucket).map(b => [b, []])) as unknown as Record<HMDecisionBucket, string[]>;

beforeEach(() => {
  openEvidence = jest.fn();
  useEvidence.mockReturnValue({ openEvidence, closeEvidence: jest.fn() });
});

describe('Req scorecard', () => {
  const rollup = {
    reqId: 'r1', reqNumber: 'JR-1', reqTitle: 'Build Engineer', hmUserId: 'gh-hm-8', hmName: 'Hank Manager', function: 'Eng', level: 'L4', location: 'Eugene',
    recruiterId: 'rec-1', recruiterName: 'Riley', reqAgeDays: 10, lastMovementDate: null, daysSinceLastMovement: 2, pipelineDepth: 4,
    candidatesByBucket: BUCKETS, activeCandidateIds: [], candidateIdsByBucket: BUCKET_IDS, hmDecisionNoteById: {}, riskFlags: [],
    primaryStallReason: { code: StallReasonCode.NONE, explanation: '', evidence: '', priority: 3 }, forecast: null,
  } as HMReqRollup;

  it('opens the hiring manager and the role from their names, and the row\'s candidates from anywhere else', () => {
    inRouter(<HMScorecardV2 reqRollups={[rollup]} selectedHmUserIds={new Set()} evidence={evidence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hank Manager' }));
    expect(here).toEqual({ pathname: '/diagnose/hiring-managers/gh-hm-8', state: { from: '/diagnose/hiring-managers', fromLabel: 'Hiring managers' } });
    expect(openEvidence).not.toHaveBeenCalled();
  });

  it('below 768px keeps the names as links beside the card\'s own button, never inside it', () => {
    const { useIsMobile } = jest.requireMock('../../../../hooks/useIsMobile') as { useIsMobile: jest.Mock };
    useIsMobile.mockReturnValue(true);
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      inRouter(<HMScorecardV2 reqRollups={[rollup]} selectedHmUserIds={new Set()} evidence={evidence} />);
      expect(screen.queryByRole('table')).toBeNull();
      expect(errors.mock.calls.some(call => /validateDOMNesting|cannot be a descendant|cannot contain a nested/.test(String(call[0])))).toBe(false);
      const names = screen.getAllByRole('button', { name: 'Hank Manager' });
      expect(names.every(name => name.parentElement?.closest('button') === null)).toBe(true);
      fireEvent.click(names[0]);
      expect(here.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    } finally {
      errors.mockRestore();
      useIsMobile.mockReturnValue(false);
    }
  });

  it('opens the role page from the role name', () => {
    inRouter(<HMScorecardV2 reqRollups={[rollup]} selectedHmUserIds={new Set()} evidence={evidence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Build Engineer' }));
    expect(here.pathname).toBe('/open-req-status/r1');
    expect(openEvidence).not.toHaveBeenCalled();
  });
});

describe('Pending actions', () => {
  const action: HMPendingAction = { actionType: HMActionType.REVIEW_DUE, hmUserId: 'gh-hm-8', hmName: 'Hank Manager', reqId: 'r1', reqTitle: 'Build Engineer', candidateId: 'c1', triggerDate: new Date('2026-10-20'), daysWaiting: 5, daysOverdue: 2, suggestedAction: 'Review the resume' };

  it('opens the hiring manager from the name; the row still opens the action', () => {
    inRouter(<HMActionQueueV2 actions={[action]} selectedHmUserIds={new Set()} evidence={evidence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hank Manager' }));
    expect(here.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    expect(openEvidence).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Application c1'));
    expect(openEvidence).toHaveBeenCalledTimes(1);
  });
});

describe('Hiring manager leaderboard', () => {
  const hm = {
    hmUserId: 'gh-hm-8', hmName: 'Hank Manager', team: 'Sales', managerUserId: null, totalOpenReqs: 2, totalClosedReqs: 0, reqsWithRiskFlags: 0,
    openReqIds: ['r1', 'r2'], riskFlaggedReqIds: [], totalActiveCandidates: 3, candidatesByBucket: BUCKETS, activeCandidateIds: [],
    pendingActionsCount: 1, feedbackDueCount: 0, reviewDueCount: 1, decisionDueCount: 0, pendingActions: [],
    latencyMetrics: { feedbackLatency: { median: null, samples: [] }, reviewLatency: { median: null, samples: [] } }, peerComparison: null, functionMix: {}, levelMix: {},
  } as unknown as HMRollup;

  it('opens their page from the name; the row still picks them', () => {
    const onToggleHM = jest.fn();
    inRouter(<HMOverviewV2 hmRollups={[hm]} onToggleHM={onToggleHM} selectedHmUserIds={new Set()} onClearSelection={jest.fn()} evidence={evidence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hank Manager' }));
    expect(here.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    expect(onToggleHM).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Sales'));
    expect(onToggleHM).toHaveBeenCalledWith('gh-hm-8');
  });
});

describe('HM friction', () => {
  const NOW = new Date('2026-10-31T12:00:00');
  const req = { req_id: 'r1', req_title: 'Build Engineer', status: 'Open', hiring_manager_id: 'gh-hm-8', recruiter_id: 'rec-1', business_unit: 'Sales', opened_at: new Date('2026-09-01'), closed_at: null } as unknown as Requisition;
  const friction = {
    hmId: 'gh-hm-8', hmName: 'Hank Manager', reqsInRange: 1, feedbackLatencyMedian: 24, decisionLatencyMedian: 48, decisionSampleSize: 2, feedbackSampleSize: 2,
    openDecisions: { count: 0, medianWaitDays: null, maxWaitDays: null }, missingFeedback: { count: 0, ofInterviews: 2, medianDaysOverdue: null },
    offerAcceptanceRate: null, hmWeight: 1, hmWeightDefaultReason: 'few_loops', loopCount: 1,
    composition: { activeTimeHours: 100, feedbackLatencyHours: 24, decisionLatencyHours: 48, totalLatencyHours: 72, timeTaxPercent: 42, stageBreakdown: { sourcingHours: 10, screeningHours: 10, hmReviewHours: 10, interviewHours: 10, feedbackHours: 24, decisionHours: 48 } },
    evidence: { feedbackWaits: [], decisionWaits: [], openDecisions: [], missingFeedback: [] },
  } as unknown as HiringManagerFriction;

  it('opens their page from the name in the page\'s own tables', () => {
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions: [req], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: NOW },
        filters: { dateRange: { startDate: new Date('2026-08-01'), endDate: NOW }, useWeighted: false, normalizeByLoad: false },
        hmFriction: [friction],
      },
    });
    inRouter(<HMFrictionTabV2 />, '/diagnose/hiring-managers');
    const links = screen.getAllByRole('button', { name: 'Hank Manager' });
    expect(links.length).toBeGreaterThan(0);
    fireEvent.click(links[links.length - 1]);
    expect(here).toEqual({ pathname: '/diagnose/hiring-managers/gh-hm-8', state: { from: '/diagnose/hiring-managers', fromLabel: 'HM friction' } });
  });
});
