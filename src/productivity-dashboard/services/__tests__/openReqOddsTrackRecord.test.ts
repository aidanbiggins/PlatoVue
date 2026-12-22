/**
 * @jest-environment <rootDir>/src/productivity-dashboard/evals/askEval/utcEnvironment.js
 */
/**
 * The Open Req odds replay: leak-free (later events move no recorded odds),
 * faithful (a replay at the load time gives the page's own odds), and scored
 * by the owner's rule: filled from the pipeline the role had that day.
 * End to end on the example company (Tallowbrook) at a pinned clock in UTC.
 */
import { acceptedAfter, areaUnderCurve, brierScore, makeOddsOutcome, oddsBand, openReqOddsTrackRecord, reliabilityTable, scoreOddsPairs, type OddsRecord, type ScoredOdds } from '../openReqOddsTrackRecord';
import { buildOpenReqStatus } from '../openReqBuild';
import { openReqPipelineHealth } from '../openReqPipelineHealth';
import { CandidateDisposition, EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../types/entities';
import { buildDemoRows, DEMO_SEED } from '../../../components/landing/demo/demoDataset';
import { prepareOrgRows, type PreparedOrgRows } from '../../../shared/prepareOrgRows';
import { evalRawRows, evalStoredConfig } from '../../evals/askEval/fixture';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null, resetForecastingWorker: () => undefined }));

const NOW = new Date('2026-12-16T17:00:00.000Z');
const DAY = 86_400_000;

let prepared: PreparedOrgRows;
beforeAll(() => {
  jest.useFakeTimers('modern');
  jest.setSystemTime(NOW);
  const demo = buildDemoRows(NOW, DEMO_SEED);
  prepared = prepareOrgRows(evalRawRows(demo), evalStoredConfig(demo));
});
afterAll(() => jest.useRealTimers());

const rowsOf = (p: PreparedOrgRows) => ({ requisitions: p.requisitions, candidates: p.candidates, events: p.events, users: p.users });
const shown = (record: OddsRecord) => ({ reqId: record.reqId, box: record.box, odds: record.odds, expected: record.expected, needed: record.needed, tone: record.tone, people: [...record.people].sort() });

