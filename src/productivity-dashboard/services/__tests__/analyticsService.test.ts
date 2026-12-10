/**
 * Tests for analyticsService — session ID generation, memoization,
 * and session_id injection into event properties.
 */

import { getOrCreateSessionId, trackEvent } from '../analyticsService';

const mockInsert = jest.fn().mockResolvedValue({ error: null });
const mockFrom = jest.fn().mockReturnValue({ insert: mockInsert });
const mockGetSession = jest.fn().mockResolvedValue({
  data: { session: { user: { id: 'user-1' } } },
});

jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    auth: { getSession: () => mockGetSession() },
    from: (...args: unknown[]) => mockFrom(...args),
  }),
}));

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  jest.clearAllMocks();

  // Re-establish mocks (CRA resetMocks: true clears them)
  mockGetSession.mockResolvedValue({
    data: { session: { user: { id: 'user-1' } } },
  });
  mockFrom.mockReturnValue({ insert: mockInsert });
  mockInsert.mockResolvedValue({ error: null });
});

describe('getOrCreateSessionId', () => {
  it('generates a session ID with sess_ prefix', () => {
    const id = getOrCreateSessionId();
    expect(id).toMatch(/^sess_/);
  });

  it('returns the same ID on subsequent calls', () => {
    const id1 = getOrCreateSessionId();
    const id2 = getOrCreateSessionId();
    expect(id1).toBe(id2);
  });

  it('restores session ID from sessionStorage', () => {
    sessionStorage.setItem('platovue_session_id', 'sess_existing_123');
    const id = getOrCreateSessionId();
    expect(id).toBe('sess_existing_123');
  });

  it('generates new ID when sessionStorage is empty', () => {
    expect(sessionStorage.getItem('platovue_session_id')).toBeNull();
    const id = getOrCreateSessionId();
    expect(id).toBeTruthy();
    expect(sessionStorage.getItem('platovue_session_id')).toBe(id);
  });
});

describe('trackEvent', () => {
  it('injects session_id into event_properties', async () => {
    localStorage.setItem('current_org_id', 'org-1');
    const sessionId = getOrCreateSessionId();

    trackEvent('tab_view', { tab: 'capacity' });

    // trackEvent is fire-and-forget async — flush microtasks
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(mockFrom).toHaveBeenCalledWith('product_analytics');
    expect(mockInsert).toHaveBeenCalledTimes(1);

    const insertArg = mockInsert.mock.calls[0][0];
    expect(insertArg.event_type).toBe('tab_view');
    expect(insertArg.event_properties.session_id).toBe(sessionId);
    expect(insertArg.event_properties.tab).toBe('capacity');
  });

  it('includes session_id even when no extra properties are passed', async () => {
    localStorage.setItem('current_org_id', 'org-1');

    trackEvent('capacity_planning_started');

    await new Promise(resolve => setTimeout(resolve, 50));

    const insertArg = mockInsert.mock.calls[0][0];
    expect(insertArg.event_properties.session_id).toBeTruthy();
    expect(insertArg.event_properties.session_id).toMatch(/^sess_/);
  });
});
