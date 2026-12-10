/**
 * Parity: the faster Open Req builders (2026-09-30) return exactly what the
 * builders they replaced returned, and a build that crosses the worker
 * boundary returns exactly what a main-thread build does.
 *
 * The legacy copies under ./legacy are the base-commit code verbatim, except
 * that the Open Req ones count days as calendar days (shared/calendarDays).
 */
import { openReqParityFixture, PARITY_CUTOFF } from './fixtures/openReqParityFixture';
import { buildOpenReqInventoryLegacy } from './legacy/openReqStatusService.legacy';
import { buildOpenReqPipelineEvidenceLegacy } from './legacy/openReqPipelineEvidence.legacy';
import { buildOperationalStageBaselines as buildOperationalStageBaselinesLegacy } from './legacy/openReqStageBaselines.legacy';
import { createProjectionModel as createProjectionModelLegacy } from './legacy/openReqProjection.legacy';
import { buildOpenReqInventory } from '../openReqStatusService';
import { buildOpenReqPipelineEvidence, pipelineTransitionOutlook, type StageEvidence } from '../openReqPipelineEvidence';
import { buildOperationalStageBaselines } from '../openReqStageBaselines';
import { createProjectionModel, type FeedbackSignal } from '../openReqProjection';
import { buildOpenReqStatus, decodeEvidence, decodeLeaderPack, decodeOpenReqRows, encodeEvidence, encodeLeaderPack, encodeOpenReqRows, indexRows, joinLeaderPack, splitLeaderPack } from '../openReqBuild';
import { buildLeaderView } from '../leaderViewService';
import { hiringRequisitions } from '../requisitionPurpose';
import { generatePseudonym } from '../../contexts/DataMaskingContext';
import type { Requisition } from '../../types/entities';

const fixture = openReqParityFixture();
const { requisitions, candidates, events, users, config } = fixture;
const cutoff = PARITY_CUTOFF;
/**
 * What postMessage does to a value: a structured clone (Maps, Sets, Dates,
 * shared references kept shared). Written out because V8's serializer would
 * hand back Dates from another realm than the test's.
 */
function clone<T>(value: T, seen = new Map<unknown, unknown>()): T {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value) as T;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (value instanceof Map) { const copy = new Map(); seen.set(value, copy); for (const [k, v] of value) copy.set(clone(k, seen), clone(v, seen)); return copy as unknown as T; }
  if (value instanceof Set) { const copy = new Set(); seen.set(value, copy); for (const v of value) copy.add(clone(v, seen)); return copy as unknown as T; }
  if (typeof value === 'function') throw new Error('functions do not clone');
  const copy: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : {};
  seen.set(value, copy);
  for (const key of Object.keys(value)) (copy as Record<string, unknown>)[key] = clone((value as Record<string, unknown>)[key], seen);
  return copy as T;
}

/**
 * The fields kept beside the numbers only so a pipeline mark can explain
 * itself (2026-10-05: how each visit counted in the pass-through rate, the
 * median the stale rule used, the booked interview's event, each person's
 * estimate, the role and the stale multiplier). They change no number, so the
 * old builders, which never had them, are compared with them left out.
 */
// `declined`/`withdrew`/`declinedAt`/`withdrewAt` feed the weekly activity chart's outcome series only; no count here reads them.
// `volume` colours a box (the coverage model over the stage's own people); no count reads it.
// `votes` and `offerChance` are the phone home's per-application words (2026-10-31); no count here reads them.
const EXPLANATION_ONLY = new Set(['transitionOutcomes', 'stageBaseline', 'eventId', 'estimates', 'reqId', 'staleRatio', 'volume', 'declined', 'withdrew', 'declinedAt', 'withdrewAt', 'votes', 'offerChance']);
function withoutExplanations<T>(value: T, seen = new Map<unknown, unknown>()): T {
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  if (seen.has(value)) return seen.get(value) as T;
  if (value instanceof Map) { const copy = new Map(); seen.set(value, copy); for (const [k, v] of value) copy.set(k, withoutExplanations(v, seen)); return copy as unknown as T; }
  const copy: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : {};
  seen.set(value, copy);
  for (const key of Object.keys(value)) if (!EXPLANATION_ONLY.has(key)) (copy as Record<string, unknown>)[key] = withoutExplanations((value as Record<string, unknown>)[key], seen);
  return copy as T;
}

