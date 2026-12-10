/**
 * Juicebox outreach for the Claude connector: stored rows in (read by the
 * caller with the member's own token), the same outreach section Ask reads
 * out, with outreach by company and, when asked, named companies added up.
 *
 * The connector has no Juicebox connection status (the function serves
 * people, not connected apps), so it reads the sync's own record of what it
 * read: no week read means not connected, or not synced yet; otherwise the
 * newest read is "as of".
 */
import type { AnonymizationMaps, OutreachPackSection } from '../productivity-dashboard/types/askTypes';
import type { User } from '../productivity-dashboard/types/entities';
import type { MetricFilters } from '../productivity-dashboard/types/metrics';
import type { OutreachSnapshot } from '../productivity-dashboard/types/outreach';
import type { SourcingActivityRow, SourcingWeekRow } from '../productivity-dashboard/services/juiceboxIntegrationService';
import { buildOutreachSummary } from '../productivity-dashboard/services/outreachService';
import { buildCompanyOutreach, companyLabel, searchCompanies, type CompanyOutreachRow, type CompanyWeekRead } from '../productivity-dashboard/services/outreachCompanyService';
import { buildOutreachPackSection, buildCompanyPackSection, companyRow, companyTermsInQuestion } from '../productivity-dashboard/services/askOutreachPack';

export interface OutreachPackInput {
  weeklyRows: SourcingActivityRow[];
  weeks: SourcingWeekRow[];
  companyRows: CompanyOutreachRow[] | null;
  companyWeeks: CompanyWeekRead[] | null;
  users: User[];
  anonMaps: AnonymizationMaps;
  filters: MetricFilters;
  /** Company names or parts of names to add up (any case). */
  companies?: string[];
  /** A question: the company names it uses are added up too (as Ask does). */
  question?: string;
  now: Date;
}

export function outreachPackFromRows(input: OutreachPackInput): OutreachPackSection {
  const { weeklyRows, weeks, companyRows, companyWeeks, users, anonMaps, filters, now } = input;
  const reads = weeks.map(w => w.synced_at).filter(Boolean).sort();
  const lastRead = reads[reads.length - 1] ?? null;
  const snapshot: OutreachSnapshot = {
    orgId: null,
    available: true,
    connection: lastRead
      ? { connected: true, status: 'connected', sync_enabled: true, last_synced_at: lastRead, last_sync_started_at: null, last_sync_error: null }
      : { connected: false },
    connectionError: null,
    rows: weeklyRows,
    weeks,
    rowsError: null,
    checkedAt: now.getTime(),
    loadedAt: now.getTime(),
    rowsSyncedAt: lastRead,
  };
  const window = { kind: 'range' as const, dateRange: filters.dateRange };
  const summary = buildOutreachSummary({ snapshot, window, filters, users, now });
  const section = buildOutreachPackSection(summary, anonMaps);
  if (!section.available || !companyRows || !companyWeeks) return section;
  const companies = buildCompanyOutreach({ rows: companyRows, weeks: companyWeeks, window, filters, users, now });
  const byCompany = buildCompanyPackSection(companies);
  const terms = [...new Set([
    ...(input.companies ?? []).map(t => t.trim().toLowerCase()).filter(Boolean),
    ...(input.question ? companyTermsInQuestion(input.question, companies) : []),
  ])];
  if (byCompany.available && terms.length) {
    const found = searchCompanies(companies, terms);
    const whole = companies.total?.contacted ?? 0;
    byCompany.asked = {
      terms: found.terms,
      names_added: found.companies.map(l => companyLabel(l.company)),
      unmatched_terms: found.unmatched,
      combined: companyRow(found.companies.map(l => companyLabel(l.company)).join(' + '), found.counts, whole),
      companies: found.companies.map(l => companyRow(companyLabel(l.company), l.counts, whole)),
    };
  }
  return { ...section, by_company: byCompany };
}
