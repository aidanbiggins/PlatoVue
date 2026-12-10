/**
 * Outreach by company: the summary over a window and the master filters,
 * the search that adds companies together, the pack's company section and
 * the question that names companies, the no-AI answer, and the connector's
 * build from stored rows.
 */
import {
  buildCompanyOutreach, companySearchTerms, formatShare, searchCompanies, NO_PROFILE_LABEL,
  type CompanyOutreachRow, type CompanyWeekRead,
} from '../outreachCompanyService';
import { buildCompanyPackSection, companyTermsInQuestion, withCompanyQuestion, withCompanySection } from '../askOutreachPack';
import { outreachSummaryHandler } from '../askIntentService';
import { runAssistant } from '../assistantService';
import { outreachPackFromRows } from '../../../shared/outreachPackJob';
import { UserRole, type User } from '../../types/entities';
import type { AskFactPack, OutreachPackSection } from '../../types/askTypes';
import type { MetricFilters } from '../../types/metrics';
import type { OutreachWindow } from '../../types/outreach';
import type { SourcingActivityRow } from '../juiceboxIntegrationService';

const NOW = new Date('2026-09-30T15:00:00Z');
const AT = '2026-09-30T13:00:00Z';
const row = (o: Partial<CompanyOutreachRow>): CompanyOutreachRow => ({
  week_start: '2026-09-21', company: 'Soylent', recruiter_key: 'jb-ana', recruiter_email: 'ana@example.test', recruiter_name: 'Ana', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, question: 0, not_interested: 0, meetings_booked: 0, no_reply: 0, still_running: 0, bounced: 0, cancelled: 0,
  synced_at: AT, ...o,
});
const read = (...weeks: string[]): CompanyWeekRead[] => weeks.map(week_start => ({ week_start, synced_at: AT, truncated: false }));
const user = (o: Partial<User>): User => ({ user_id: 'u', name: 'Someone', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null, ...o } as User);
const users = [user({ user_id: 'rec-ana', name: 'Ana', email: 'ana@example.test' }), user({ user_id: 'rec-bo', name: 'Bo', email: 'bo@example.test' })];
const window: OutreachWindow = { kind: 'range', dateRange: { startDate: new Date(2026, 8, 7), endDate: new Date(2026, 8, 27, 23, 59) } };

const rows = [
  row({ company: 'Soylent', contacted: 60, replied: 12, interested: 3, not_interested: 6, question: 2, no_reply: 40, still_running: 8 }),
  row({ company: 'Soylent Systems', contacted: 1, no_reply: 1 }),
  row({ company: 'Hooli', contacted: 5, recruiter_key: 'jb-bo', recruiter_email: 'bo@example.test', recruiter_name: 'Bo', still_running: 5 }),
  row({ company: 'Apple', contacted: 30, replied: 3, interested: 1, no_reply: 27 }),
  row({ company: '', contacted: 4, no_reply: 4 }),
  row({ week_start: '2026-09-14', company: 'Soylent', contacted: 10, no_reply: 10 }),
  // A week the company pass has not read: never counted.
  row({ week_start: '2026-09-07', company: 'Soylent', contacted: 999 }),
];
const build = (o: { filters?: MetricFilters | null; weeks?: CompanyWeekRead[] } = {}) =>
  buildCompanyOutreach({ rows, weeks: o.weeks ?? read('2026-09-14', '2026-09-21'), window, filters: o.filters ?? null, users, now: NOW });

describe('outreach by company', () => {
  it('counts only the weeks read, keeps unknown weeks apart, and ranks companies by people put into outreach', () => {
    const s = build();
    expect(s.readWeeks).toEqual(['2026-09-14', '2026-09-21']);
    expect(s.notReadWeeks).toEqual(['2026-09-07']);
    expect(s.total?.contacted).toBe(110);
    expect(s.companies.map(c => [c.label, c.counts.contacted])).toEqual([['Soylent', 70], ['Apple', 30], ['Hooli', 5], [NO_PROFILE_LABEL, 4], ['Soylent Systems', 1]]);
    expect(formatShare(s.companies[0].share)).toBe('64%');
    expect(build({ weeks: [] }).total).toBeNull();
  });

  it('follows the master Recruiters filter by email, as outreach does', () => {
    const s = build({ filters: { recruiterIds: ['rec-bo'] } as unknown as MetricFilters });
    expect(s.companies.map(c => c.label)).toEqual(['Hooli']);
    expect(s.total?.contacted).toBe(5);
    expect(s.narrowedBy).toContain('Recruiters');
  });

  it('a search adds up every name containing a term, any case, and says which terms matched nothing', () => {
    expect(companySearchTerms('Soylent or Hooli, , blue origin')).toEqual(['soylent', 'hooli', 'blue origin']);
    const found = searchCompanies(build(), companySearchTerms('soylent, HOOLI, blue origin'));
    expect(found.companies.map(c => c.label)).toEqual(['Soylent', 'Hooli', 'Soylent Systems']);
    expect(found.counts.contacted).toBe(76);
    expect(formatShare(found.share)).toBe('69%');
    expect(found.unmatched).toEqual(['blue origin']);
    expect(formatShare(0.0004)).toBe('<0.1%');
    expect(formatShare(0.094)).toBe('9.4%');
  });
});

