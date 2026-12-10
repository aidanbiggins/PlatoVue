import type { PipelineProjection } from './openReqProjection';

export interface PipelineHealth {
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  label: string;
  detail: string;
}
/**
 * The roles the pipeline is not assessed for at all: paused, or nothing left
 * to fill. Coverage is grey for them, and the stage gap rule marks no gaps.
 */
export function pipelineNotAssessed(remaining: number | null, paused = false): PipelineHealth | null {
  if (paused) return { tone: 'neutral', label: 'Paused', detail: 'Resume the role before assessing coverage.' };
  if (remaining === 0) return { tone: 'neutral', label: 'No openings to fill', detail: 'Review accepted offers and planned starts.' };
  return null;
}
export function openReqPipelineHealth(projection: PipelineProjection | undefined, remaining: number | null, paused = false): PipelineHealth {
  const notAssessed = pipelineNotAssessed(remaining, paused);
  if (notAssessed) return notAssessed;
  if (remaining === null || !Number.isSafeInteger(remaining) || remaining < 0 || !projection || projection.modeled !== projection.active
    || projection.fillProbability === null || !Number.isFinite(projection.fillProbability) || projection.fillProbability < 0 || projection.fillProbability > 1
    || projection.expectedAcceptances === null || !Number.isFinite(projection.expectedAcceptances) || projection.expectedAcceptances < 0) {
    return { tone: 'neutral', label: 'Needs evidence', detail: 'Not enough evidence to assess the full pipeline. Unknown is not a shortfall.' };
  }
  const probability = projection.fillProbability;
  const tone = probability >= 0.8 && projection.expectedAcceptances >= remaining ? 'success' : probability >= 0.5 ? 'warning' : 'danger';
  return { tone, label: tone === 'success' ? 'Enough if rates hold' : tone === 'warning' ? 'Pipeline at risk' : 'More pipeline needed',
    detail: `${Math.round(probability * 100)}% modeled chance of filling ${remaining} ${remaining === 1 ? 'opening' : 'openings'}; ≈${projection.expectedAcceptances.toFixed(1)} expected acceptances. Conditional on historical rates, not validated confidence or an on-time prediction.` };
}