/** Latest activity's application (2026-11-15) lets the role detail open it; no count reads it, and the old builder never had it. */
const withoutLatestApplication = <Row extends { lastActivity: { at: Date; label: string; candidateId?: string | null } | null }>(rows: Row[]) => rows.map(row => (row.lastActivity ? { ...row, lastActivity: { at: row.lastActivity.at, label: row.lastActivity.label } } : row));

describe('the fixture exercises what the builders branch on', () => {
  const inventory = buildOpenReqInventory(requisitions, candidates, events, config, cutoff);
  const evidenceFor = buildOpenReqPipelineEvidence(requisitions, candidates, events, config, cutoff);
  const all = inventory.map(row => evidenceFor(row));
  it('has projections, stage baselines, scorecard signals and starts', () => {
    const stages = all.flatMap(evidence => evidence.stages);
    expect(inventory.length).toBeGreaterThan(40);
    expect(stages.filter(stage => stage.transition?.expected).length).toBeGreaterThan(50);
    expect(stages.filter(stage => stage.assessed > 0).length).toBeGreaterThan(5);
    expect(stages.flatMap(stage => stage.current).filter(journey => journey.feedback && journey.feedback !== 'none').length).toBeGreaterThan(20);
    expect(all.filter(evidence => evidence.projection?.fillProbability != null).length).toBeGreaterThan(5);
    expect(all.filter(evidence => evidence.upcomingStarts.length).length).toBeGreaterThan(0);
    expect(stages.filter(stage => stage.current.some(journey => journey.nextInterview)).length).toBeGreaterThan(0);
  });
});

describe('old and new builders agree', () => {
  it('builds the same inventory', () => {
    expect(withoutLatestApplication(buildOpenReqInventory(requisitions, candidates, events, config, cutoff))).toStrictEqual(buildOpenReqInventoryLegacy(requisitions, candidates, events, config, cutoff));
  });

  it('builds the same stage baselines', () => {
    const hiring = hiringRequisitions(requisitions, config);
    const before = buildOperationalStageBaselinesLegacy(hiring, events, cutoff);
    const after = buildOperationalStageBaselines(hiring, events, cutoff);
    let found = 0;
    for (const req of requisitions) for (const stage of ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER', 'Reference Check']) {
      const expected = before(req, stage);
      if (expected) found++;
      expect(after(req, stage)).toStrictEqual(expected);
      // Asked twice: the cache answers the same.
      expect(after(req, stage)).toStrictEqual(expected);
    }
    expect(found).toBeGreaterThan(0);
  });

  it('builds the same pipeline evidence for every role', () => {
    const inventory = buildOpenReqInventory(requisitions, candidates, events, config, cutoff);
    const before = buildOpenReqPipelineEvidenceLegacy(requisitions, candidates, events, config, cutoff);
    const after = buildOpenReqPipelineEvidence(requisitions, candidates, events, config, cutoff);
    expect(after.visibleStages).toStrictEqual(before.visibleStages);
    for (const row of inventory) expect(withoutExplanations(after(row))).toStrictEqual(before(row));
  });

  it('projects the same way, whatever order adds and estimates come in', () => {
    const random = (() => { let state = 11; return () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296; })();
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
    const stages = ['Review', 'Screen', 'Interview', 'Offer'];
    const reqs = requisitions.slice(0, 12) as Requisition[];
    const feedback: FeedbackSignal[] = ['positive', 'negative', 'mixed', 'none'];
    const sources = ['Sourced', 'Referral', 'Unknown', 'other', ' LinkedIn ', undefined];
    const before = createProjectionModelLegacy(stages);
    const after = createProjectionModel(stages);
    for (let step = 0; step < 6000; step++) {
      const req = pick(reqs);
      const stage = pick(stages);
      const destination = pick([...stages, 'accepted']);
      const signal = pick(feedback);
      const source = pick(sources);
      if (step < 4000 || random() < 0.3) {
        const passed = random() < 0.4;
        before.add(req, stage, destination, signal, passed, source);
        after.add(req, stage, destination, signal, passed, source);
      } else {
        expect(after.estimate(req, stage, destination, signal, source)).toStrictEqual(before.estimate(req, stage, destination, signal, source));
        const people = Array.from({ length: 1 + Math.floor(random() * 6) }, () => ({ current: pick(stages), feedback: pick(feedback), source: pick(sources) }));
        const needed = Math.floor(random() * 3);
        expect(after.project(req, people, needed)).toStrictEqual(before.project(req, people, needed));
        expect(withoutExplanations(after.yieldTo(req, people, destination))).toStrictEqual(before.yieldTo(req, people, destination));
      }
    }
  });

  it('formats the expected yield exactly as toLocaleString did', () => {
    for (const expected of [0.01, 0.015, 0.333333, 1, 1.005, 2.675, 12.3456, 1234.5678, 98765.4321]) {
      const stage = { current: [{}], transition: { destination: 'x', observed: 0, resolved: 0, expected: null, projection: { expected, modeled: 1, total: 1, sourceModeled: 0, feedbackModeled: 0 } } } as unknown as StageEvidence;
      expect(pipelineTransitionOutlook(stage).label).toBe(expected.toLocaleString(undefined, { maximumFractionDigits: 2 }));
    }
  });
});

