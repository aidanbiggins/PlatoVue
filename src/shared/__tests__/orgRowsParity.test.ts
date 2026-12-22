// Parity harness for the server boundary (docs/mcp-server-plan-2026-10-08.md §8).
//
// A number a server computes must equal the number the user's screen shows
// for the same rows and window. The browser takes rows through
// ingestPipeline (transform, enrich) and the provider (removed applications,
// review queues, source filter); prepareOrgRows must produce the same rows,
// the same fact pack and the same benchmark measures.

import { openReqParityFixture, PARITY_CUTOFF } from '../../productivity-dashboard/services/__tests__/fixtures/openReqParityFixture';
import { transformRawData } from '../../productivity-dashboard/services/rowTransform';
import { runEnrichmentPipeline } from '../../productivity-dashboard/services/enrichment';
import { withoutUndoneOffers } from '../../productivity-dashboard/services/undoneOffers';
import { withoutRemovedApplications } from '../../productivity-dashboard/services/removedInAts';
import { reviewQueueIds, withoutReviewQueues } from '../../productivity-dashboard/services/requisitionPurpose';
import { applySourceFilter } from '../../productivity-dashboard/services/sourceFilter';
import { liveConfig } from '../../productivity-dashboard/services/liveLeaderView';
import { buildSimpleFactPack } from '../../productivity-dashboard/services/askFactPackService';
import { serverColumns } from '../../productivity-dashboard/services/tableColumns';
import type { Candidate, Event, Requisition, User } from '../../productivity-dashboard/types/entities';
import { computeBenchmarkMeasures } from '../benchmarkMetrics';
import { applyDataBoundary, prepareOrgRows } from '../prepareOrgRows';
import { bookedKitsOf } from '../../productivity-dashboard/services/interviewCalendarService';
import { measuresFromRawRows } from '../benchmarkJob';
import type { RawOrgRows } from '../orgRowsLoader';

/** Typed fixture rows as the database would hand them to a loader: ISO dates, jsonb metadata, the table's column names. */
function wireRows(fixture: { requisitions: Requisition[]; candidates: Candidate[]; events: Event[]; users: User[] }): RawOrgRows {
  const wire = <T,>(row: T) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
  return {
    requisitions: fixture.requisitions.map(wire),
    candidates: fixture.candidates.map(c => {
      const { offer_declined_at, name: _name, ...rest } = wire(c);
      return { ...rest, offer_rejected_at: offer_declined_at ?? null };
    }),
    events: fixture.events.map(e => {
      const { metadata_json, ...rest } = e as unknown as Record<string, unknown>;
      return { ...wire(rest), metadata: metadata_json ? JSON.parse(metadata_json as string) : null };
    }),
    users: fixture.users.map(wire),
  };
}

/** The browser's path, step by step, as ingestPipeline.ingestSync and the provider hooks run it. */
function browserPath(raw: RawOrgRows, stored: Record<string, unknown>, sources?: string[]) {
  const data = transformRawData(raw.requisitions, raw.candidates, raw.events, raw.users);
  const enriched = runEnrichmentPipeline({ requisitions: data.requisitions, candidates: data.candidates, events: data.events, users: data.users });
  const store = { requisitions: enriched.requisitions, candidates: enriched.candidates, events: data.events, users: enriched.users };
  const config = liveConfig(stored);
  const present = withoutUndoneOffers(withoutRemovedApplications(store));
  // The provider asks the kits ever booked of presentDataStore: review queues still in.
  const bookedKits = bookedKitsOf(present.events);
  const hiring = withoutReviewQueues(present, reviewQueueIds(config));
  return { ...applySourceFilter(hiring, sources), config, bookedKits };
}

/** Fields that record when something was built, not what it says. */
const CLOCK_KEYS = new Set(['generated_at', 'generatedAt', 'as_of', 'asOf', 'computed_at', 'computedAt', 'durationMs']);
function withoutClocks<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(withoutClocks) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (!CLOCK_KEYS.has(k)) out[k] = withoutClocks(v);
  return out as T;
}

const fixture = openReqParityFixture();
const stored = { requisitionPurposes: fixture.config.requisitionPurposes, dataWindowDays: 400 };
const raw = wireRows(fixture);

