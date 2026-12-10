/**
 * How an answer's numbers open their rows: one place for the three blocks.
 *
 * A resolution from services/assistantEvidence either has rows (opening it
 * builds them and hands them to the shared drawer) or says why it has none.
 * Opening can still refuse: the rows are checked against the number the answer
 * printed, and when the data moved they do not match, so the reason comes back
 * for the block to show beside the number.
 */

import type { EvidenceRequest } from '../../../types/evidence';
import type { EvidenceResolution } from '../../../services/assistantEvidence';

/** Opens the rows in the shared drawer; returns the reason when it could not. */
export function openResolution(
  resolution: EvidenceResolution,
  openEvidence: (request: EvidenceRequest) => void,
): string | null {
  if (resolution.kind === 'none') return resolution.reason;
  const opened = resolution.open();
  if (opened.kind === 'none') return opened.reason;
  openEvidence(opened.request);
  return null;
}
