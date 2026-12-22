import type { Requisition } from '../types/entities';

export interface ProjectionSample { passed: number; total: number }
export interface ProjectionEstimate extends ProjectionSample { rate: number; cohort: string; feedback: boolean; source?: boolean; key: string }
export interface StageYield {
  expected: number | null; modeled: number; total: number; sourceModeled: number; feedbackModeled: number;
  /**
   * Each person's own estimate, in the order the people were given; null for
   * one the history cannot model. `expected` is the sum of their rates. Read
   * by the explanation drawers; nothing is computed from it.
   */
  estimates?: (ProjectionEstimate | null)[];
}
export interface PipelineProjection {
  active: number; modeled: number; feedbackModeled: number;
  expectedAcceptances: number | null; fillProbability: number | null;
  sourceModeled?: number;
  arrivals: { stage: string; expected: number; modeled: number; eligible: number }[];
}
export type FeedbackSignal = 'positive' | 'negative' | 'mixed' | 'none';
export interface ProjectionPerson { current: string; feedback: FeedbackSignal; source?: string }
const dimension = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
// Source labels repeat across every application, so each distinct label is
// normalised once.
const sourceKeys = new Map<string, string>();
const sourceKey = (value?: string) => {
  if (typeof value !== 'string') return '';
  let key = sourceKeys.get(value);
  if (key === undefined) {
    key = ['unknown', 'other', ''].includes(dimension(value)) ? '' : dimension(value);
    sourceKeys.set(value, key);
  }
  return key;
};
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

/** Past cases a cohort needs before its rate is used for an estimate. */
export const PROJECTION_COHORT_MINIMUM = 30;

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

// The model keeps its tallies in maps nested one level per key part,
// keyed by the stage, signal and source strings the caller already holds. It
// used to JSON.stringify a composite key on every add and every estimate
// (cache hits included), which at 100k candidates was most of the Open Req
// Status and Leader View build time.
type Level<V> = Map<string, V>;
const child = <V>(map: Level<V>, key: string, make: () => NoInfer<V>): V => {
  let value = map.get(key);
  if (value === undefined) { value = make(); map.set(key, value); }
  return value;
};
const level = <V>() => new Map<string, V>();
/** source > sample. */
type BySource = Level<ProjectionSample>;
/** stage > destination > signal > source. */
type ByStage = Level<Level<Level<BySource>>>;
/** stage > destination > feedback > channel > value. */
type ByCall<V> = Level<Level<Level<Level<V>>>>;

export function createProjectionModel(stages: readonly string[]) {
  // cohort > stage > destination > signal > source.
  const counts: Level<ByStage> = level();
  const cohorts = new WeakMap<Requisition, { keys: string[]; own: string }>();
  // Per requisition, the samples one add increments.
  const trainingBuckets = new WeakMap<Requisition, ByCall<ProjectionSample[]>>();
  // Per requisition object. An estimate reads only the requisition's id and
  // cohorts, so a cache per object answers exactly what the shared
  // string-keyed cache did.
  let estimates = new Map<Requisition, ByCall<{ value: ProjectionEstimate | null }>>();
  const getCohorts = (req: Requisition) => {
    let entry = cohorts.get(req);
    if (!entry) { entry = { keys: cohortKeys(req), own: `req:${req.req_id}` }; cohorts.set(req, entry); }
    return entry;
  };
  const keyFor = (cohort: string, stage: string, destination: string, feedback: string, source = '') => JSON.stringify([cohort, stage, destination, feedback, source]);
  const transition = (cohort: string, stage: string, destination: string) => counts.get(cohort)?.get(stage)?.get(destination);
  const add = (req: Requisition, stage: string, destination: string, feedback: FeedbackSignal, passed: boolean, source?: string) => {
    // Training normally finishes before the first estimate; an add after one
    // still invalidates every cached answer.
    if (estimates.size) estimates = new Map();
    const channel = sourceKey(source);
    let cached = trainingBuckets.get(req);
    if (!cached) { cached = level(); trainingBuckets.set(req, cached); }
    const byChannel = child(child(child(cached, stage, level), destination, level), feedback, level);
    let buckets = byChannel.get(channel);
    if (!buckets) {
      buckets = [];
      const { keys, own } = getCohorts(req);
      for (const cohort of [...keys, own]) {
        const bySignal = child(child(child(counts, cohort, level), stage, level), destination, level);
        for (const signal of ['all', feedback]) for (const source of channel ? ['', channel] : ['']) {
          buckets.push(child(child(bySignal, signal, level), source, () => ({ passed: 0, total: 0 })));
        }
      }
      byChannel.set(channel, buckets);
    }
    for (const value of buckets) {
      value.total++; if (passed) value.passed++;
    }
  };
  const estimate = (req: Requisition, stage: string, destination: string, feedback: FeedbackSignal = 'none', source?: string): ProjectionEstimate | null => {
    const channel = sourceKey(source);
    let forReq = estimates.get(req);
    if (!forReq) { forReq = level(); estimates.set(req, forReq); }
    const byChannel = child(child(child(forReq, stage, level), destination, level), feedback, level);
    const hit = byChannel.get(channel);
    if (hit) return hit.value;
    const { keys, own } = getCohorts(req);
    const mine = transition(own, stage, destination);
    let result: ProjectionEstimate | null = null;
    search: for (const cohort of keys) {
      const theirs = transition(cohort, stage, destination);
      for (const source of channel ? [channel, ''] : ['']) for (const signal of feedback === 'none' ? ['all'] : [feedback, 'all']) {
        const value = theirs?.get(signal)?.get(source);
        const ownValue = mine?.get(signal)?.get(source);
        const total = (value?.total || 0) - (ownValue?.total || 0);
        const passed = (value?.passed || 0) - (ownValue?.passed || 0);
        if (total >= PROJECTION_COHORT_MINIMUM) {
          result = { total, passed, rate: (passed + 1) / (total + 2), cohort, feedback: signal !== 'all', source: !!source, key: keyFor(cohort, stage, destination, signal, source) };
          break search;
        }
      }
    }
    byChannel.set(channel, { value: result });
    return result;
  };
  const yieldTo = (req: Requisition, people: ProjectionPerson[], destination: string): StageYield => {
    let expected = 0; let modeled = 0; let sourceModeled = 0; let feedbackModeled = 0;
    const estimates: (ProjectionEstimate | null)[] = [];
    for (const person of people) {
      const prediction = estimate(req, person.current, destination, person.feedback, person.source);
      estimates.push(prediction);
      if (!prediction) continue;
      expected += prediction.rate; modeled++;
      if (prediction.source) sourceModeled++;
      if (prediction.feedback) feedbackModeled++;
    }
    return { expected: modeled === people.length ? expected : null, modeled, total: people.length, sourceModeled, feedbackModeled, estimates };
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
