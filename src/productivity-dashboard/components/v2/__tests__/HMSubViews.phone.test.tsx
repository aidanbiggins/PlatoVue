/**
 * The Hiring managers sub-views on a phone. The page's picker already names
 * the view, so Req scorecard and Pending actions lead with their search and
 * keep their count (and the as-of date) beside it; how to read each view is
 * in the page's help, not under the list. On Pending actions the pressed tile
 * is the filter (tap it again for all), with no banner dropping in above the
 * queue and no instruction under the tiles. On Overview, who is shown is said
 * once, by the page's floating bar.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { HMScorecardV2 } from '../HMScorecardV2';
import { HMActionQueueV2 } from '../HMActionQueueV2';
import { HMOverviewV2 } from '../HMOverviewV2';
import { HMActionType, HMDecisionBucket, StallReasonCode, type HMPendingAction, type HMReqRollup, type HMRollup } from '../../../types/hmTypes';
import type { Candidate } from '../../../types/entities';
import { evidenceLookup } from '../../../services/evidenceRows';
import { HIRING_MANAGERS_PAGE_HELP } from '../../../help/pageHelp';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../contexts/DataMaskingContext', () => {
  // Stable, as the real provider's useCallback is: the queue's paging resets on it.
  const masking = { mask: (value: string) => value, isMasked: false };
  return { useMask: () => masking, useDataMasking: () => ({ ...masking, toggleMasking: () => {} }) };
});
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: () => {} }) }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));
jest.mock('../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: () => Promise.resolve({ names: new Map(), status: 'ok' }),
  organizationHasCandidateNames: () => Promise.resolve(false),
}));

const evidence = { candidateById: new Map<string, Candidate>(), lookup: evidenceLookup([], []), rangeLabel: 'Selected period', asOfLabel: 'Sep 11, 2026' };

const EMPTY_BUCKETS = Object.fromEntries(Object.values(HMDecisionBucket).map(b => [b, 0])) as Record<HMDecisionBucket, number>;
const rollup = (reqId: string): HMReqRollup => ({
  reqId, reqNumber: reqId, reqTitle: `Role ${reqId}`, hmUserId: 'hm_1', hmName: 'HM One', function: 'Engineering', level: 'IC3',
  location: 'Eugene', recruiterId: 'rec_1', recruiterName: 'Rec One', reqAgeDays: 10, lastMovementDate: null, daysSinceLastMovement: 3,
  pipelineDepth: 5, candidatesByBucket: { ...EMPTY_BUCKETS }, riskFlags: [],
  primaryStallReason: { code: StallReasonCode.NONE, explanation: 'Progressing', evidence: '' },
} as unknown as HMReqRollup);

const action = (i: number, actionType: HMActionType): HMPendingAction => ({
  actionType, hmUserId: 'hm_1', hmName: 'HM One', reqId: `req-${i}`, reqNumber: `JR${i}`, reqTitle: `Role ${i}`,
  candidateId: `gh-app-${i}`, triggerDate: new Date('2026-08-01T12:00:00Z'), daysWaiting: 10, daysOverdue: 8,
  suggestedAction: 'Submit interview feedback for this candidate.',
} as HMPendingAction);

describe('Req scorecard on a phone', () => {
  it('leads with the search, the count and its date beside it; how to read it is in the page help, not on screen', () => {
    render(<HMScorecardV2 reqRollups={[rollup('R1'), rollup('R2')]} selectedHmUserIds={new Set()} evidence={evidence} />);
    expect(screen.queryByText('Open requisitions scorecard')).toBeNull();
    const search = screen.getByRole('searchbox', { name: 'Search requisitions' });
    const count = screen.getByText('2 reqs');
    expect(search.closest('.flex.items-center.gap-3')!.contains(count)).toBe(true);
    expect(screen.getByText('As of Sep 11, 2026')).toBeTruthy();
    expect(screen.queryByText(/See which roles need attention/)).toBeNull();
    expect(HIRING_MANAGERS_PAGE_HELP.whatYouSee).toContain('estimated fill is a rough planning date, not a commitment');
  });
});

describe('Pending actions on a phone', () => {
  it('has no banner when a tile filters; the pressed tile is the filter, and how to use it is in the page help', () => {
    render(<HMActionQueueV2 actions={[action(1, HMActionType.FEEDBACK_DUE), action(2, HMActionType.REVIEW_DUE)]} selectedHmUserIds={new Set()} evidence={evidence} />);
    expect(screen.queryByText('Tap to filter')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Feedback due/ }));
    expect(screen.queryByRole('button', { name: 'Clear filter' })).toBeNull();
    expect(screen.queryByText(/^Showing:/)).toBeNull();
    expect(screen.queryByText('Tap again for all')).toBeNull();
    // The filter is on: only the feedback action is listed.
    expect(screen.getByText('Role 1')).toBeTruthy();
    expect(screen.queryByText('Role 2')).toBeNull();
    expect(screen.queryByText('Pending actions queue')).toBeNull();
    const search = screen.getByRole('searchbox', { name: 'Search pending actions' });
    expect(search.closest('.flex.items-center.gap-3')!.contains(screen.getByText('1 actions'))).toBe(true);
    expect(screen.queryByText(/^Who is waiting, what needs to happen/)).toBeNull();
    expect(HIRING_MANAGERS_PAGE_HELP.whatYouSee).toContain('A tile filters the queue to that kind of action (select it again for all)');
  });
});

describe('Overview on a phone', () => {
  const hm = (id: string, name: string) => ({
    hmUserId: id, hmName: name, team: 'Eng', totalOpenReqs: 2, totalActiveCandidates: 4, pendingActionsCount: 1, feedbackDueCount: 1,
    reviewDueCount: 0, decisionDueCount: 0, reqsWithRiskFlags: 0, pendingActions: [], activeCandidateIds: [], riskFlaggedReqIds: [],
    latencyMetrics: { feedbackLatency: { median: 1, samples: [] }, reviewLatency: { median: 1, samples: [] }, decisionLatency: { median: 1, samples: [] } },
  } as unknown as HMRollup);

  it('drops the banner over the tiles and the leaderboard Clear; the page bar says who is shown', () => {
    render(<HMOverviewV2 hmRollups={[hm('hm_1', 'HM One'), hm('hm_2', 'HM Two')]} onToggleHM={() => {}} selectedHmUserIds={new Set(['hm_1'])} onClearSelection={() => {}} evidence={evidence} />);
    expect(screen.queryByText(/Showing stats for/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
    // The badge stays as a label; the tiles still say they are narrowed.
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(screen.getAllByText('Selected').length).toBeGreaterThan(0);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('folds Speed & benchmarks as a bare row, as most pages do, with its body as the card', () => {
    render(<HMOverviewV2 hmRollups={[hm('hm_1', 'HM One')]} onToggleHM={() => {}} selectedHmUserIds={new Set()} onClearSelection={() => {}} evidence={evidence} />);
    const fold = screen.getByRole('button', { name: /^Speed & benchmarks/ });
    expect(fold.closest('.glass-panel')).toBeNull();
    // The fold's row carries the panel's "?", as the desktop header does.
    expect(screen.getAllByRole('button', { name: 'What the speed figures show' })).toHaveLength(2);
    fireEvent.click(fold);
    expect(screen.getByRole('button', { name: /^Median feedback wait/ }).closest('.glass-panel')).not.toBeNull();
  });

  it('leaves rows unpickable when the Hiring managers filter is locked', () => {
    const onToggle = jest.fn();
    render(<HMOverviewV2 hmRollups={[hm('hm_1', 'HM One')]} onToggleHM={onToggle} selectedHmUserIds={new Set()} onClearSelection={() => {}} canPick={false} evidence={evidence} />);
    expect(screen.queryByText('Each number opens its rows.')).toBeNull();
    fireEvent.click(screen.getByText('HM One'));
    expect(onToggle).not.toHaveBeenCalled();
  });
});
