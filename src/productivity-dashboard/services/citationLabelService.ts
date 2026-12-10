/**
 * Citation Label Service
 * Maps technical fact pack paths to human-readable labels
 * Used to display friendly citation names instead of raw key paths
 */

// Mapping from technical citation paths to human-readable labels
const CITATION_LABELS: Record<string, string> = {
  // KPIs
  'kpis.median_ttf_days': 'Median time to fill (TTF)',
  'kpis.offer_accept_rate': 'Offer accept rate',
  'kpis.overall_fill_rate': 'Fill rate',
  'kpis.decay_rate_per_day': 'Decay rate',
  'kpis.req_decay_rate_per_day': 'Req decay rate',
  'kpis.decay_start_day': 'Decay start day',

  // Sample sizes
  'sample_sizes.total_offers': 'Total offers',
  'sample_sizes.total_accepted': 'Accepted offers',
  'sample_sizes.total_reqs': 'Total reqs',
  'sample_sizes.total_filled': 'Filled reqs',
  'sample_sizes.total_hires': 'Total hires',
  // The cohorts are requisitions ranked by time to hire (application to
  // hire); `fast_hires` / `slow_hires` are the fact pack's key names only.
  'sample_sizes.fast_hires_cohort': 'Fast reqs (count)',
  'sample_sizes.slow_hires_cohort': 'Slow reqs (count)',

  // Cohort comparison
  'cohort_comparison.fast_hires': 'Fastest-quartile reqs',
  'cohort_comparison.slow_hires': 'Slowest-quartile reqs',
  'cohort_comparison.factors': 'Cohort factors',
  'cohort_comparison.fast_hires.count': 'Fast reqs (count)',
  'cohort_comparison.slow_hires.count': 'Slow reqs (count)',
  'cohort_comparison.fast_hires.avg_ttf': 'Fast reqs avg time to hire',
  'cohort_comparison.slow_hires.avg_ttf': 'Slow reqs avg time to hire',
  'cohort_comparison.fast_hires.median_ttf': 'Fast reqs median time to hire',
  'cohort_comparison.slow_hires.median_ttf': 'Slow reqs median time to hire',

  // Decay analysis
  'candidate_decay.available': 'Candidate decay data',
  'candidate_decay.buckets': 'Decay buckets',
  'req_decay.available': 'Req decay data',
  'req_decay.buckets': 'Req decay buckets',

  // Contributing reqs
  'contributing_reqs.zombie_req_ids': 'Zombie reqs',
  'contributing_reqs.stalled_req_ids': 'Stalled reqs',
  'contributing_reqs.slow_fill_req_ids': 'Slow fill reqs',
  'contributing_reqs.fast_fill_req_ids': 'Fast fill reqs',

  // Stage timing
  'stage_timing.capability': 'Stage timing capability',
  'stage_timing.can_show_duration': 'Can show duration',
  'stage_timing.reason': 'Stage timing status',

  // Bottleneck stages
  'bottleneck_stages': 'Bottleneck stages',

  // Metadata
  'metadata.data_quality': 'Data quality',
  'metadata.date_range': 'Date range',
};

// Uppercase version mapping (AI sometimes returns uppercase)
const UPPERCASE_CITATION_LABELS: Record<string, string> = {};
Object.entries(CITATION_LABELS).forEach(([key, value]) => {
  UPPERCASE_CITATION_LABELS[key.toUpperCase()] = value;
});

/**
 * Get a human-readable label for a citation path
 * @param citation - The technical citation path (e.g., "kpis.median_ttf_days")
 * @returns Human-readable label (e.g., "Median time to fill (TTF)")
 */
