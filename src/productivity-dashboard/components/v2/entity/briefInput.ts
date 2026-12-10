// A shared panel takes the brief alone or the whole useEntityBrief result:
// either way it reads the brief, the clock the build used (the drawers date
// their rows by it) and whether owed scorecards are known yet.

import type { EntityBrief } from '../../../hooks/useEntityBrief';
import type { PhoneBrief } from '../../../services/phoneBriefService';

export type BriefInput = PhoneBrief | EntityBrief | null | undefined;

export function readBriefInput(input: BriefInput): { brief: PhoneBrief | null; cutoff: Date | null; scorecardsReady: boolean } {
  if (!input) return { brief: null, cutoff: null, scorecardsReady: false };
  if ('closeToOffer' in input) return { brief: input, cutoff: null, scorecardsReady: true };
  return { brief: input.brief, cutoff: input.cutoff, scorecardsReady: input.scorecardsReady };
}
