export type NormalizedSourceCategory = 'Sourced' | 'Applied (Job Board)' | 'Applied (Career Site)' | 'Referral' | 'Internal' | 'Agency' | 'University' | 'Unknown';
export interface SourceCategoryMapping { rawSource: string; category: NormalizedSourceCategory }
interface SourceRow { source?: unknown; raw_source?: string | null; source_type?: string | null; sourced_by_id?: unknown; is_prospect?: unknown }
// ===== DEFAULT SOURCE MAPPINGS =====

/** Maps lowercase raw source → normalized category */
const DEFAULT_SOURCE_MAP: ReadonlyMap<string, NormalizedSourceCategory> = new Map([
  // Sourced
  ['recruiter submission', 'Sourced'],
  ['recruiter sourced', 'Sourced'],
  ['recruiter', 'Sourced'],
  ['direct source', 'Sourced'],
  ['proactive', 'Sourced'],
  ['sourced', 'Sourced'],
  ['crm', 'Sourced'],
  ['internal sourcing', 'Sourced'],
  ['linkedin (prospecting)', 'Sourced'],
  ['prospecting', 'Sourced'],
  ['linkedin recruiter', 'Sourced'],
  ['talent community', 'Sourced'],

  // Applied (Job Board)
  ['linkedin', 'Applied (Job Board)'],
  ['linkedin (sponsored)', 'Applied (Job Board)'],
  ['linkedin.com', 'Applied (Job Board)'],
  ['indeed', 'Applied (Job Board)'],
  ['indeed (sponsored)', 'Applied (Job Board)'],
  ['indeed.com', 'Applied (Job Board)'],
  ['glassdoor', 'Applied (Job Board)'],
  ['glassdoor.com', 'Applied (Job Board)'],
  ['ziprecruiter', 'Applied (Job Board)'],
  ['ziprecruiter.com', 'Applied (Job Board)'],
  ['monster', 'Applied (Job Board)'],
  ['monster.com', 'Applied (Job Board)'],
  ['dice', 'Applied (Job Board)'],
  ['dice.com', 'Applied (Job Board)'],
  ['hired.com', 'Applied (Job Board)'],
  ['angellist', 'Applied (Job Board)'],
  ['talentify', 'Applied (Job Board)'],
  ['naukri', 'Applied (Job Board)'],
  ['naukri.com', 'Applied (Job Board)'],
  ['careerbuilder', 'Applied (Job Board)'],
  ['careerbuilder.com', 'Applied (Job Board)'],
  ['job board', 'Applied (Job Board)'],
  ['job boards', 'Applied (Job Board)'],
  ['external job board', 'Applied (Job Board)'],
  // Greenhouse standard source names
  ['linkedin limited listing', 'Applied (Job Board)'],
  ['linkedin (social media)', 'Applied (Job Board)'],
  ['linkedin (job posting)', 'Applied (Job Board)'],
  ['indeed (job posting)', 'Applied (Job Board)'],
  ['mygreenhouse jobs', 'Applied (Job Board)'],
  ['mygreenhouse job alerts', 'Applied (Job Board)'],
  ['glassdoor (job posting)', 'Applied (Job Board)'],

  // Applied (Career Site)
  ['career site', 'Applied (Career Site)'],
  ['career portal', 'Applied (Career Site)'],
  ['company website', 'Applied (Career Site)'],
  ['jobs page on your website', 'Applied (Career Site)'],   // Greenhouse default careers-page source
  ['careers site', 'Applied (Career Site)'],
  ['careers page', 'Applied (Career Site)'],
  ['direct application', 'Applied (Career Site)'],
  ['inbound', 'Applied (Career Site)'],

  // Referral
  ['referral', 'Referral'],
  ['employee referral', 'Referral'],
  ['email a friend', 'Referral'],
  ['former employee referral', 'Referral'],
  ['internal referral', 'Referral'],

  // Internal
  ['current employee', 'Internal'],
  ['internal', 'Internal'],
  ['internal applicant', 'Internal'],
  ['internal transfer', 'Internal'],
  ['re-hire', 'Internal'],
  ['re-hire (former employee)', 'Internal'],
  ['rehire', 'Internal'],
  ['former employee', 'Internal'],

  // Agency
  ['agency', 'Agency'],
  ['agency - with fee', 'Agency'],
  ['staffing agency', 'Agency'],
  ['recruitment agency', 'Agency'],
  ['search firm', 'Agency'],

  // University
  ['university', 'University'],
  ['campus', 'University'],
  ['college', 'University'],
  ['handshake', 'University'],
  ['campus recruiting', 'University'],

  // Unknown
  ['other', 'Unknown'],
  ['other (not listed)', 'Unknown'],
  ['unknown', 'Unknown'],
  ['n/a', 'Unknown'],
  ['not specified', 'Unknown'],
]);

