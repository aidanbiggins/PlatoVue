/**
 * Which applications count as sourced (owner's rule, 2026-10-10).
 *
 * An application is sourced when it is credited to someone (`sourced_by_id`)
 * AND its channel shows sourcing: Greenhouse source type Prospecting, a
 * source named for sourcing (LinkedIn (Prospecting), Internal Sourcing), or
 * a prospect a recruiter added before the person applied when Greenhouse
 * named no other channel for it (a prospect filed under Indeed is inbound).
 *
 * Greenhouse credits every application to someone: the sourcer who found the
 * person, but also whoever LOADED or MOVED a job-board, career-site, agency
 * or internal application, and, for a referral, the referring employee. A
 * credit alone is therefore not sourcing. Of one org's credited
 * non-referral hires in 90 days, 23 were Indeed or LinkedIn applicants and
 * only 4 came from a Prospecting source. So:
 *
 *   sourced                      credited AND the channel shows sourcing
 *   sourced, no sourcer credit   the channel shows sourcing, nobody credited
 *   referrals                    channel Referral, whoever is credited
 *   inbound                      everything else, credited or not
 *
 * The four groups are disjoint and add up to every application. One rule for
 * the Sourcers page, its drills and the Productivity page, so their sourced
 * numbers agree.
 */
import type { Candidate } from '../../types';
import { CandidateSource } from '../../types';
import { DEFAULT_ENRICHMENT_CONFIG, type SourceCategoryMapping } from '../../types/enrichmentTypes';
import { normalizeSourceRows } from '../../../shared/sourceCategory';
import { getNormalizedSource } from './selectors';

type SourceFacts = Pick<Candidate, 'sourced_by_id' | 'source' | 'raw_source' | 'source_type' | 'is_prospect' | 'normalized_source_category'>;

/**
 * Does this application's channel show sourcing? Its normalized source must
 * be Sourced, and the ATS must have said so.
 *
 * The Sourced channel alone is not enough. Source normalization files a
 * credited application whose source the ATS never named (Greenhouse sent
 * none, so the backfill stored "Other") as Sourced, because the credit is all
 * it has. That says who is credited, not that they source, and it is how
 * Greenhouse credits hiring managers and coordinators. So such an application
 * counts only when it is a prospect (a person a recruiter added
 * proactively); otherwise the channel must come from the source's own name or
 * the ATS's source type, asked again here without the credit.
 *
 * `customMappings` are the org's source mappings, the ones enrichment
 * normalized with (runEnrichmentPipeline: customSourceMappings, else the
 * enrichment config's sourceCategoryMappings). An org that maps a source
 * name to Sourced ('Indeed Resume' → Sourced) has named the channel
 * itself, so asking again without that mapping would take it back. The
 * default is what enrichment falls back on, and every caller of the pipeline
 * passes no other today.
 */
export function showsSourcing(c: SourceFacts, customMappings: SourceCategoryMapping[] = DEFAULT_ENRICHMENT_CONFIG.sourceCategoryMappings): boolean {
  if (getNormalizedSource(c as Candidate) !== 'Sourced') return false;
  if (c.is_prospect === true) return true;
  // The same normalization enrichment runs, given only what the ATS named
  // for the channel.
  const [named] = normalizeSourceRows([{ source: c.source, raw_source: c.raw_source ?? null, source_type: c.source_type ?? null }], customMappings).candidates;
  return named.normalized_source_category === 'Sourced';
}

/** The application came in as a referral, whoever is credited. */
export function isReferralApplication(c: SourceFacts): boolean {
  return getNormalizedSource(c as Candidate) === CandidateSource.Referral;
}

/** Credited to someone, on a channel that shows sourcing: a sourced application. */
export function isSourcedCredit(c: SourceFacts, customMappings?: SourceCategoryMapping[]): boolean {
  return !!c.sourced_by_id && showsSourcing(c, customMappings);
}

/** The channel shows sourcing, but Greenhouse names no one: "Sourced, no sourcer credit". */
export function isUncreditedSourced(c: SourceFacts, customMappings?: SourceCategoryMapping[]): boolean {
  return !c.sourced_by_id && showsSourcing(c, customMappings);
}

/**
 * Everything else: not sourced, not uncredited-sourced, not a referral,
 * whether or not someone is credited. A credited job-board, career-site,
 * agency or internal application lands here.
 */
export function isInboundApplication(c: SourceFacts, customMappings?: SourceCategoryMapping[]): boolean {
  return !isReferralApplication(c) && !showsSourcing(c, customMappings);
}
