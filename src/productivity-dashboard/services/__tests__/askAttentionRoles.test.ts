/**
 * @jest-environment <rootDir>/src/productivity-dashboard/evals/askEval/utcEnvironment.js
 */
/**
 * Ask's roles needing attention are the phone's Today list: the same rule,
 * order and cut, read off a built brief in the browser and built at the
 * pack's clock on the server.
 */
import { attentionRolesFromRows, attentionRolesSection, PENDING_ATTENTION_ROLES, withAttentionRolesSection } from '../askAttentionRoles';
import { BRIEF_LIST_TOP, buildPhoneBrief, type PhoneRole } from '../phoneBriefService';
import { buildOpenReqStatus } from '../openReqBuild';
import { openReqLeadSignal } from '../openReqScan';
import type { OpenReqRow, OperationalSignal } from '../openReqStatusService';
import type { AskFactPack } from '../../types/askTypes';
import { RequisitionStatus } from '../../types/entities';
import { buildDemoRows, DEMO_SEED } from '../../../components/landing/demo/demoDataset';
import { prepareOrgRows } from '../../../shared/prepareOrgRows';
import { buildAssistantPack } from '../../../shared/assistantPackJob';
import { evalRawRows, evalStoredConfig } from '../../evals/askEval/fixture';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null, resetForecastingWorker: () => undefined }));

const signal = (id: string, title: string, count: number | null): OperationalSignal => ({ id, title, detail: 'detail', count, action: 'action' });

function role(reqId: string, title: string, condition: OpenReqRow['condition'], signals: OperationalSignal[], waiting = 0): PhoneRole {
  const row = { req: { req_id: reqId, req_title: title }, condition, signals, movementBusinessDays: 7 } as unknown as OpenReqRow;
  return { row, health: { tone: 'neutral', label: '' }, waiting: new Array(waiting).fill(null), closeToOffer: [], parked: [] } as unknown as PhoneRole;
}

describe('attentionRolesSection', () => {
  const roles = [
    role('r1', 'Data Engineer', 'Needs attention', [signal('capacity-unresolved', 'Opening count needs reconciliation', null), signal('no-movement', 'No recorded stage movement', 5), signal('stage-aging:Onsite', 'Onsite: longer than the historical comparison', 2)], 3),
    role('r2', 'Engineer (Backfill - Jane Doe)', 'Needs attention', [signal('stage-aging:Review', 'Review: longer than the historical comparison', 4)]),
    role('r3', 'Designer', 'No detected issues', []),
    role('r4', 'Recruiter', 'Needs attention', [signal('no-movement', 'No recorded stage movement', 1)]),
    role('r5', 'Analyst', 'Needs attention', [signal('no-movement', 'No recorded stage movement', 9)]),
    role('r6', 'Writer', 'Unable to assess', [signal('stage-age-missing', 'Some stage ages are unknown', 3)]),
  ];

  it('keeps the brief\'s order, the attention rule and the phone\'s cut', () => {
    const section = attentionRolesSection({ roles });
    expect(BRIEF_LIST_TOP).toBe(3);
    expect(section.available).toBe(true);
    expect(section.open_roles).toBe(6);
    expect(section.count).toBe(4);
    expect(section.top.map(r => r.req_id)).toEqual(['r1', 'r2', 'r4']);
  });

  it('carries the findings that put a role on the list, its counts, and a redacted title', () => {
    const [first, second] = attentionRolesSection({ roles }).top;
    expect(first).toEqual({
      req_id: 'r1',
      req_title: 'Data Engineer',
      // The lead is the finding Open Req Status's next step names (stage aging before no movement), then the rest.
      signals: [
        { id: 'stage-aging:Onsite', title: 'Onsite: longer than the historical comparison', count: 2 },
        { id: 'no-movement', title: 'No recorded stage movement', count: 5 },
      ],
      business_days_without_movement: 7,
      waiting: 3,
    });
    expect(second.req_title).not.toContain('Jane');
  });

  it('leads each role with the finding its Open Req next step names', () => {
    const top = attentionRolesSection({ roles }).top;
    for (const fact of top) {
      const row = roles.find(r => r.row.req.req_id === fact.req_id)!.row;
      expect(fact.signals[0]?.id).toBe(openReqLeadSignal(row)?.id);
    }
  });

  it('is pending, never empty, before the browser\'s build answers', () => {
    const pack = withAttentionRolesSection({} as AskFactPack, null);
    expect(pack.attention_roles).toEqual(PENDING_ATTENTION_ROLES);
    expect(pack.attention_roles?.pending).toBe(true);
  });
});

describe('attentionRolesFromRows (the server)', () => {
  const now = new Date('2026-12-16T17:00:00.000Z');
  const rows = buildDemoRows(now, DEMO_SEED);

  afterEach(() => jest.useRealTimers());

  it('reads the pack\'s clock, not the wall clock', () => {
    const at = (wall: string) => {
      jest.useFakeTimers('modern');
      jest.setSystemTime(new Date(wall));
      try {
        return attentionRolesFromRows(prepareOrgRows(evalRawRows(rows), evalStoredConfig(rows)), now);
      } finally {
        jest.useRealTimers();
      }
    };
    const onTheDay = at('2026-12-16T17:00:00.000Z');
    expect(onTheDay.count).toBeGreaterThan(0);
    expect(at('2027-02-03T09:00:00.000Z')).toEqual(onTheDay);
  });

  it('matches the browser\'s list when the org marks a role as a review queue', () => {
    // The browser builds Open Req Status over the store with review queues
    // kept (storeWithReviewQueues) and the brief leaves them out; the server
    // drops them at the boundary first. Every open role, marked in turn.
    const raw = evalRawRows(rows);
    const kept = prepareOrgRows(raw, evalStoredConfig(rows));
    const open = kept.requisitions.filter(req => req.status === RequisitionStatus.Open).map(req => req.req_id);
    expect(open.length).toBeGreaterThan(1);
    for (const queue of open) {
      const stored = { ...evalStoredConfig(rows), requisitionPurposes: { [queue]: 'review_queue' as const } };
      const config = prepareOrgRows(raw, stored).config;
      const build = buildOpenReqStatus(kept, config, now);
      const browser = attentionRolesSection(buildPhoneBrief({ rows: build.inventory, evidenceFor: build.pipelineEvidence, config, requisitions: kept.requisitions, users: kept.users, owedScorecards: null }));
      expect({ queue, list: attentionRolesFromRows(prepareOrgRows(raw, stored), now) }).toEqual({ queue, list: browser });
    }
  });

  it('is in the server pack, name-free and through the privacy gate', () => {
    jest.useFakeTimers('modern');
    jest.setSystemTime(now);
    const built = buildAssistantPack({ raw: evalRawRows(rows), storedConfig: evalStoredConfig(rows), orgId: 'org', orgName: 'Org', scope: 'last_90d', now });
    expect(built.violations).toEqual([]);
    expect(built.pack.attention_roles).toEqual(attentionRolesFromRows(prepareOrgRows(evalRawRows(rows), evalStoredConfig(rows)), now));
    const text = JSON.stringify(built.pack.attention_roles);
    for (const name of Array.from(new Set(rows.names.values()))) expect(text.includes(name)).toBe(false);
  });
});