describe('Ask: the pack and a question that names companies', () => {
  const base = { meta: { filter_context: {} }, outreach: { available: true, status: 'ok', status_note: null, filter_note: null, coverage: { note: null }, window: { first_week: '2026-09-14', last_week: '2026-09-21' } } } as unknown as AskFactPack;

  it('carries the top companies, and the full list only beside the pack for the question', () => {
    const pack = withCompanySection(base, build());
    const section = pack.outreach!.by_company!;
    expect(section.available).toBe(true);
    expect(section.top[0]).toMatchObject({ company: 'Soylent', contacted: 70, share_pct: 63.6 });
    expect(section.asked).toBeNull();
    // Past the top ten, a company is only beside the pack, never in it.
    const many = [...rows, ...Array.from({ length: 12 }, (_, i) => row({ company: `Big Co ${i}`, contacted: 20 + i }))];
    const crowded = withCompanySection(base, buildCompanyOutreach({ rows: many, weeks: read('2026-09-14', '2026-09-21'), window, filters: null, users, now: NOW }));
    expect(crowded.outreach!.by_company!.top).toHaveLength(10);
    expect(JSON.stringify(crowded)).not.toContain('Soylent Systems');
    expect(withCompanyQuestion(crowded, 'outreach to soylent systems?').outreach!.by_company!.asked!.names_added).toEqual(['Soylent Systems']);
  });

  it('finds companies the question names as whole words, never everyday words or short names', () => {
    const s = build();
    expect(companyTermsInQuestion('what percentage of all reach outs went to soylent or hooli employees?', s)).toEqual(['soylent', 'hooli']);
    expect(companyTermsInQuestion('how did soylents do', s)).toEqual([]);
    const withShort = { ...s, companies: [...s.companies, { company: 'Res', label: 'Res', counts: s.companies[0].counts, share: null }, { company: 'People', label: 'People', counts: s.companies[0].counts, share: null }] };
    expect(companyTermsInQuestion('how many people at res did we reach', withShort)).toEqual([]);
  });

  it('a question naming companies gets their numbers added up, Soylent Systems with Soylent, and the answer cites them', () => {
    const question = 'how many reachouts targeted people working at soylent or hooli?';
    const pack = withCompanyQuestion(withCompanySection(base, build()), question);
    const asked = pack.outreach!.by_company!.asked!;
    expect(asked.names_added).toEqual(['Soylent', 'Hooli', 'Soylent Systems']);
    expect(asked.combined).toMatchObject({ contacted: 76, share_pct: 69.1, replied_so_far: 12, not_interested_so_far: 6, still_in_sequences: 13 });
    const answer = outreachSummaryHandler.handler(pack, question);
    expect(answer.answer_markdown).toContain('**76** put into outreach');
    expect(answer.answer_markdown).toContain('Soylent, Hooli, Soylent Systems');
    expect(answer.citations.map(c => c.key_path)).toContain('outreach.by_company.asked.combined.share_pct');
    expect(answer.citations.find(c => c.key_path === 'outreach.by_company.asked.combined.share_pct')?.value).toBe(69.1);
    // A question naming no company leaves the pack as it was.
    const plain = withCompanySection(base, build());
    expect(withCompanyQuestion(plain, 'how is outreach doing?')).toBe(plain);
  });
});

describe('the connector, from stored rows', () => {
  const weekly = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
    week_start: '2026-09-21', recruiter_key: 'jb-ana', recruiter_email: 'ana@example.test', recruiter_name: 'Ana', enrolled_by: 'recruiter',
    contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
    searches: 0, profiles_viewed: 0, exported: 0, synced_at: AT, ...o,
  });
  const anonMaps = { recruiters: new Map([['rec-ana', 'Recruiter 1'], ['rec-bo', 'Recruiter 2']]), hms: new Map(), reqs: new Map() } as never;
  const filters = { dateRange: window.kind === 'range' ? window.dateRange : undefined } as unknown as MetricFilters;

  it('builds the outreach section with companies, adding up the companies asked for', () => {
    const section: OutreachPackSection = outreachPackFromRows({
      weeklyRows: [weekly({ contacted: 100 }), weekly({ week_start: '2026-09-14', contacted: 10 })],
      weeks: [{ week_start: '2026-09-14', synced_at: AT, truncated: false }, { week_start: '2026-09-21', synced_at: AT, truncated: false }],
      companyRows: rows, companyWeeks: read('2026-09-14', '2026-09-21'),
      users, anonMaps, filters, companies: ['Hooli'], now: NOW,
    });
    expect(section.available).toBe(true);
    expect(section.by_company?.asked?.combined.contacted).toBe(5);
    expect(section.by_company?.asked?.names_added).toEqual(['Hooli']);
  });

  it('with no week read, says outreach is not available rather than 0', () => {
    const section = outreachPackFromRows({ weeklyRows: [], weeks: [], companyRows: [], companyWeeks: [], users, anonMaps, filters, now: NOW });
    expect(section.available).toBe(false);
    expect(section.by_company).toBeUndefined();
  });
});

describe('the pack section on its own', () => {
  it('is unavailable, not zero, before any week of the range is read', () => {
    const section = buildCompanyPackSection(build({ weeks: [] }));
    expect(section.available).toBe(false);
    expect(section.unavailable_reason).toMatch(/unknown, not zero/);
  });
});

describe('Ask PlatoVue end to end, with AI off', () => {
  it('a question naming companies comes back with their numbers cited, through the assistant itself', async () => {
    const base = {
      meta: { filter_context: {}, capability_flags: {} },
      outreach: { available: true, status: 'ok', status_note: null, filter_note: null, coverage: { note: null }, window: { first_week: '2026-09-14', last_week: '2026-09-21' } },
    } as unknown as AskFactPack;
    const pack = withCompanySection(base, build());
    const answer = await runAssistant({ mode: 'question', lane: 'quick', question: 'What share of our reach outs went to Soylent or Hooli?', scope: { kind: 'workspace', pack }, history: [], aiConfig: null } as never);
    const text = JSON.stringify(answer.blocks);
    expect(text).toContain('76');
    expect(text).toContain('Soylent Systems');
    expect(JSON.stringify(answer)).toContain('outreach.by_company.asked.combined');
  });
});
