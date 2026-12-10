/**
 * The Hiring Blueprint's inputs live in the URL, so a plan survives a reload,
 * a background sync and a shared link (plan decision, 2026-10-21). What-if
 * edits are session-only and never in the URL: a link always opens on your
 * data.
 */

import type { BlueprintConfidence } from '../../../services/blueprint/blueprintPlan';
import type { RoleProfile } from '../../../types/forecastingTypes';

export interface BlueprintParams {
  profile: RoleProfile;
  /** The title the user typed, if any: it fills the fields from matching past roles. */
  title?: string;
  hires: number;
  /** YYYY-MM-DD, or null. */
  target: string | null;
  confidence: BlueprintConfidence;
}

const CONFIDENCES: BlueprintConfidence[] = [50, 75, 90];
export const MAX_HIRES = 50;

export function readBlueprintParams(search: URLSearchParams): BlueprintParams {
  const hires = Number(search.get('hires'));
  const conf = Number(search.get('conf')) as BlueprintConfidence;
  const target = search.get('target');
  return {
    profile: {
      function: search.get('fn') ?? '',
      level: search.get('level') ?? '',
      jobFamily: search.get('family') ?? '',
      locationType: search.get('loc') ?? '',
      office: search.get('office') || undefined,
      hiringManagerId: search.get('hm') || undefined,
    },
    title: (search.get('title') ?? '').slice(0, 120),
    hires: Number.isInteger(hires) && hires >= 1 ? Math.min(MAX_HIRES, hires) : 1,
    target: target && /^\d{4}-\d{2}-\d{2}$/.test(target) ? target : null,
    confidence: CONFIDENCES.includes(conf) ? conf : 75,
  };
}

export function writeBlueprintParams(params: BlueprintParams): URLSearchParams {
  const out = new URLSearchParams();
  const set = (key: string, value: string | undefined | null) => { if (value) out.set(key, value); };
  set('fn', params.profile.function);
  set('level', params.profile.level);
  set('family', params.profile.jobFamily);
  set('loc', params.profile.locationType);
  set('office', params.profile.office);
  set('title', params.title);
  set('hm', params.profile.hiringManagerId);
  if (params.hires !== 1) out.set('hires', String(params.hires));
  set('target', params.target);
  if (params.confidence !== 75) out.set('conf', String(params.confidence));
  return out;
}

export { parseDay, formatDay, formatShortDay } from '../../../services/blueprint/blueprintSummary';
