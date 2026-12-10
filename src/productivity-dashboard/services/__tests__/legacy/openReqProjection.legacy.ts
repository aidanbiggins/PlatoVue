// The projection model as it stood before the 2026-09-30 performance pass
// (base 78c1927d), kept verbatim for the parity test.
/* eslint-disable */
import type { Requisition } from '../../../types/entities';

export interface ProjectionSample { passed: number; total: number }
export interface ProjectionEstimate extends ProjectionSample { rate: number; cohort: string; feedback: boolean; source?: boolean; key: string }
export interface StageYield { expected: number | null; modeled: number; total: number; sourceModeled: number; feedbackModeled: number }
export interface PipelineProjection {
  active: number; modeled: number; feedbackModeled: number;
  expectedAcceptances: number | null; fillProbability: number | null;
  sourceModeled?: number;
  arrivals: { stage: string; expected: number; modeled: number; eligible: number }[];
}
export type FeedbackSignal = 'positive' | 'negative' | 'mixed' | 'none';
export interface ProjectionPerson { current: string; feedback: FeedbackSignal; source?: string }
const dimension = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const sourceKey = (value?: string) => ['unknown', 'other', ''].includes(dimension(value)) ? '' : dimension(value);
const cohortKeys = (req: Requisition) => {
  const profile = [dimension(req.function), dimension(req.job_family), dimension(req.level)];
  const location = [dimension(req.location_region), dimension(req.location_city), dimension(req.location_type)];
  const hasLocation = !!(location[0] || location[1]);
  return [
    ...(profile.every(Boolean) && hasLocation ? [`profile-location:${JSON.stringify([...profile, ...location])}`] : []),
    ...(profile.every(Boolean) ? [`profile:${JSON.stringify(profile)}`] : []),
    ...(profile[0] && profile[2] && hasLocation ? [`role-location:${JSON.stringify([profile[0], profile[2], ...location])}`] : []),
    ...(profile[0] && profile[2] ? [`role:${JSON.stringify([profile[0], profile[2]])}`] : []),
    ...(profile[0] && hasLocation ? [`function-location:${JSON.stringify([profile[0], ...location])}`] : []),
    ...(profile[0] ? [`function:${profile[0]}`] : []), 'company',
  ];
};

export function groupedFillProbability(groups: { count: number; passed: number; total: number }[], needed: number): number | null {
  if (!Number.isSafeInteger(needed) || needed < 0) return null;
  if (needed === 0) return 1;
  if (groups.some(group => !Number.isSafeInteger(group.count) || group.count < 0 || group.passed < 0 || group.total < group.passed)) return null;
  if (groups.reduce((sum, group) => sum + group.count, 0) < needed) return 0;
  if (needed > 100) return null;
  let distribution = [1];
  for (const group of groups) {
    const alpha = group.passed + 1;
    const beta = group.total - group.passed + 1;
    let logProbability = 0;
    for (let trial = 0; trial < group.count; trial++) logProbability += Math.log(beta + trial) - Math.log(alpha + beta + trial);
    const probabilities = [Math.exp(logProbability)];
    for (let successes = 0; successes < Math.min(group.count, needed - 1); successes++) {
      logProbability += Math.log(group.count - successes) - Math.log(successes + 1) + Math.log(alpha + successes) - Math.log(beta + group.count - successes - 1);
      probabilities.push(Math.exp(logProbability));
    }
    const next = Array(Math.min(needed, distribution.length + probabilities.length - 1)).fill(0) as number[];
    distribution.forEach((probability, existing) => probabilities.forEach((addition, extra) => { if (existing + extra < needed) next[existing + extra] += probability * addition; }));
    distribution = next;
  }
  return Math.min(1, Math.max(0, 1 - distribution.reduce((sum, value) => sum + value, 0)));
}

