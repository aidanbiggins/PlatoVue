/**
 * `/ask`'s workspace pack: the whole-dataset pass runs once, and a Juicebox
 * outreach publish (a status check, a sync) merges its section on top
 * without running that pass again. The outreach people carry the base
 * pack's own labels.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { AskPlatoVueV2 } from '../AskPlatoVueV2';
import { ASSISTANT_CANVAS_HELP } from '../assistant/assistantCanvasHelp';
import { buildAnonymizationMaps, buildSimpleFactPack, checkFactPackForPII } from '../../../services/askFactPackService';
import { buildOutreachSummary } from '../../../services/outreachService';
import { DEFAULT_CONFIG } from '../../../types/config';
import {
  CanonicalStage, Function, HeadcountType, LocationRegion, LocationType, RequisitionStatus, UserRole,
  type Requisition, type User,
} from '../../../types/entities';
import type { PaceReport } from '../../../services/paceService';
import { HMActionType, type HMPendingAction } from '../../../types/hmTypes';
import type { AskFactPack } from '../../../types/askTypes';
import type { OutreachSnapshot, OutreachSummary } from '../../../types/outreach';
import type { SourcingActivityRow } from '../../../services/juiceboxIntegrationService';

jest.mock('../../../services/askFactPackService', () => {
  const actual = jest.requireActual('../../../services/askFactPackService');
  return { ...actual, buildSimpleFactPack: jest.fn() };
});

// The Hiring Blueprint section waits for the shared benchmarks pass; these tests do not run it.
jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));
jest.mock('../../../hooks/useForecastingBenchmarks', () => ({ useForecastingBenchmarks: () => ({ benchmarks: null, status: 'idle' }) }));

let mockOutreach: OutreachSummary | null = null;
jest.mock('../../../hooks/useOutreach', () => ({ useOutreach: () => mockOutreach }));
// Outreach by company reads its own tables; here it has nothing, so the pack is the outreach pack.
jest.mock('../../../hooks/useCompanyOutreach', () => ({ useCompanyOutreach: () => ({ state: 'idle', summary: null, error: null, reload: () => undefined }) }));

const mockCanvasPacks: AskFactPack[] = [];
// The canvas draws the page header; the stub draws the real one with the
// shell's header actions, so the shell's own header parts can be checked.
jest.mock('../assistant/AssistantCanvas', () => ({
  AssistantCanvas: ({ pack, headerActions }: { pack: AskFactPack; headerActions?: React.ReactNode }) => {
    mockCanvasPacks.push(pack);
    const { SubViewHeader } = jest.requireActual('../SubViewHeader');
    return <SubViewHeader title="Ask PlatoVue" question="Ask a question about your data" actions={headerActions} />;
  },
}));

const mockMask = (value: string) => value;
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: mockMask }) }));
// The queue is composed as Command Center composes it; no manual actions here.
jest.mock('../../../services/actionQueueService', () => ({ ...jest.requireActual('../../../services/actionQueueService'), loadManualActions: () => [] }));

const USERS: User[] = [
  { user_id: 'u-amy', name: 'Amy', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'amy@company.test' },
  { user_id: 'u-bob', name: 'Bob', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'bob@company.test' },
];

// One state object for every render, so only outreach changes between them.
const mockDashboard = {
  isAiEnabled: false,
  state: {
    dataStore: {
      requisitions: [],
      candidates: [],
      events: [],
      users: USERS,
      config: DEFAULT_CONFIG,
      dataHealth: { overallHealthScore: 90 },
      dataVersion: 'dataset_test',
      lastImportAt: null,
    },
    filters: {
      dateRange: { startDate: new Date('2026-09-01T00:00:00Z'), endDate: new Date('2026-09-30T23:59:59Z') },
      useWeighted: false,
      normalizeByLoad: false,
    },
    hmFriction: [],
    ccWorkerData: { pendingActions: [] },
    workerCCDone: true,
    loadingState: { hasOverviewMetrics: true },
    overview: {},
  },
};
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));

const NOW = new Date('2026-09-30T15:00:00Z');
const SYNCED_AT = '2026-09-30T13:00:00Z';
const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: '2026-09-21', recruiter_key: 'jb-bob', recruiter_email: 'bob@company.test', recruiter_name: 'Bob', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
const summaryOf = (rows: SourcingActivityRow[]) => {
  const snapshot: OutreachSnapshot = {
    orgId: 'org-1', available: true,
    connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null },
    connectionError: null, rows, weeks: [{ week_start: '2026-09-21', synced_at: SYNCED_AT, truncated: false }],
    rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT,
  };
  return buildOutreachSummary({ snapshot, window: { kind: 'recent', count: 1 }, filters: null, users: USERS, now: NOW });
};

beforeEach(() => {
  mockCanvasPacks.length = 0;
  mockOutreach = null;
  const actual = jest.requireActual('../../../services/askFactPackService');
  jest.mocked(buildSimpleFactPack).mockImplementation(actual.buildSimpleFactPack);
});

describe('AskPlatoVueV2 workspace pack', () => {
  it('merges an outreach publish without running the whole-dataset pass again', () => {
    mockOutreach = summaryOf([row({ contacted: 40 })]);
    const { rerender } = render(<AskPlatoVueV2 />);
    expect(buildSimpleFactPack).toHaveBeenCalledTimes(1);
    expect(mockCanvasPacks[mockCanvasPacks.length - 1].outreach?.totals?.contacted).toBe(40);

    // The store publishes again (a sync landed): a new summary, the same dashboard.
    mockOutreach = summaryOf([row({ contacted: 40 }), row({ recruiter_key: 'jb-amy', recruiter_email: 'amy@company.test', contacted: 25 })]);
    rerender(<AskPlatoVueV2 />);
    expect(buildSimpleFactPack).toHaveBeenCalledTimes(1);
    const pack = mockCanvasPacks[mockCanvasPacks.length - 1];
    expect(pack.outreach?.totals?.contacted).toBe(65);
    expect(pack.meta.capability_flags.has_outreach_data).toBe(true);
  });

  it("labels outreach people with the base pack's own labels", () => {
    mockOutreach = summaryOf([row({ contacted: 40 })]);
    render(<AskPlatoVueV2 />);
    const pack = mockCanvasPacks[mockCanvasPacks.length - 1];
    expect(pack.outreach?.people[0].anonymized_label).toBe(buildAnonymizationMaps(USERS, []).recruiters.get('u-bob'));
  });

  it('keeps the base pack when there is no outreach summary', () => {
    render(<AskPlatoVueV2 />);
    const pack = mockCanvasPacks[mockCanvasPacks.length - 1];
    expect(pack.outreach).toBeUndefined();
    expect(pack.meta.capability_flags.has_outreach_data).toBe(false);
  });

  it("hands the pack the store's snapshots, so bottlenecks take the snapshot path where the Bottlenecks page does", () => {
    const store = mockDashboard.state.dataStore as Record<string, unknown>;
    const snapshots = [{ id: 'snap1' }];
    const snapshotEvents = [{ id: 'sev1' }];
    store.snapshots = snapshots;
    store.snapshotEvents = snapshotEvents;
    try {
      render(<AskPlatoVueV2 />);
      const context = jest.mocked(buildSimpleFactPack).mock.calls[0][0];
      expect(context.snapshots).toBe(snapshots);
      expect(context.snapshotEvents).toBe(snapshotEvents);
    } finally {
      delete store.snapshots;
      delete store.snapshotEvents;
    }
  });
});

describe('AskPlatoVueV2 action queue: not loaded vs loaded and empty', () => {
  const state = mockDashboard.state as Record<string, unknown>;
  const env = process.env as Record<string, string | undefined>;

  it('passes no queue while the worker is still running, and an empty one once it has finished', () => {
    const was = { ccWorkerData: state.ccWorkerData, workerCCDone: state.workerCCDone, nodeEnv: env.NODE_ENV };
    try {
      // Production waits for the worker: until it finishes, the queue is not loaded.
      env.NODE_ENV = 'production';
      state.ccWorkerData = null;
      state.workerCCDone = false;
      const { unmount } = render(<AskPlatoVueV2 />);
      const running = jest.mocked(buildSimpleFactPack).mock.calls[0][0];
      expect(running.actionQueue).toBeUndefined();
      expect(mockCanvasPacks[mockCanvasPacks.length - 1].actions.available).toBe(false);
      unmount();

      // Finished with nothing open: loaded and empty.
      jest.mocked(buildSimpleFactPack).mockClear();
      state.ccWorkerData = { pendingActions: [] };
      state.workerCCDone = true;
      render(<AskPlatoVueV2 />);
      const done = jest.mocked(buildSimpleFactPack).mock.calls[0][0];
      expect(done.actionQueue).toEqual([]);
      const pack = mockCanvasPacks[mockCanvasPacks.length - 1];
      expect(pack.actions.available).toBe(true);
      expect(pack.actions.note).toBe('There are no open actions in this scope.');
    } finally {
      env.NODE_ENV = was.nodeEnv;
      state.ccWorkerData = was.ccWorkerData;
      state.workerCCDone = was.workerCCDone;
    }
  });

  it('counts the queue Command Center shows: pace actions too, so no HM action is not "no open actions"', () => {
    const store = mockDashboard.state.dataStore as Record<string, unknown>;
    const was = { ccWorkerData: state.ccWorkerData, requisitions: store.requisitions };
    const req: Requisition = {
      req_id: 'REQ-1', req_title: 'Software Engineer', function: Function.Engineering, job_family: 'Engineering', level: 'L4',
      location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
      comp_band_min: null, comp_band_max: null, opened_at: new Date('2026-08-01T00:00:00Z'), closed_at: null,
      status: RequisitionStatus.Open, hiring_manager_id: null, recruiter_id: 'u-amy', business_unit: null,
      headcount_type: HeadcountType.New, priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false,
    };
    const pace: PaceReport = {
      asOf: NOW,
      lines: [{ stage: CanonicalStage.SCREEN, days: 5, source: 'hires', hires: 20 }],
      behind: [{ candidateId: 'cand-1', reqId: 'REQ-1', stage: CanonicalStage.SCREEN, since: new Date('2026-09-20T00:00:00Z'), days: 10 }],
      measured: {},
      unknownStart: 0,
    };
    try {
      store.requisitions = [req];
      state.ccWorkerData = { pendingActions: [], pace };
      render(<AskPlatoVueV2 />);
      const pack = mockCanvasPacks[mockCanvasPacks.length - 1];
      expect(pack.actions.available).toBe(true);
      expect(pack.actions.note).toBeUndefined();
      expect(pack.control_tower.action_summary.total_open).toBe(1);
      expect(pack.actions.by_owner_type.recruiter).toBe(1);
      // A pace action is about waiting candidates: the pack names none of them.
      expect(checkFactPackForPII(pack)).toEqual([]);
      expect(JSON.stringify(pack)).not.toContain('cand-1');

      // An HM action (built as Command Center builds it) carries no candidate either.
      mockCanvasPacks.length = 0;
      const hm: HMPendingAction = {
        actionType: HMActionType.FEEDBACK_DUE, hmUserId: 'u-bob', hmName: 'Bob', reqId: 'REQ-1', reqTitle: 'Software Engineer',
        candidateId: 'cand-zq7731', atsCandidateId: 'ats-zq7731', triggerDate: new Date('2026-09-25T00:00:00Z'),
        daysWaiting: 5, daysOverdue: 2, suggestedAction: 'Submit interview feedback',
      };
      state.ccWorkerData = { pendingActions: [hm], pace };
      render(<AskPlatoVueV2 />);
      const withHm = mockCanvasPacks[mockCanvasPacks.length - 1];
      expect(withHm.control_tower.action_summary.total_open).toBe(2);
      expect(withHm.actions.by_owner_type.hiring_manager).toBe(1);
      expect(checkFactPackForPII(withHm)).toEqual([]);
      expect(JSON.stringify(withHm)).not.toMatch(/zq7731|cand-1/);
    } finally {
      state.ccWorkerData = was.ccWorkerData;
      store.requisitions = was.requisitions;
    }
  });
});

describe('AskPlatoVueV2 header', () => {
  it('sets Export data pack with the header actions; what it holds is in the page\'s help, not a line under the title', () => {
    render(<AskPlatoVueV2 />);
    const heading = screen.getByRole('heading', { level: 1, name: 'Ask PlatoVue' });
    const exportButton = screen.getByRole('button', { name: 'Export data pack' });
    expect(heading.compareDocumentPosition(exportButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/^Export data pack: summary numbers only/)).toBeNull();
    // The canvas's "?" opens ASSISTANT_CANVAS_HELP (the stub above draws no help).
    expect(ASSISTANT_CANVAS_HELP.whatYouSee).toMatch(/Export data pack downloads summary numbers only: people appear as Recruiter N and Manager N, and there are no candidate names\./);
  });
});