describe('prepareOrgRows equals the browser path', () => {
  const server = prepareOrgRows(raw, stored);
  const browser = browserPath(raw, stored);

  it('the same requisitions, candidates, events and users, in the same order, with the same enrichment', () => {
    expect(server.requisitions).toEqual(browser.requisitions);
    expect(server.candidates).toEqual(browser.candidates);
    expect(server.events).toEqual(browser.events);
    expect(server.users).toEqual(browser.users);
    expect(server.config).toEqual(browser.config);
    expect(server.bookedKits).toEqual(browser.bookedKits);
  });

  it('asks the kits ever booked before the review queues leave: a kit booked only on a queue is still booked', () => {
    const queue = Object.keys(fixture.config.requisitionPurposes ?? {})[0];
    const onQueue = raw.candidates.find(c => c.req_id === queue);
    expect(onQueue).toBeTruthy();
    const booking = {
      ...raw.events[0], event_id: 'queue-only-booking', candidate_id: onQueue!.candidate_id, req_id: queue, event_type: 'INTERVIEW_SCHEDULED',
      metadata: { interview_name: 'Queue Only Kit', started_at: '2026-09-01T16:00:00.000Z' },
    };
    const rows = prepareOrgRows({ ...raw, events: [...raw.events, booking] }, stored);
    expect(rows.events.some(e => e.event_id === 'queue-only-booking')).toBe(false);
    expect(rows.bookedKits?.has('queue only kit')).toBe(true);
  });

  it('actually dropped the review queue and kept everything else', () => {
    const queue = Object.keys(fixture.config.requisitionPurposes ?? {})[0];
    expect(raw.requisitions.some(r => r.req_id === queue)).toBe(true);
    expect(server.requisitions.some(r => r.req_id === queue)).toBe(false);
    expect(server.candidates.some(c => c.req_id === queue)).toBe(false);
    expect(server.events.some(e => e.req_id === queue)).toBe(false);
    expect(server.requisitions.length).toBe(fixture.requisitions.length - 1);
  });

  it('with the source master filter', () => {
    const sources = ['Referral'];
    expect(prepareOrgRows(raw, stored, { sources }).candidates).toEqual(browserPath(raw, stored, sources).candidates);
  });

  it('applyDataBoundary is the provider\'s three steps and nothing else', () => {
    const typed = transformRawData(raw.requisitions, raw.candidates, raw.events, raw.users);
    const enriched = runEnrichmentPipeline(typed);
    const store = { requisitions: enriched.requisitions, candidates: enriched.candidates, events: typed.events };
    const config = liveConfig(stored);
    const present = withoutRemovedApplications(store);
    expect(applyDataBoundary(store, config)).toEqual({ ...applySourceFilter(withoutReviewQueues(present, reviewQueueIds(config)), undefined), bookedKits: bookedKitsOf(present.events) });
  });
});

describe('the fact pack over the server rows equals the fact pack over the browser rows', () => {
  it('for a fixed window, section by section', () => {
    const server = prepareOrgRows(raw, stored);
    const browser = browserPath(raw, stored);
    const window = { startDate: new Date(PARITY_CUTOFF.getTime() - 90 * 86400000), endDate: PARITY_CUTOFF };
    const pack = (rows: typeof server) => buildSimpleFactPack({
      requisitions: rows.requisitions, candidates: rows.candidates, events: rows.events, users: rows.users,
      aiEnabled: false, dataHealthScore: 80, stageMapping: rows.config.stageMapping, filters: { dateRange: window },
    });
    const a = withoutClocks(pack(server));
    const b = withoutClocks(pack(browser));
    for (const key of Object.keys(a) as Array<keyof typeof a>) expect({ section: key, value: a[key] }).toEqual({ section: key, value: b[key] });
  });
});

describe('the benchmark measures are the same over the server path and the browser path, and the benchmark projection loses no number', () => {
  const now = PARITY_CUTOFF;

  it('measuresFromRawRows equals computeBenchmarkMeasures over the browser-prepared rows', () => {
    const browser = browserPath(raw, stored);
    expect(measuresFromRawRows(raw, stored, now)).toEqual(computeBenchmarkMeasures({ ...browser, now }));
  });

  it('projecting the raw rows onto the benchmark columns changes no measure', () => {
    const project = (rows: Record<string, unknown>[], table: string) => {
      const keep = new Set(serverColumns(table, 'benchmark'));
      return rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => keep.has(k))));
    };
    const projected: RawOrgRows = {
      requisitions: project(raw.requisitions, 'requisitions'),
      candidates: project(raw.candidates, 'candidates'),
      events: project(raw.events, 'events'),
      users: project(raw.users, 'users'),
    };
    expect(JSON.stringify(projected)).not.toMatch(/req_title|Candidate \d|Recruiter \d|Manager \d/);
    expect(measuresFromRawRows(projected, stored, now)).toEqual(measuresFromRawRows(raw, stored, now));
  });

  it('the measures on the parity fixture (recorded 2026-10-08, after the window and boundary changes)', () => {
    // Before this change (subDays(now, N)..now, boundary inside the measures) the fixture gave:
    //   ttf_days 90d 214/31, 365d 145/60; offer_accept_rate 90d 0.6984/126, 365d 0.6957/391; first screen and scorecards null/0.
    // The window now ends at the end of the day and starts N days before that end, so a hire and two decided offers
    // dated exactly 90 days before the fixture's noon moved out of the 90-day window: ttf 221.5/30, accept 0.7016/124
    // (local-time end of day; the 365-day values are unchanged). The exact figures depend on the host's timezone, so
    // this test asserts the shape and the parity above asserts the equality.
    const byKey = Object.fromEntries(measuresFromRawRows(raw, stored, now).map(m => [`${m.metric_key}/${m.period}`, m]));
    expect(byKey['days_to_first_screen/trailing_90d']).toEqual({ metric_key: 'days_to_first_screen', period: 'trailing_90d', value: null, sample_size: 0 });
    expect(byKey['scorecard_latency_hours/trailing_365d']).toEqual({ metric_key: 'scorecard_latency_hours', period: 'trailing_365d', value: null, sample_size: 0 });
    expect(byKey['ttf_days/trailing_365d'].sample_size).toBeGreaterThan(0);
    expect(byKey['offer_accept_rate/trailing_365d'].sample_size).toBeGreaterThan(0);
    expect(byKey['ttf_days/trailing_365d'].value).not.toBeNull();
  });
});