export function createProjectionModel(stages: readonly string[]) {
  const counts = new Map<string, ProjectionSample>();
  const cohorts = new WeakMap<Requisition, string[]>();
  const trainingBuckets = new WeakMap<Requisition, Map<string, ProjectionSample[]>>();
  const estimates = new Map<string, ProjectionEstimate | null>();
  const getCohorts = (req: Requisition) => { if (!cohorts.has(req)) cohorts.set(req, cohortKeys(req)); return cohorts.get(req)!; };
  const keyFor = (cohort: string, stage: string, destination: string, feedback: string, source = '') => JSON.stringify([cohort, stage, destination, feedback, source]);
  const add = (req: Requisition, stage: string, destination: string, feedback: FeedbackSignal, passed: boolean, source?: string) => {
    estimates.clear();
    const channel = sourceKey(source);
    if (!trainingBuckets.has(req)) trainingBuckets.set(req, new Map());
    const cached = trainingBuckets.get(req)!;
    const trainingKey = JSON.stringify([stage, destination, feedback, channel]);
    let buckets = cached.get(trainingKey);
    if (!buckets) {
      buckets = [];
      for (const cohort of [...getCohorts(req), `req:${req.req_id}`]) for (const signal of ['all', feedback]) for (const source of channel ? ['', channel] : ['']) {
        const key = keyFor(cohort, stage, destination, signal, source);
        const value = counts.get(key) || { passed: 0, total: 0 };
        counts.set(key, value); buckets.push(value);
      }
      cached.set(trainingKey, buckets);
    }
    for (const value of buckets) {
      value.total++; if (passed) value.passed++;
    }
  };
  const estimate = (req: Requisition, stage: string, destination: string, feedback: FeedbackSignal = 'none', source?: string): ProjectionEstimate | null => {
    const channel = sourceKey(source);
    const cacheKey = keyFor(JSON.stringify([req.req_id, getCohorts(req)]), stage, destination, feedback, channel);
    if (estimates.has(cacheKey)) return estimates.get(cacheKey)!;
    for (const cohort of getCohorts(req)) for (const source of channel ? [channel, ''] : ['']) for (const signal of feedback === 'none' ? ['all'] : [feedback, 'all']) {
      const key = keyFor(cohort, stage, destination, signal, source);
      const value = counts.get(key);
      const own = counts.get(keyFor(`req:${req.req_id}`, stage, destination, signal, source));
      const total = (value?.total || 0) - (own?.total || 0);
      const passed = (value?.passed || 0) - (own?.passed || 0);
      if (total >= 30) {
        const result = { total, passed, rate: (passed + 1) / (total + 2), cohort, feedback: signal !== 'all', source: !!source, key };
        estimates.set(cacheKey, result);
        return result;
      }
    }
    estimates.set(cacheKey, null);
    return null;
  };
  const yieldTo = (req: Requisition, people: ProjectionPerson[], destination: string): StageYield => {
    let expected = 0; let modeled = 0; let sourceModeled = 0; let feedbackModeled = 0;
    for (const person of people) {
      const prediction = estimate(req, person.current, destination, person.feedback, person.source);
      if (!prediction) continue;
      expected += prediction.rate; modeled++;
      if (prediction.source) sourceModeled++;
      if (prediction.feedback) feedbackModeled++;
    }
    return { expected: modeled === people.length ? expected : null, modeled, total: people.length, sourceModeled, feedbackModeled };
  };
  const project = (req: Requisition, people: ProjectionPerson[], needed: number | null): PipelineProjection => {
    let expected = 0; let modeled = 0; let feedbackModeled = 0; let sourceModeled = 0;
    const groups = new Map<string, { count: number; passed: number; total: number }>();
    for (const person of people) {
      const prediction = estimate(req, person.current, 'accepted', person.feedback, person.source);
      if (!prediction) continue;
      modeled++; if (prediction.feedback) feedbackModeled++;
      if (prediction.source) sourceModeled++;
      expected += prediction.rate;
      const group = groups.get(prediction.key) || { count: 0, passed: prediction.passed, total: prediction.total };
      group.count++; groups.set(prediction.key, group);
    }
    const arrivals = stages.map((stage, index) => {
      const eligible = people.filter(person => stages.indexOf(person.current) >= 0 && stages.indexOf(person.current) < index);
      let arrivalsExpected = 0; let arrivalsModeled = 0;
      for (const person of eligible) {
        const prediction = estimate(req, person.current, stage, person.feedback, person.source);
        if (prediction) { arrivalsExpected += prediction.rate; arrivalsModeled++; }
      }
      return { stage, expected: arrivalsExpected, modeled: arrivalsModeled, eligible: eligible.length };
    });
    return { active: people.length, modeled, feedbackModeled, sourceModeled, expectedAcceptances: modeled === people.length ? expected : null,
      fillProbability: modeled === people.length && needed !== null ? groupedFillProbability([...groups.values()], needed) : null, arrivals };
  };
  return { add, estimate, project, yieldTo };
}

// Jest runs every file under __tests__; this one is a helper for openReqBuildParity.test.ts.
test('module loads', () => {});
