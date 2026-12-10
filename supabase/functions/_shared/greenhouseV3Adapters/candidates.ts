// /v3/candidates → the v1 /candidates row processCandidates reads: id,
// first_name, last_name. Nothing else. The request names those three columns
// with `fields`, so contact details (emails, phones, addresses, social links)
// are never sent by Greenhouse, let alone stored.

import type { V3Session } from '../greenhouseV3.ts';
import { asV1Page, walkV3, type V1ShapedPage, type V3WalkStart } from './common.ts';

/** The only candidate columns requested from Greenhouse. */
export const V3_CANDIDATE_NAME_FIELDS = ['id', 'first_name', 'last_name'] as const;

export interface V3CandidateName {
  id: number;
  first_name?: string | null;
  last_name?: string | null;
}

export interface V1CandidateName {
  id: number;
  first_name: string | null;
  last_name: string | null;
}

/**
 * Copies exactly id, first_name, last_name. Any other column Greenhouse sends
 * despite `fields` is dropped here.
 */
export function candidateNameToV1(candidate: V3CandidateName): V1CandidateName {
  return {
    id: candidate.id,
    first_name: candidate.first_name ?? null,
    last_name: candidate.last_name ?? null,
  };
}

/** /v3/candidates?fields=id,first_name,last_name pages; delta by updated_at. */
export async function* fetchV3CandidateNamePages(session: V3Session, start: V3WalkStart = {}): AsyncGenerator<V1ShapedPage<V1CandidateName>> {
  for await (const page of walkV3<V3CandidateName>(session, '/v3/candidates', start, { fields: V3_CANDIDATE_NAME_FIELDS.join(',') })) {
    yield asV1Page(page, page.rows.map(candidateNameToV1));
  }
}
