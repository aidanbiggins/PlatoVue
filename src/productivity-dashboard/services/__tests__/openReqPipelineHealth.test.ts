import { openReqPipelineHealth } from '../openReqPipelineHealth';
import type { PipelineProjection } from '../openReqProjection';
const projection = { active: 10, modeled: 10, feedbackModeled: 0, expectedAcceptances: 2, fillProbability: 0.8, arrivals: [] } as PipelineProjection;
it('shows conditional coverage thresholds without implying a guarantee', () => {
  expect(openReqPipelineHealth(projection, 2)).toMatchObject({ tone: 'success', label: 'Enough if rates hold' });
  expect(openReqPipelineHealth({ ...projection, fillProbability: 0.799 }, 2).tone).toBe('warning');
  expect(openReqPipelineHealth({ ...projection, fillProbability: 0.5 }, 2).tone).toBe('warning');
  expect(openReqPipelineHealth({ ...projection, fillProbability: 0.499 }, 2).tone).toBe('danger');
  expect(openReqPipelineHealth({ ...projection, expectedAcceptances: 1 }, 2).tone).not.toBe('success');
});
it('does not confuse missing evidence or calibration with demonstrated pipeline failure', () => {
  for (const value of [undefined, { ...projection, modeled: 8 }, { ...projection, fillProbability: null }, { ...projection, fillProbability: NaN }]) expect(openReqPipelineHealth(value, 2).tone).toBe('neutral');
  expect(openReqPipelineHealth(projection, null).tone).toBe('neutral');
  expect(openReqPipelineHealth(projection, 0).tone).toBe('neutral');
  expect(openReqPipelineHealth(projection, 2, true).tone).toBe('neutral');
});
