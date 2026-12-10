// A stage as a reader says it, in one place: the canonical stages by their
// names on the pages of one thing ("Recruiter screen", "HM screen"), and a
// stage name from the ATS exactly as the ATS wrote it.

const STAGE_WORD: Readonly<Record<string, string>> = {
  LEAD: 'Lead',
  APPLIED: 'Applied',
  SCREEN: 'Recruiter screen',
  HM_SCREEN: 'HM screen',
  ONSITE: 'Onsite',
  FINAL: 'Final',
  OFFER: 'Offer',
  HIRED: 'Hired',
  REJECTED: 'Rejected',
  WITHDREW: 'Withdrew',
};

/** "Recruiter screen" for SCREEN; any other stage name passes through as written. */
export function stageWord(stage: string): string {
  return Object.prototype.hasOwnProperty.call(STAGE_WORD, stage) ? STAGE_WORD[stage] : stage;
}
