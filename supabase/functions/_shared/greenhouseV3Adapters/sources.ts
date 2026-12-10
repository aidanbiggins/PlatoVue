// /v3/sources → the v1 /sources row loadSourceTypes reads (id, type.name).
// In v3 this table is also the only way to name an application's source:
// applications carry source_id instead of an embedded source{} (step 2b).

import type { V3Session } from '../greenhouseV3.ts';
import { asV1Page, walkV3, type V1ShapedPage, type V3WalkStart } from './common.ts';

export interface V3Source {
  id: number;
  name?: string | null;
  type?: { id?: number | null; name?: string | null } | null;
}

export interface V1Source {
  id: number;
  name: string | null;
  type: { id: number | null; name: string | null } | null;
}

/** Same fields in v1 and v3 ("No notable changes" per the migration guide). */
export function sourceToV1(source: V3Source): V1Source {
  return {
    id: source.id,
    name: source.name ?? null,
    type: source.type ? { id: source.type.id ?? null, name: source.type.name ?? null } : null,
  };
}

/** /v3/sources pages as v1 pages. The backfill pulls the whole list each applications invocation. */
export async function* fetchV3SourcePages(session: V3Session, start: V3WalkStart = {}): AsyncGenerator<V1ShapedPage<V1Source>> {
  for await (const page of walkV3<V3Source>(session, '/v3/sources', start, {})) {
    yield asV1Page(page, page.rows.map(sourceToV1));
  }
}
