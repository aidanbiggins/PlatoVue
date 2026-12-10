import { createProjectionModel, groupedFillProbability } from '../openReqProjection';
import type { Requisition } from '../../types/entities';

const req = { req_id: 'new', function: 'Engineering', level: 'Senior' } as Requisition;
const history = { ...req, req_id: 'old' };
it('integrates shared rate uncertainty instead of treating identical rates as independent certainties', () => {
  expect(groupedFillProbability([{ count: 2, passed: 0, total: 0 }], 1)).toBeCloseTo(2 / 3);
  expect(groupedFillProbability([{ count: 2, passed: 0, total: 0 }], 2)).toBeCloseTo(1 / 3);
  expect(groupedFillProbability([{ count: 1, passed: 0, total: 0 }, { count: 1, passed: 0, total: 0 }], 2)).toBeCloseTo(0.25);
});
it('handles empty, impossible, large and invalid targets without runaway allocation', () => {
  expect(groupedFillProbability([], 1)).toBe(0);
  expect(groupedFillProbability([], 0)).toBe(1);
  expect(groupedFillProbability([], -1)).toBeNull();
  expect(groupedFillProbability([{ count: 100000, passed: 5, total: 100 }], 101)).toBeNull();
  expect(groupedFillProbability([{ count: 10000, passed: 5, total: 100 }], 5)).toBeGreaterThan(0.99);
});
it('falls back without inventing feedback effects, excludes own role and withholds incomplete coverage', () => {
  const model = createProjectionModel(['Review', 'Screen']);
  for (let index = 0; index < 40; index++) model.add(history, 'Review', 'accepted', 'none', index < 10);
  expect(model.estimate(history, 'Review', 'accepted')).toBeNull();
  expect(model.estimate(req, 'Review', 'accepted', 'positive')).toMatchObject({ feedback: false, total: 40, rate: 11 / 42 });
  expect(model.project(req, [{ current: 'Review', feedback: 'none' }, { current: 'Other', feedback: 'none' }], 1)).toMatchObject({ modeled: 1, expectedAcceptances: null, fillProbability: null });
});
it('learns feedback associations and direct later-stage arrivals rather than multiplying skipped-stage rates', () => {
  const model = createProjectionModel(['Review', 'Screen', 'Offer']);
  for (let index = 0; index < 40; index++) {
    model.add(history, 'Screen', 'accepted', 'positive', index < 30);
    model.add(history, 'Screen', 'accepted', 'negative', index < 2);
    model.add(history, 'Screen', 'Offer', 'positive', index < 35);
  }
  const positive = model.project(req, [{ current: 'Screen', feedback: 'positive' }], 1);
  const negative = model.project(req, [{ current: 'Screen', feedback: 'negative' }], 1);
  expect(positive.feedbackModeled).toBe(1);
  expect(positive.fillProbability!).toBeGreaterThan(negative.fillProbability!);
  expect(positive.arrivals[2]).toMatchObject({ expected: 36 / 42, modeled: 1, eligible: 1 });
});

it('learns channel effects for the same role without assuming sourced candidates are stronger', () => {
  const model = createProjectionModel(['Final', 'Offer']);
  for (let index = 0; index < 40; index++) {
    for (const destination of ['Offer', 'accepted']) {
      model.add(history, 'Final', destination, 'none', index < 4, 'Sourced');
      model.add(history, 'Final', destination, 'none', index < 32, 'Applied (Career Site)');
    }
  }
  const sourced = model.project(req, [{ current: 'Final', feedback: 'none', source: 'Sourced' }], 1);
  const applicant = model.project(req, [{ current: 'Final', feedback: 'none', source: 'Applied (Career Site)' }], 1);
  expect(sourced.sourceModeled).toBe(1);
  expect(sourced.expectedAcceptances).toBeCloseTo(5 / 42);
  expect(applicant.expectedAcceptances).toBeCloseTo(33 / 42);
  expect(applicant.fillProbability!).toBeGreaterThan(sourced.fillProbability!);
  const mixed = model.yieldTo(req, [{ current: 'Final', feedback: 'none', source: 'Sourced' }, { current: 'Final', feedback: 'none', source: 'Applied (Career Site)' }], 'Offer');
  expect(mixed.expected).toBeCloseTo(38 / 42);
  expect(mixed).toMatchObject({ sourceModeled: 2, modeled: 2, total: 2 });
});

it('matches job family, level and job location before pooling channels across the company', () => {
  const model = createProjectionModel(['Final']);
  const local = { ...history, job_family: 'Software', location_region: 'AMER', location_city: 'Eugene' } as Requisition;
  const remote = { ...local, req_id: 'remote', location_city: 'Boston' };
  const differentLevel = { ...local, req_id: 'junior', level: 'Junior' };
  const differentFamily = { ...local, req_id: 'hardware', job_family: 'Hardware' };
  for (let index = 0; index < 40; index++) {
    model.add(local, 'Final', 'accepted', 'none', index < 30, 'Sourced');
    for (const other of [remote, differentLevel, differentFamily]) model.add(other, 'Final', 'accepted', 'none', false, 'Sourced');
  }
  expect(model.estimate({ ...local, req_id: 'new-local' }, 'Final', 'accepted', 'none', 'Sourced')).toMatchObject({ total: 40, rate: 31 / 42, source: true });
});

it('falls back for small or unknown source samples and excludes the assessed role within each source', () => {
  const model = createProjectionModel(['Final']);
  for (let index = 0; index < 40; index++) model.add(history, 'Final', 'accepted', 'none', index < 20, 'Referral');
  model.add(history, 'Final', 'accepted', 'none', true, 'Sourced');
  for (let index = 0; index < 100; index++) model.add(req, 'Final', 'accepted', 'none', true, 'Sourced');
  expect(model.estimate(req, 'Final', 'accepted', 'none', 'Sourced')).toMatchObject({ total: 41, source: false, rate: 22 / 43 });
  expect(model.estimate(req, 'Final', 'accepted', 'none', 'Unknown')).toMatchObject({ total: 41, source: false, rate: 22 / 43 });
  expect(model.estimate(history, 'Final', 'accepted', 'none', 'Referral')).toMatchObject({ total: 100, source: false });
});

it('combines source and pre-exit feedback rather than substituting a source bonus', () => {
  const model = createProjectionModel(['Final']);
  for (let index = 0; index < 40; index++) {
    model.add(history, 'Final', 'accepted', 'positive', index < 30, 'Sourced');
    model.add(history, 'Final', 'accepted', 'negative', index < 3, 'Sourced');
  }
  const estimate = model.estimate(req, 'Final', 'accepted', 'negative', 'Sourced');
  expect(estimate).toMatchObject({ rate: 4 / 42, source: true, feedback: true, total: 40 });
  expect(model.yieldTo(req, [{ current: 'Final', source: 'Sourced', feedback: 'negative' }, { current: 'Unmapped', source: 'Sourced', feedback: 'none' }], 'accepted')).toMatchObject({ expected: null, modeled: 1, total: 2 });
});