describe('openReqOddsTrackRecord on the example company', () => {
  test('replays past days and scores the roles it assessed', () => {
    const record = openReqOddsTrackRecord(rowsOf(prepared), prepared.config, NOW, { budgetMs: Infinity });
    expect(record.days.asOf.length).toBe(9);
    // Oldest first, a week start each, none after now.
    const times = record.days.asOf.map(d => d.getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(record.days.asOf.every(d => d.getUTCDay() === 1 && d < NOW)).toBe(true);
    expect(record.role.recordedDays).toBeGreaterThan(0);
    expect(record.role.score.n).toBe(record.role.pairs.length);
    expect(record.role.score.n + record.role.unresolved).toBe(new Set(record.records.filter(r => r.box === 'role').map(r => r.reqId)).size);
    expect(record.stage.recordedDays).toBeGreaterThan(0);
    // The independent sample is each role's earliest recorded day.
    for (const pair of record.role.pairs) {
      const days = record.records.filter(r => r.box === 'role' && r.reqId === pair.reqId).map(r => r.asOf.getTime());
      expect(pair.asOf.getTime()).toBe(Math.min(...days));
    }
    expect(record.days.msPerDay).toHaveLength(record.days.asOf.length);
  });

  test('identity: a replay at the load time gives the live build\'s odds for every assessed role and stage box', () => {
    const rows = rowsOf(prepared);
    const record = openReqOddsTrackRecord(rows, prepared.config, NOW, { days: [NOW] });
    const live = buildOpenReqStatus(rows, prepared.config, NOW);
    const expected: ReturnType<typeof shown>[] = [];
    for (const row of live.inventory) {
      const evidence = live.pipelineEvidence(row);
      const health = openReqPipelineHealth(evidence.projection, row.remaining, row.condition === 'Paused');
      if (health.tone === 'neutral' || !evidence.projection?.active) continue;
      const people = evidence.stages.flatMap(stage => stage.current.map(journey => journey.candidate.candidate_id));
      expected.push({ reqId: row.req.req_id, box: 'role', odds: evidence.projection.fillProbability!, expected: evidence.projection.expectedAcceptances!, needed: row.remaining!, tone: health.tone, people: people.sort() });
      for (const stage of evidence.stages) {
        if (!stage.volume || !stage.current.length || stage.volume.health.tone === 'neutral') continue;
        expected.push({ reqId: row.req.req_id, box: stage.key, odds: stage.volume.projection.fillProbability!, expected: stage.volume.projection.expectedAcceptances!, needed: stage.volume.needed!, tone: stage.volume.health.tone, people: stage.current.map(j => j.candidate.candidate_id).sort() });
      }
    }
    expect(expected.filter(e => e.box === 'role').length).toBeGreaterThan(3);
    expect(record.records.map(shown)).toEqual(expected);
  });

  test('canary: feedback, interviews, outcomes and new applications dated after the day change no recorded odds', () => {
    const rows = rowsOf(prepared);
    const day = new Date(NOW.getTime() - 10 * 7 * DAY);
    const before = openReqOddsTrackRecord(rows, prepared.config, NOW, { days: [day] });
    const active = before.records.filter(r => r.box === 'role');
    expect(active.length).toBeGreaterThan(0);
    const later = (days: number) => new Date(day.getTime() + days * DAY);
    const extra: Event[] = [];
    const newApplications: Candidate[] = [];
    let n = 0;
    const event = (candidateId: string, reqId: string, type: EventType, at: Date, stage: string | null, metadata: Record<string, unknown> = {}): Event =>
      ({ event_id: `canary-${n++}`, candidate_id: candidateId, req_id: reqId, event_type: type, from_stage: stage, to_stage: stage, actor_user_id: 'canary', event_at: at, metadata_json: JSON.stringify(metadata) } as unknown as Event);
    for (const record of active) {
      for (const id of record.people) {
        const candidate = rows.candidates.find(c => c.req_id === record.reqId && c.candidate_id === id)!;
        extra.push(event(id, record.reqId, EventType.FEEDBACK_SUBMITTED, later(1), candidate.current_stage, { overall_recommendation: n % 2 ? 'strong_yes' : 'definitely_not', interviewer_id: 'canary-reviewer' }));
        extra.push(event(id, record.reqId, EventType.INTERVIEW_SCHEDULED, later(2), candidate.current_stage));
        extra.push(event(id, record.reqId, EventType.CANDIDATE_WITHDREW, later(3), null));
      }
      const template = rows.candidates.find(c => c.req_id === record.reqId)!;
      for (let i = 0; i < 5; i++) {
        const id = `canary-app-${record.reqId}-${i}`;
        newApplications.push({ ...template, candidate_id: id, applied_at: later(4), disposition: CandidateDisposition.Active, current_stage: template.current_stage, offer_accepted_at: null, hired_at: null, rejected_at: null, withdrawn_at: null } as Candidate);
        extra.push(event(id, record.reqId, EventType.STAGE_CHANGE, later(5), null));
      }
    }
    const after = openReqOddsTrackRecord({ ...rows, candidates: [...rows.candidates, ...newApplications], events: [...rows.events, ...extra] }, prepared.config, NOW, { days: [day] });
    expect(after.records.map(shown)).toEqual(before.records.map(shown));
  });

  test('a role with unknown openings is left out and counted', () => {
    const rows = rowsOf(prepared);
    const open = rows.requisitions.find(r => r.status === RequisitionStatus.Open)!;
    const unknown = rows.requisitions.map(r => (r === open ? { ...r, raw_data: { ...r.raw_data, openings_observed: false } } as Requisition : r));
    const baseline = openReqOddsTrackRecord(rows, prepared.config, NOW, { days: [NOW] });
    const record = openReqOddsTrackRecord({ ...rows, requisitions: unknown }, prepared.config, NOW, { days: [NOW] });
    expect(baseline.records.some(r => r.reqId === open.req_id)).toBe(true);
    expect(record.records.some(r => r.reqId === open.req_id)).toBe(false);
    expect(record.excluded.unknownOpenings).toEqual({ roleDays: baseline.excluded.unknownOpenings.roleDays + 1, roles: baseline.excluded.unknownOpenings.roles + 1 });
  });

  test('an imported req\'s openings-still-open count is today\'s: unknown on a past day, used at the load time', () => {
    const rows = rowsOf(prepared);
    // Half with no opening records, half with records the file marks as not observed: the page reads the count for both.
    const asImported = (count: number) => rows.requisitions.map((r, i) => (r.status === RequisitionStatus.Open
      ? { ...r, raw_data: i % 2 ? { open_openings: count } : { ...r.raw_data, openings_observed: false, open_openings: count } } as Requisition
      : r));
    const day = new Date(NOW.getTime() - 3 * 7 * DAY);
    const one = openReqOddsTrackRecord({ ...rows, requisitions: asImported(1) }, prepared.config, NOW, { days: [day] });
    const two = openReqOddsTrackRecord({ ...rows, requisitions: asImported(2) }, prepared.config, NOW, { days: [day] });
    // A count changed today moves nothing on a past day: those roles are left out as unknown openings.
    expect(two.records.map(shown)).toEqual(one.records.map(shown));
    const importedIds = new Set(rows.requisitions.filter(r => r.status === RequisitionStatus.Open).map(r => r.req_id));
    expect(one.records.some(r => importedIds.has(r.reqId))).toBe(false);
    expect(one.excluded.unknownOpenings.roleDays).toBeGreaterThan(0);
    // At the load time the count is what the page shows.
    const live = openReqOddsTrackRecord({ ...rows, requisitions: asImported(1) }, prepared.config, NOW, { days: [NOW] });
    expect(live.records.filter(r => r.box === 'role').every(r => r.needed === 1)).toBe(true);
    expect(live.records.some(r => r.box === 'role')).toBe(true);
  });

  test('canary: a Greenhouse opening added after the day changes no recorded odds and drops no role', () => {
    // The opening count is checked against the opening records only on Greenhouse jobs.
    const day = new Date(NOW.getTime() - 6 * 7 * DAY);
    const reqId = openReqOddsTrackRecord(rowsOf(prepared), prepared.config, NOW, { days: [day] }).records.find(r => r.box === 'role')!.reqId;
    const gh = 'gh-job-777';
    const rows = rowsOf(prepared);
    const asGreenhouse = {
      ...rows,
      requisitions: rows.requisitions.map(r => (r.req_id === reqId ? { ...r, req_id: gh } : r)),
      candidates: rows.candidates.map(c => (c.req_id === reqId ? { ...c, req_id: gh } : c)),
      events: rows.events.map(e => (e.req_id === reqId ? { ...e, req_id: gh } : e)),
    };
    const before = openReqOddsTrackRecord(asGreenhouse, prepared.config, NOW, { days: [day] });
    expect(before.records.some(r => r.reqId === gh)).toBe(true);
    const grown = asGreenhouse.requisitions.map(r => {
      if (r.req_id !== gh) return r;
      const raw = r.raw_data as { openings: Array<Record<string, unknown>> };
      const openings = [...raw.openings, { id: 'opening-added-later', status: 'open', application_id: null, opened_at: new Date(day.getTime() + 3 * DAY).toISOString() }];
      return { ...r, openings_count: openings.length, raw_data: { ...raw, openings } } as Requisition;
    });
    const after = openReqOddsTrackRecord({ ...asGreenhouse, requisitions: grown }, prepared.config, NOW, { days: [day] });
    expect(after.records.map(shown)).toEqual(before.records.map(shown));
    // A count that disagrees with the records today still reads as unknown.
    const disagree = asGreenhouse.requisitions.map(r => (r.req_id === gh ? { ...r, openings_count: (r.openings_count ?? 0) + 1 } : r));
    const unknown = openReqOddsTrackRecord({ ...asGreenhouse, requisitions: disagree }, prepared.config, NOW, { days: [day] });
    expect(unknown.records.some(r => r.reqId === gh)).toBe(false);
    expect(unknown.excluded.unknownOpenings.roleDays).toBe(before.excluded.unknownOpenings.roleDays + 1);
  });

  test('a role on hold today is not assessed, at the load time (as the page shows it) and on past days', () => {
    const rows = rowsOf(prepared);
    const day = new Date(NOW.getTime() - 6 * 7 * DAY);
    const baseline = openReqOddsTrackRecord(rows, prepared.config, NOW, { days: [day, NOW] });
    const reqId = baseline.records.find(r => r.box === 'role' && r.asOf.getTime() === day.getTime() && baseline.records.some(o => o.reqId === r.reqId && o.asOf.getTime() === NOW.getTime()))!.reqId;
    const paused = { ...rows, requisitions: rows.requisitions.map(r => (r.req_id === reqId ? { ...r, status: RequisitionStatus.OnHold } : r)) };
    const live = buildOpenReqStatus(paused, prepared.config, NOW);
    expect(live.inventory.find(row => row.req.req_id === reqId)?.condition).toBe('Paused');
    const record = openReqOddsTrackRecord(paused, prepared.config, NOW, { days: [day, NOW] });
    expect(record.records.some(r => r.reqId === reqId)).toBe(false);
    expect(record.records.map(shown)).toEqual(baseline.records.filter(r => r.reqId !== reqId).map(shown));
    expect(record.excluded.notAssessed.roleDays).toBe(baseline.excluded.notAssessed.roleDays + 2);
  });

  test('the time budget stops the replay and counts the skipped days', () => {
    let t = 0;
    const record = openReqOddsTrackRecord(rowsOf(prepared), prepared.config, NOW, { budgetMs: 10, clock: () => (t += 4) });
    expect(record.days.skipped).toBeGreaterThan(0);
    expect(record.days.asOf.length).toBeGreaterThan(0);
    expect(record.days.asOf.length + record.days.skipped).toBe(9);
  });

  test('no replay day before the loaded data window', () => {
    const config = { ...prepared.config, dataWindowDays: 120 };
    const record = openReqOddsTrackRecord(rowsOf(prepared), config, NOW, { everyWeeks: 2, maxDays: 30, budgetMs: Infinity });
    expect(record.days.asOf.length).toBeGreaterThan(0);
    expect(record.days.asOf.every(d => d.getTime() >= NOW.getTime() - 121 * DAY)).toBe(true);
  });
});

describe('scoring a record against today\'s rows', () => {
  const day = new Date('2026-06-01T00:00:00Z');
  const after = new Date('2026-07-01T00:00:00Z');
  const earlier = new Date('2026-05-01T00:00:00Z');
  const req = (status: RequisitionStatus): Requisition => ({ req_id: 'R', status } as Requisition);
  const person = (id: string, fields: Partial<Candidate>): Candidate => ({ candidate_id: id, req_id: 'R', disposition: CandidateDisposition.Active, offer_accepted_at: null, hired_at: null, ...fields } as Candidate);
  const record = (people: string[], needed = 1): OddsRecord => ({ reqId: 'R', asOf: day, box: 'role', odds: 0.5, expected: 0.5, needed, tone: 'warning', people });
  const outcome = (status: RequisitionStatus, candidates: Candidate[], people: string[], needed = 1) => makeOddsOutcome({ requisitions: [req(status)], candidates })(record(people, needed));

  test('an accepted offer after the day fills; one waiting to start counts', () => {
    const waiting = person('a', { disposition: CandidateDisposition.Hired, offer_accepted_at: after, is_hire: false });
    expect(outcome(RequisitionStatus.Open, [waiting], ['a'])).toEqual({ result: 'filled', accepted: 1, settled: true });
  });

  test('an acceptance undone later (withdrew or rejected after accepting) is not a fill', () => {
    for (const disposition of [CandidateDisposition.Withdrawn, CandidateDisposition.Rejected]) {
      const undone = person('a', { disposition, offer_accepted_at: after });
      expect(acceptedAfter(undone, day)).toBe(false);
      expect(outcome(RequisitionStatus.Open, [undone], ['a'])).toEqual({ result: 'not_filled', accepted: 0, settled: true });
    }
  });

  test('a transferred candidate is not a fill', () => {
    const moved = person('a', { disposition: CandidateDisposition.Transferred, offer_accepted_at: after, hired_at: after, is_hire: true });
    expect(acceptedAfter(moved, day)).toBe(false);
    expect(outcome(RequisitionStatus.Open, [moved], ['a']).result).toBe('not_filled');
  });

  test('a hire the app counts, dated after the day, fills; an acceptance on or before the day does not', () => {
    expect(acceptedAfter(person('a', { disposition: CandidateDisposition.Hired, is_hire: true, hired_at: after }), day)).toBe(true);
    expect(acceptedAfter(person('a', { disposition: CandidateDisposition.Hired, is_hire: true, offer_accepted_at: earlier, hired_at: after }), day)).toBe(false);
    expect(acceptedAfter(person('a', { disposition: CandidateDisposition.Hired, is_hire: false, hired_at: after }), day)).toBe(false);
  });

  test('a role closed with no hire from those people scores 0, even with people still active', () => {
    expect(outcome(RequisitionStatus.Closed, [person('a', {}), person('b', { disposition: CandidateDisposition.Rejected })], ['a', 'b'])).toEqual({ result: 'not_filled', accepted: 0, settled: true });
    expect(outcome(RequisitionStatus.Canceled, [person('a', {})], ['a']).result).toBe('not_filled');
  });

  test('a role filled by a later applicant, not by those people, scores 0', () => {
    const later = person('z', { disposition: CandidateDisposition.Hired, is_hire: true, offer_accepted_at: after });
    expect(outcome(RequisitionStatus.Closed, [later, person('a', { disposition: CandidateDisposition.Rejected })], ['a']).result).toBe('not_filled');
  });

  test('people still active and not enough acceptances: unresolved', () => {
    const one = person('a', { disposition: CandidateDisposition.Hired, is_hire: true, offer_accepted_at: after });
    expect(outcome(RequisitionStatus.Open, [one, person('b', {})], ['a', 'b'], 2)).toEqual({ result: 'unresolved', accepted: 1, settled: false });
    expect(outcome(RequisitionStatus.OnHold, [person('b', {})], ['b']).result).toBe('unresolved');
  });

  test('every person resolved without reaching the openings needed: 0', () => {
    const one = person('a', { disposition: CandidateDisposition.Hired, is_hire: true, offer_accepted_at: after });
    expect(outcome(RequisitionStatus.Open, [one, person('b', { disposition: CandidateDisposition.Withdrawn })], ['a', 'b'], 2)).toEqual({ result: 'not_filled', accepted: 1, settled: true });
  });

  test('enough acceptances fill before the role closes', () => {
    const a = person('a', { disposition: CandidateDisposition.Hired, is_hire: true, offer_accepted_at: after });
    const b = person('b', { offer_accepted_at: after });
    expect(outcome(RequisitionStatus.Closed, [a, b], ['a', 'b'], 2)).toEqual({ result: 'filled', accepted: 2, settled: true });
  });
});

describe('Brier, AUC and the reliability bands (hand-worked)', () => {
  const pair = (odds: number, outcome: 0 | 1, tone: ScoredOdds['tone']): ScoredOdds =>
    ({ reqId: 'R', asOf: new Date(0), box: 'role', odds, expected: odds, needed: 1, tone, people: [], outcome, accepted: outcome, settled: true });
  const pairs = [pair(0.9, 1, 'success'), pair(0.9, 0, 'warning'), pair(0.6, 1, 'warning'), pair(0.3, 0, 'danger'), pair(0.1, 0, 'danger')];

  test('Brier: mean squared gap', () => {
    // (0.01 + 0.81 + 0.16 + 0.09 + 0.01) / 5
    expect(brierScore(pairs)).toBeCloseTo(0.216, 10);
    expect(brierScore([])).toBeNull();
  });

  test('AUC: filled ranked above unfilled, ties half', () => {
    // 0.9 vs {0.9 tie, 0.3, 0.1} = 2.5; 0.6 vs {0.9, 0.3, 0.1} = 2; 4.5 of 6.
    expect(areaUnderCurve(pairs)).toBeCloseTo(0.75, 10);
    expect(areaUnderCurve(pairs.filter(p => p.outcome === 0))).toBeNull();
    expect(areaUnderCurve([pair(0.2, 0, 'danger'), pair(0.8, 1, 'success')])).toBe(1);
  });

  test('bands are the app\'s own colour cuts on the odds', () => {
    expect([0, 0.4999, 0.5, 0.7999, 0.8, 1].map(oddsBand)).toEqual(['red', 'red', 'amber', 'amber', 'green', 'green']);
    const table = reliabilityTable(pairs);
    expect(table.map(row => row.band)).toEqual(['red', 'amber', 'green']);
    expect(table[0]).toEqual({ band: 'red', n: 2, said: expect.closeTo(0.2, 10), happened: 0, filled: 0 });
    expect(table[1]).toEqual({ band: 'amber', n: 1, said: 0.6, happened: 1, filled: 1 });
    expect(table[2]).toEqual({ band: 'green', n: 2, said: 0.9, happened: 0.5, filled: 1 });
    expect(table.reduce((sum, row) => sum + row.n, 0)).toBe(pairs.length);
  });

  test('the score: flat base rate, tones shown, expected acceptances on settled pairs', () => {
    const score = scoreOddsPairs([...pairs, { ...pair(0.5, 0, 'warning'), settled: false, expected: 9 }]);
    expect(score.n).toBe(6);
    expect(score.base).toBeCloseTo(2 / 6, 10);
    expect(score.brierBase).toBeCloseTo((2 / 6) * (4 / 6), 10);
    expect(score.tones.map(t => [t.tone, t.n])).toEqual([['danger', 2], ['warning', 3], ['success', 1]]);
    expect(score.acceptances).toEqual({ n: 5, expected: expect.closeTo(2.8, 10), actual: 2 });
  });
});
