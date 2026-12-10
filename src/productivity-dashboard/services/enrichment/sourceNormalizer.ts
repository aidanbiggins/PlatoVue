import type { Candidate } from '../../types';
import type { SourceCategoryMapping } from '../../types/enrichmentTypes';
import { normalizeSourceRows } from '../../../shared/sourceCategory';

export interface SourceNormalizerResult {
  candidates: Candidate[];
  unmappedSources: string[];
}

export function normalizeSources(candidates: Candidate[], customMappings?: SourceCategoryMapping[]): SourceNormalizerResult {
  return normalizeSourceRows(candidates, customMappings);
}
