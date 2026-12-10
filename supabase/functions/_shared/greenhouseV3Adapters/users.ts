// /v3/users → the v1 /users row persistUsers reads.

import type { V3Session } from '../greenhouseV3.ts';
import { asV1Page, walkV3, type V1ShapedPage, type V3WalkStart } from './common.ts';

export interface V3User {
  id: number;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  primary_email?: string | null;
  deactivated?: boolean | null;
  created_at?: string | null;
  updated_at?: string | null;
  employee_id?: string | null;
  site_admin?: boolean | null;
  emails?: string[] | null;
}

/** The v1 /users fields persistUsers reads (greenhouse-backfill persistUsers). */
export interface V1User {
  id: number;
  name: string | null;
  first_name: string | null;
  last_name: string | null;
  primary_email_address: string | null;
  disabled: boolean;
  created_at: string | null;
  updated_at: string | null;
  employee_id: string | null;
  site_admin: boolean;
  emails: string[];
}

/** v3 renames: primary_email → primary_email_address, deactivated → disabled. */
export function userToV1(user: V3User): V1User {
  return {
    id: user.id,
    name: user.name ?? null,
    first_name: user.first_name ?? null,
    last_name: user.last_name ?? null,
    primary_email_address: user.primary_email ?? null,
    disabled: user.deactivated === true,
    created_at: user.created_at ?? null,
    updated_at: user.updated_at ?? null,
    employee_id: user.employee_id ?? null,
    site_admin: user.site_admin === true,
    emails: Array.isArray(user.emails) ? user.emails.filter((e): e is string => typeof e === 'string') : [],
  };
}

/**
 * /v3/users pages as v1 /users pages. Active and deactivated users both come
 * back (no `deactivated` filter). Service accounts (the ISU and the
 * "[HARVEST]…" key accounts v1 listed) are hidden by default in v3; the
 * backfill's name filter stays as a second guard.
 */
export async function* fetchV3UserPages(session: V3Session, start: V3WalkStart = {}): AsyncGenerator<V1ShapedPage<V1User>> {
  for await (const page of walkV3<V3User>(session, '/v3/users', start, {})) {
    yield asV1Page(page, page.rows.map(userToV1));
  }
}
