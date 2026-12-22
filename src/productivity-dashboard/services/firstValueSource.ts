/**
 * Where a workspace's first data came from, for the first-visit events
 * (first_value_shown / first_value_opened carry it as `source`). The
 * Greenhouse waiting screen tags 'gh' when it opens the dashboard, on its own
 * or from "Open dashboard". The first tag a workspace gets in this browser is
 * kept; later ones do not overwrite it.
 */

export type FirstValueSource = 'demo' | 'csv' | 'gh';

const SOURCES: readonly FirstValueSource[] = ['demo', 'csv', 'gh'];
const key = (orgId: string) => `platovue_first_value_source:${orgId}`;

export function recordFirstValueSource(orgId: string, source: FirstValueSource): void {
  try {
    if (!localStorage.getItem(key(orgId))) localStorage.setItem(key(orgId), source);
  } catch {
    // Nothing kept: the first-visit event goes without a source.
  }
}

export function readFirstValueSource(orgId: string): FirstValueSource | null {
  try {
    const stored = localStorage.getItem(key(orgId));
    return (SOURCES as readonly string[]).includes(stored ?? '') ? (stored as FirstValueSource) : null;
  } catch {
    return null;
  }
}