/** Substring patterns for fallback matching */
// ATS-provided source categories (Greenhouse source types) → our buckets.
// Checked before the name maps: the ATS knows "Northwind Staffing" is an agency
// even when we have never seen the name.
const ATS_SOURCE_TYPE_MAP: ReadonlyMap<string, NormalizedSourceCategory> = new Map([
  ['job boards', 'Applied (Job Board)'],
  ['job board', 'Applied (Job Board)'],
  ['third-party boards', 'Applied (Job Board)'],   // Greenhouse's actual label
  ['third party boards', 'Applied (Job Board)'],
  ['mygreenhouse', 'Applied (Job Board)'],
  ['social media', 'Applied (Job Board)'],
  ['jobs page', 'Applied (Career Site)'],
  ['company marketing', 'Applied (Career Site)'],
  ['careers page', 'Applied (Career Site)'],
  ['referrals', 'Referral'],
  ['referral', 'Referral'],
  ['agencies', 'Agency'],
  ['agency', 'Agency'],
  ['internal', 'Internal'],
  ['internal applicants', 'Internal'],
  ['campus', 'University'],
  ['university', 'University'],
  ['prospecting', 'Sourced'],
  ['direct sourcing', 'Sourced'],
  ['sourced', 'Sourced'],
  ['sourcing', 'Sourced'],
]);

const SUBSTRING_FALLBACKS: ReadonlyArray<[string, NormalizedSourceCategory]> = [
  ['career site', 'Applied (Career Site)'],
  ['career portal', 'Applied (Career Site)'],
  ['referral', 'Referral'],
  ['agency', 'Agency'],
  ['university', 'University'],
  ['campus', 'University'],
  ['linkedin', 'Applied (Job Board)'],
  ['indeed', 'Applied (Job Board)'],
];

// ===== PUBLIC API =====

export interface SourceNormalizerResult<T> {
  candidates: Array<T & { normalized_source_category: NormalizedSourceCategory }>;
  unmappedSources: string[];
}

/**
 * Normalize candidate source fields to canonical categories.
 *
 * Critical rule: null/empty source → "Unknown". NEVER "Sourced".
 *
 * Lookup order:
 * 1. Org config custom overrides
 * 2. Default exact-match map
 * 3. Substring fallback patterns
 * 4. "Unknown" (with source flagged as unmapped)
 *
 * Pure function — does not mutate inputs.
 */
export function normalizeSourceRows<T extends SourceRow>(
  candidates: T[],
  customMappings?: SourceCategoryMapping[]
): SourceNormalizerResult<T> {
  // Build custom map (org overrides take precedence)
  const customMap = new Map<string, NormalizedSourceCategory>();
  if (customMappings) {
    for (const m of customMappings) {
      customMap.set(m.rawSource.toLowerCase().trim(), m.category);
    }
  }

  const unmappedSet = new Set<string>();

  const result = candidates.map(c => {
    const rawSource = c.raw_source ?? (typeof c.source === 'string' ? c.source : undefined);
    let category = categorizeSource(rawSource, customMap, unmappedSet, c.source_type);
    // Greenhouse recorded no channel, but it did record who is credited
    // for the application, or that it is a prospect (someone a recruiter
    // added proactively). Either is sourcing by the ATS's own definition,
    // and a truer answer than "Unknown". A source the ATS did name always wins.
    if (category === 'Unknown' && !customMap.has(rawSource?.toLowerCase().trim() ?? '') && !c.source_type && (c.sourced_by_id || c.is_prospect)) {
      category = 'Sourced';
    }
    return {
      ...c,
      raw_source: rawSource ?? undefined,
      normalized_source_category: category,
    };
  });

  return {
    candidates: result,
    unmappedSources: Array.from(unmappedSet).sort(),
  };
}

// ===== INTERNAL =====

function categorizeSource(
  rawSource: string | null | undefined,
  customMap: Map<string, NormalizedSourceCategory>,
  unmappedSet: Set<string>,
  atsSourceType?: string | null
): NormalizedSourceCategory {
  // Null/empty → Unknown. NEVER Sourced.
  if (!rawSource || rawSource.trim() === '') {
    return 'Unknown';
  }

  const normalized = rawSource.toLowerCase().trim();

  // 1. Custom org mappings
  const custom = customMap.get(normalized);
  if (custom) return custom;

  // 1b. The ATS's own category for this source, when it supplied one
  if (atsSourceType) {
    const byType = ATS_SOURCE_TYPE_MAP.get(atsSourceType.toLowerCase().trim());
    if (byType) return byType;
  }

  // 2. Default exact-match
  const defaultMatch = DEFAULT_SOURCE_MAP.get(normalized);
  if (defaultMatch) return defaultMatch;

  // 3. Substring fallback
  for (const [pattern, category] of SUBSTRING_FALLBACKS) {
    if (normalized.includes(pattern)) return category;
  }

  // 4. Unmapped
  unmappedSet.add(rawSource.trim());
  return 'Unknown';
}