describe('a build that crosses the worker boundary', () => {
  const index = indexRows({ requisitions, candidates });

  it('returns the same inventory and evidence as a main-thread build', () => {
    const direct = buildOpenReqStatus({ requisitions, candidates, events }, config, cutoff);
    const decoded = decodeOpenReqRows(clone(encodeOpenReqRows(direct.inventory, index)), { requisitions, candidates });
    expect(decoded).toStrictEqual(direct.inventory);
    decoded.forEach((row, at) => {
      // The page's own row objects come back, not copies.
      expect(row.req).toBe(direct.inventory[at].req);
      row.applications.forEach((candidate, i) => expect(candidate).toBe(direct.inventory[at].applications[i]));
      const evidence = direct.pipelineEvidence(direct.inventory[at]);
      const crossed = decodeEvidence(clone(encodeEvidence(row.req.req_id, evidence, index)), candidates);
      expect(crossed).toStrictEqual(evidence);
      for (const [s, stage] of crossed.stages.entries()) {
        stage.current.forEach((journey, i) => expect(journey.candidate).toBe(evidence.stages[s].current[i].candidate));
        // A journey shared by two lists is still one object, as it was.
        stage.current.forEach((journey, i) => expect(stage.ever.includes(journey)).toBe(evidence.stages[s].ever.includes(evidence.stages[s].current[i])));
      }
    });
  });

  it('returns the same Leader View pack, masked or not', () => {
    for (const masked of [false, true]) {
      const maskName = masked ? (name: string) => (name ? generatePseudonym(name, 'name') : name) : undefined;
      const pack = buildLeaderView({ requisitions, candidates, events, users, config, filters: {} as never, structure: null, rootId: null, depth: 'all', asOf: cutoff, maskName });
      // Sliced small, so every list crosses in several parts.
      const { head, parts } = splitLeaderPack(encodeLeaderPack(pack, index), 7);
      expect(parts.length).toBeGreaterThan(10);
      const decoded = decodeLeaderPack(joinLeaderPack(clone(head), parts.map(part => clone(part))), { requisitions, candidates });
      expect(decoded).toStrictEqual(pack);
      expect(decoded.openReqRows.length).toBeGreaterThan(0);
      decoded.openReqRows.forEach((row, at) => expect(row.req).toBe(pack.openReqRows[at].req));
    }
  });
});

// Box volume (owner decision 2026-10-05): a stage box is the coverage model over
// the people in that stage alone, with the role coverage bands.
describe('box volume uses the role coverage model on each stage', () => {
  it('colours every stage with people by its own fill chance, and covers the stages before a green one', () => {
    const build = buildOpenReqStatus({ requisitions, candidates, events }, config, cutoff);
    let judged = 0;
    for (const row of build.inventory) {
      const evidence = build.pipelineEvidence(row);
      for (const stage of evidence.stages) {
        if (!stage.volume) continue;
        judged++;
        const { fillProbability, expectedAcceptances } = stage.volume.projection;
        if (stage.volume.health.tone === 'success') expect(fillProbability! >= 0.8 && expectedAcceptances! >= (row.remaining ?? Infinity)).toBe(true);
        if (stage.volume.health.tone === 'danger') expect(fillProbability!).toBeLessThan(0.5);
      }
    }
    expect(judged).toBeGreaterThan(0);
  });
});
