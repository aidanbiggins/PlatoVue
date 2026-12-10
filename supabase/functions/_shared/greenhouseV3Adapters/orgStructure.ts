// /v3/departments and /v3/offices → v1 shapes. The sync uses them two ways:
// counts on the Settings card (greenhouse-discover) and id → name lookups
// that rebuild a job's departments[] / offices[] (see jobs.ts).

import type { V3Session } from '../greenhouseV3.ts';
import { fetchAllV3, isPositiveInt } from './common.ts';

export interface V3Department {
  id: number;
  name?: string | null;
  parent_id?: number | null;
  external_id?: string | null;
}

export interface V3Office {
  id: number;
  name?: string | null;
  parent_id?: number | null;
  external_id?: string | null;
  location?: string | null;
  primary_in_house_contact_user_id?: number | null;
}

export interface V1Department {
  id: number;
  name: string | null;
  parent_id: number | null;
  child_ids: number[];
  external_id: string | null;
}

export interface V1Office {
  id: number;
  name: string | null;
  location: { name: string | null };
  primary_contact_user_id: number | null;
  parent_id: number | null;
  child_ids: number[];
  external_id: string | null;
}

/** v1 child_ids, rebuilt from parent_id (v3 dropped the field). Only correct over the full list. */
function childIds(rows: ReadonlyArray<{ id: number; parent_id?: number | null }>): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const row of rows) {
    if (!isPositiveInt(row.parent_id) || !isPositiveInt(row.id)) continue;
    const list = out.get(row.parent_id) ?? [];
    list.push(row.id);
    out.set(row.parent_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => a - b);
  return out;
}

/** The full department list in v1 shape. Pass every department: child_ids are derived from the set. */
export function departmentsToV1(rows: readonly V3Department[]): V1Department[] {
  const children = childIds(rows);
  return rows.filter((d) => isPositiveInt(d?.id)).map((d) => ({
    id: d.id,
    name: d.name ?? null,
    parent_id: d.parent_id ?? null,
    child_ids: children.get(d.id) ?? [],
    external_id: d.external_id ?? null,
  }));
}

/**
 * The full office list in v1 shape. v3 renames primary_contact_user_id to
 * primary_in_house_contact_user_id and flattens location to a string.
 */
export function officesToV1(rows: readonly V3Office[]): V1Office[] {
  const children = childIds(rows);
  return rows.filter((o) => isPositiveInt(o?.id)).map((o) => ({
    id: o.id,
    name: o.name ?? null,
    location: { name: o.location ?? null },
    primary_contact_user_id: o.primary_in_house_contact_user_id ?? null,
    parent_id: o.parent_id ?? null,
    child_ids: children.get(o.id) ?? [],
    external_id: o.external_id ?? null,
  }));
}

/** Every department (small; no delta). */
export async function fetchV3Departments(session: V3Session): Promise<V3Department[]> {
  return fetchAllV3<V3Department>(session, '/v3/departments');
}

/** Every office (small; no delta). */
export async function fetchV3Offices(session: V3Session): Promise<V3Office[]> {
  return fetchAllV3<V3Office>(session, '/v3/offices');
}
