// Harvest v3 for the daily presence sweep (_shared/greenhousePresence.ts):
// the two Greenhouse calls the sweep makes.
//
//   walk   GET /v3/applications?per_page=500&fields=id
//          (rel="next" cursor; ids only, every status, prospects included:
//          no filter is sent)
//   check  GET /v3/applications?ids={id}&fields=id: gone when the list does
//          not contain it (v3 has no single-row 404)
//
// Everything else (seen ids, the 2%/500 safety stop, the recheck before a
// mark, finishing) is the sweep's own code.

import { harvestV3Fetch, type V3Session } from '../greenhouseV3.ts';
import type { PresenceIO } from '../greenhousePresence.ts';
import { V3_PER_PAGE } from './common.ts';

/** The Greenhouse half of PresenceIO, read from Harvest v3. GET-only. */
export function v3PresenceGreenhouse(session: V3Session): Pick<PresenceIO, 'listPage' | 'applicationExists'> {
  return {
    async listPage(url) {
      const page = await harvestV3Fetch<{ id?: unknown }>(session, url
        ? { pathOrUrl: url }
        : { pathOrUrl: '/v3/applications', query: { per_page: V3_PER_PAGE, fields: 'id' } });
      // Only the id is read; nothing else from the payload is kept.
      const ids = page.rows.map((row) => row?.id).filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id));
      return { ids, nextUrl: page.nextUrl };
    },
    async applicationExists(id) {
      // Any failure (auth, rate limit, 5xx) throws: only a
      // clean answer that does not contain the id can mark it.
      const page = await harvestV3Fetch<{ id?: unknown }>(session, { pathOrUrl: '/v3/applications', query: { ids: String(id), fields: 'id' } });
      return page.rows.some((row) => row?.id === id);
    },
  };
}