export function getCitationLabel(citation: string): string {
  // Normalize the citation (remove leading/trailing whitespace)
  const normalized = citation.trim();

  // Try direct match first
  if (CITATION_LABELS[normalized]) {
    return CITATION_LABELS[normalized];
  }

  // Try uppercase match (AI sometimes returns uppercase)
  const upperKey = normalized.toUpperCase();
  if (UPPERCASE_CITATION_LABELS[upperKey]) {
    return UPPERCASE_CITATION_LABELS[upperKey];
  }

  // Try lowercase match
  const lowerKey = normalized.toLowerCase();
  if (CITATION_LABELS[lowerKey]) {
    return CITATION_LABELS[lowerKey];
  }

  // Handle specialized array patterns BEFORE generic base matching
  // Handle bottleneck_stages[n].* patterns
  if (/bottleneck_stages\[\d+\]/i.test(normalized)) {
    const suffix = normalized.match(/\.(stage|avg_days|count)$/i);
    if (suffix) {
      const suffixLabel = {
        'stage': 'stage',
        'avg_days': 'avg days',
        'count': 'count'
      }[suffix[1].toLowerCase()];
      return `Bottleneck ${suffixLabel || 'data'}`;
    }
    return 'Bottleneck stage';
  }

  // Handle candidate_decay.buckets[n].* patterns
  if (/candidate_decay\.buckets\[\d+\]/i.test(normalized)) {
    const suffix = normalized.match(/\.(label|count|rate)$/i);
    if (suffix) {
      const suffixLabel = {
        'label': 'Bucket',
        'count': 'Count',
        'rate': 'accept rate'
      }[suffix[1].toLowerCase()];
      return `Decay ${suffixLabel || 'Data'}`;
    }
    return 'Decay bucket';
  }

  // Handle req_decay.buckets[n].* patterns
  if (/req_decay\.buckets\[\d+\]/i.test(normalized)) {
    const suffix = normalized.match(/\.(label|count|rate)$/i);
    if (suffix) {
      const suffixLabel = {
        'label': 'Bucket',
        'count': 'Count',
        'rate': 'Fill rate'
      }[suffix[1].toLowerCase()];
      return `Req Decay ${suffixLabel || 'Data'}`;
    }
    return 'Req decay bucket';
  }

  // Fallback: Create a readable label from the path
  return formatCitationPathAsLabel(normalized);
}

/**
 * Format a citation path as a readable label (fallback)
 * @param path - The citation path
 * @returns A formatted label
 */
function formatCitationPathAsLabel(path: string): string {
  // Remove array indices
  const withoutIndices = path.replace(/\[\d+\]/g, '');

  // Get the last meaningful segment
  const segments = withoutIndices.split('.');
  const lastSegment = segments[segments.length - 1] || segments[0] || path;

  // Convert snake_case to Title Case
  return lastSegment
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Get a very short label for compact display
 * @param citation - The technical citation path
 * @returns Short label (1-2 words)
 */
export function getShortCitationLabel(citation: string): string {
  const fullLabel = getCitationLabel(citation);

  // Shorten common long labels
  const shortMappings: Record<string, string> = {
    'Median time to fill (TTF)': 'TTF',
    'Offer accept rate': 'Accept %',
    'Fill rate': 'Fill %',
    'Decay rate': 'Decay %',
    'Req decay rate': 'Decay %',
    'Decay start day': 'Day 0',
    'Total offers': 'Offers',
    'Accepted offers': 'Accepted',
    'Total reqs': 'Reqs',
    'Filled reqs': 'Filled',
    'Total hires': 'Hires',
    'Fastest-quartile reqs': 'Fast reqs',
    'Slowest-quartile reqs': 'Slow reqs',
    'Zombie reqs': 'Zombie',
    'Stalled reqs': 'Stalled',
    'Bottleneck stage': 'Stage',
  };

  return shortMappings[fullLabel] || fullLabel;
}

/**
 * Check if citations should be hidden from main view
 * (When there are too many to display inline nicely)
 * @param citations - Array of citation paths
 * @returns true if citations should be collapsed
 */
export function shouldCollapseCitations(citations: string[]): boolean {
  return citations.length > 3;
}

/**
 * Get a summary string for collapsed citations
 * @param citations - Array of citation paths
 * @returns Summary string like "Based on 6 data points"
 */
export function getCitationsSummary(citations: string[]): string {
  const count = citations.length;
  if (count === 0) return '';
  if (count === 1) return '1 data point';
  return `${count} data points`;
}
