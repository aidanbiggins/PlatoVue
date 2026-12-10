// Recruiter attribution.
//
// Who gets credit for a candidate's outcome. An explicit recruiter credit on
// the row (credited_to_id, from CSV/iCIMS imports) wins. Greenhouse rows carry
// none: Greenhouse's credited_to is SOURCE credit (sourcer/referrer), stored
// as sourced_by_id, and outcomes go to the req's responsible recruiter. Without
// a credit the req's current owner is the fallback, except that nobody is
// credited with an outcome that happened
// before they existed in the ATS: a recruiter who joined in July did not
// make April's hires on the reqs they inherited. When the fallback fails
// that bound the candidate is unattributed (null), never guessed.

import type { Candidate, Requisition, User } from '../../types/entities';

/** The date an outcome landed, if the candidate has one. */
export function outcomeDate(c: Candidate): Date | null {
  return c.hired_at ?? c.offer_accepted_at ?? c.rejected_at ?? c.withdrawn_at ?? c.offer_extended_at ?? null;
}

export function attributeRecruiters(
  candidates: Candidate[],
  requisitions: Requisition[],
  users: User[]
): { candidates: Candidate[]; unattributedOutcomes: number } {
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));
  const joinedAt = new Map<string, Date>();
  for (const u of users) if (u.ats_created_at) joinedAt.set(u.user_id, u.ats_created_at);

  let unattributedOutcomes = 0;
  const out = candidates.map(c => {
    const credited = c.credited_to_id?.trim();
    if (credited) return { ...c, attributed_recruiter_id: credited };
    const owner = reqById.get(c.req_id)?.recruiter_id ?? null;
    if (!owner) return { ...c, attributed_recruiter_id: null };
    const when = outcomeDate(c);
    const joined = joinedAt.get(owner);
    if (when && joined && joined > when) {
      unattributedOutcomes++;
      return { ...c, attributed_recruiter_id: null };
    }
    return { ...c, attributed_recruiter_id: owner };
  });
  return { candidates: out, unattributedOutcomes };
}
