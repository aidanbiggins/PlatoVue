// The context's bookedKits (R3, docs/unbooked-interviews-2026-10-11.md) are
// the kits booked anywhere in the loaded data: a kit booked only on a
// review-queue role is still booked, so Open Req Status (which keeps the
// queues) and the hiring surfaces never drop that kit's scorecards as a
// review step.
import { act, renderHook } from '@testing-library/react';
import { DashboardProvider, useDashboard } from '../useDashboardContext';
import { DEFAULT_CONFIG } from '../../types/config';
import { EventType, type Event, type Requisition } from '../../types';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-a' }, canImportData: true }) }));
jest.mock('../../services/configService', () => ({ saveOrgConfig: jest.fn() }));
jest.mock('../../services', () => ({}));
jest.mock('../../services/dbService', () => ({}));
jest.mock('../useLoadingOperations', () => ({ useLoadingOperations: () => ({}) }));
jest.mock('../useMetricsCalculation', () => ({ useMetricsCalculation: () => ({}) }));
jest.mock('../useDataLifecycle', () => ({ useDataLifecycle: () => ({}) }));
jest.mock('../useEventGeneration', () => ({ useEventGeneration: () => ({ needsEventGeneration: false }) }));
jest.mock('../useIcimsEventSynthesis', () => ({ useIcimsEventSynthesis: () => ({}) }));
jest.mock('../../contexts/AiContext', () => {
  const react = require('react');
  return { AiContext: react.createContext({ aiConfig: {}, aiEnabled: false }) };
});

const req = (req_id: string) => ({ req_id, req_title: req_id, status: 'Open', opened_at: new Date(2026, 8, 1) } as unknown as Requisition);
const booking = (req_id: string, kit: string): Event => ({
  event_id: `b-${req_id}`,
  candidate_id: `cand-${req_id}`,
  req_id,
  event_type: EventType.INTERVIEW_SCHEDULED,
  from_stage: null,
  to_stage: 'HM_SCREEN',
  actor_user_id: 'gh-recruiter-1',
  event_at: new Date(2026, 8, 3, 10),
  metadata_json: JSON.stringify({ interview_name: kit, gh_interview_id: 1, interviewer_ids: ['gh-hm-1'] }),
} as Event);

it('counts a kit booked only on a review-queue role as booked', () => {
  const { result } = renderHook(() => useDashboard(), { wrapper: DashboardProvider });
  act(() => {
    result.current.dispatch({ type: 'SET_CONFIG', payload: { ...DEFAULT_CONFIG, requisitionPurposes: { 'req-q': 'review_queue' } } });
    result.current.dispatch({
      type: 'IMPORT_DATA',
      payload: {
        requisitions: [req('req-q'), req('req-h')],
        candidates: [],
        events: [booking('req-q', 'Write-Up Interview'), booking('req-h', 'Hiring Manager Screen')],
        users: [],
      },
    });
  });
  // The hiring store drops the queue's rows; the kit set does not.
  expect(result.current.state.dataStore.events.map(e => e.req_id)).toEqual(['req-h']);
  expect([...result.current.bookedKits].sort()).toEqual(['hiring manager screen', 'write-up interview']);
});
