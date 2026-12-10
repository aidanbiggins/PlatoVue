import { FULL_ACCESS, applyFilterLock, effectiveAccess, canOpenPage, inviteAccess, inviteAccessColumns, resolveTeamLock, teamHiringManagerIds, isRestricted, lockFromFilters, lockedKeys, stripOfferPay, type MemberAccess } from '../memberAccessService';
import type { Candidate } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

jest.mock('../../../lib/supabase', () => ({ supabase: null }));

const base: MetricFilters = { dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 9, 1) }, useWeighted: false, normalizeByLoad: false };
const recruiterOnly: MemberAccess = { pages: ['diagnose:recruiter', 'tab:open-req-status'], lockedFilters: { recruiterIds: ['gh-recruiter-1', 'gh-hm-1'] }, hideOfferPay: true };

describe('pages', () => {
  it('opens every page with no restriction, and only the listed ones with one', () => {
    expect(canOpenPage(null, 'diagnose:offers')).toBe(true);
    expect(canOpenPage(FULL_ACCESS, 'diagnose:offers')).toBe(true);
    expect(canOpenPage(recruiterOnly, 'diagnose:recruiter')).toBe(true);
    expect(canOpenPage(recruiterOnly, 'diagnose:offers')).toBe(false);
    expect(canOpenPage(recruiterOnly, 'group:command-center')).toBe(false);
  });
  it('a page added after the list was written starts hidden', () => {
    expect(canOpenPage(recruiterOnly, 'diagnose:some-new-page')).toBe(false);
  });
  it('never closes Settings, Help or the Plan section row', () => {
    expect(canOpenPage(recruiterOnly, 'settings:data-masking')).toBe(true);
    expect(canOpenPage(recruiterOnly, 'help')).toBe(true);
    expect(canOpenPage(recruiterOnly, 'group:plan')).toBe(true);
  });
});

describe('filter lock', () => {
  it('sets the locked dimensions whatever was asked for, and leaves the rest', () => {
    const asked = { ...base, recruiterIds: ['someone-else'], functions: ['Engineering'] };
    expect(applyFilterLock(asked, recruiterOnly.lockedFilters)).toMatchObject({ recruiterIds: ['gh-recruiter-1', 'gh-hm-1'], functions: ['Engineering'], dateRange: base.dateRange });
    expect(applyFilterLock({ ...base, recruiterIds: [] }, recruiterOnly.lockedFilters).recruiterIds).toEqual(['gh-recruiter-1', 'gh-hm-1']);
    expect(applyFilterLock(asked, null)).toBe(asked);
  });
  it('saves only the lockable dimensions that are set', () => {
    expect(lockFromFilters({ ...base, recruiterIds: ['r1'], levels: [], functions: ['Ops'] })).toEqual({ recruiterIds: ['r1'], functions: ['Ops'] });
    expect(lockFromFilters(base)).toBeNull();
    expect(lockedKeys({ recruiterIds: ['r1'], levels: [] })).toEqual(['recruiterIds']);
  });
  it('counts a member as restricted only when something is set', () => {
    expect(isRestricted(FULL_ACCESS)).toBe(false);
    expect(isRestricted({ ...FULL_ACCESS, hideOfferPay: true })).toBe(true);
    expect(isRestricted({ ...FULL_ACCESS, lockedFilters: { levels: [] } })).toBe(false);
  });
});

describe('offer pay', () => {
  it('blanks pay and keeps the offer itself', () => {
    const offered = { candidate_id: 'c1', offer_extended_at: new Date(2026, 8, 1), offer_accepted_at: new Date(2026, 8, 5), offer_base_salary: 150000, offer_equity_amount: 20000, offer_sign_on_bonus_amount: 10000, offer_currency: 'USD' } as unknown as Candidate;
    const plain = { candidate_id: 'c2' } as unknown as Candidate;
    const [o, p] = stripOfferPay([offered, plain]);
    expect(o).toMatchObject({ offer_base_salary: null, offer_equity_amount: null, offer_sign_on_bonus_amount: null, offer_currency: 'USD' });
    expect(o.offer_extended_at).toEqual(offered.offer_extended_at);
    expect(o.offer_accepted_at).toEqual(offered.offer_accepted_at);
    expect(p).toBe(plain);
    const none = [plain];
    expect(stripOfferPay(none)).toBe(none);
  });
});

describe('access not read yet', () => {
  it('opens no page for a member until it is read, and every page for an admin', () => {
    expect(canOpenPage(effectiveAccess('pending', false), 'diagnose:recruiter')).toBe(false);
    expect(canOpenPage(effectiveAccess('pending', false), 'settings:data-masking')).toBe(true);
    expect(effectiveAccess('pending', true)).toBeNull();
    // Absent (a state without the field) reads as full access.
    expect(effectiveAccess(undefined, false)).toBeNull();
    expect(effectiveAccess(recruiterOnly, true)).toBeNull();
    expect(effectiveAccess(null, false)).toBeNull();
    expect(effectiveAccess(recruiterOnly, false)).toBe(recruiterOnly);
  });
});


describe('pages that show the whole team', () => {
  it('close to a member with fixed filters, even with every page on', () => {
    const locked = { pages: null, lockedFilters: { recruiterIds: ['r1'] }, hideOfferPay: false };
    expect(canOpenPage(locked, 'plan:capacity')).toBe(false);
    expect(canOpenPage(locked, 'tab:pipeline-review')).toBe(false);
    expect(canOpenPage(locked, 'tab:leader-view')).toBe(true);
    expect(canOpenPage({ ...locked, lockedFilters: { hiringManagerIds: ['h1'] } }, 'tab:leader-view')).toBe(false);
    expect(canOpenPage(locked, 'diagnose:recruiter')).toBe(true);
    // Without a lock they follow the page list.
    expect(canOpenPage({ pages: ['plan:capacity'], lockedFilters: null, hideOfferPay: false }, 'plan:capacity')).toBe(true);
  });
});

describe('access that could not be read', () => {
  it('fails closed: no page opens, and nothing reads as full access', () => {
    expect(canOpenPage(effectiveAccess('error', false), 'diagnose:recruiter')).toBe(false);
    expect(effectiveAccess('error', true)).toBeNull();
  });
});

describe('invite access (migration 129)', () => {
  it('writes a restriction onto invite columns, and full access as none', () => {
    expect(inviteAccessColumns(recruiterOnly)).toEqual({
      access_pages: recruiterOnly.pages, access_locked_filters: recruiterOnly.lockedFilters, access_hide_offer_pay: true,
    });
    expect(inviteAccessColumns(null)).toEqual({ access_pages: null, access_locked_filters: null, access_hide_offer_pay: false });
    expect(inviteAccessColumns(FULL_ACCESS)).toEqual({ access_pages: null, access_locked_filters: null, access_hide_offer_pay: false });
  });

  it('reads an invite back as the access it gives; an admin invite and an empty one give full access', () => {
    const row = { role: 'member', ...inviteAccessColumns(recruiterOnly) };
    expect(inviteAccess(row)).toEqual(recruiterOnly);
    expect(inviteAccess({ ...row, role: 'admin' })).toBeNull();
    expect(inviteAccess({ role: 'member', access_pages: null, access_locked_filters: { recruiterIds: [] }, access_hide_offer_pay: false })).toBeNull();
  });
});

describe('hiring manager team lock (2026-10-20)', () => {
  const node = (id: string, parentId: string | null) => ({ id, parentId, name: id, title: null, location: null, employeeId: null, email: null, kind: 'person' as const });
  const chart = {
    schemaVersion: 2 as const, asOf: '2026-10-01', sourceName: 'chart.csv',
    nodes: [node('ceo', null), node('odile', 'ceo'), node('bastian', 'odile'), node('desmond', 'bastian'), node('other', 'ceo')],
    matches: { odile: ['gh-hm-odile'], bastian: 'gh-hm-bastian', desmond: ['gh-hm-desmond', 'gh-rec-desmond'], other: ['gh-hm-other'] },
  };
  const team: MemberAccess = { pages: null, lockedFilters: { hiringManagerIds: ['gh-hm-odile'], hiringManagerScope: ['team'] }, hideOfferPay: false };

  it('covers the leader and every manager under them in the chart, nobody beside or above', () => {
    expect(teamHiringManagerIds(['gh-hm-odile'], chart)?.sort()).toEqual(['gh-hm-bastian', 'gh-hm-desmond', 'gh-hm-odile', 'gh-rec-desmond']);
    expect(teamHiringManagerIds(['gh-hm-bastian'], chart)?.sort()).toEqual(['gh-hm-bastian', 'gh-hm-desmond', 'gh-rec-desmond']);
  });

  it('resolves a team lock to today\'s managers, keeping the marker; a plain lock is untouched', () => {
    const resolved = resolveTeamLock(team, chart);
    expect(resolved.lockedFilters?.hiringManagerIds?.sort()).toEqual(['gh-hm-bastian', 'gh-hm-desmond', 'gh-hm-odile', 'gh-rec-desmond']);
    expect(resolved.lockedFilters?.hiringManagerScope).toEqual(['team']);
    expect(resolved.lockedFilters?.hiringManagerLeaderIds).toEqual(['gh-hm-odile']);
    const own: MemberAccess = { ...team, lockedFilters: { hiringManagerIds: ['gh-hm-odile'] } };
    expect(resolveTeamLock(own, chart)).toBe(own);
  });

  it('shows no reqs, never everyone, when there is no chart or the leader is not in it', () => {
    expect(resolveTeamLock(team, null).lockedFilters?.hiringManagerIds).toEqual(['__no_hiring_managers_selected__']);
    const stranger: MemberAccess = { ...team, lockedFilters: { hiringManagerIds: ['gh-hm-new'], hiringManagerScope: ['team'] } };
    expect(resolveTeamLock(stranger, chart).lockedFilters?.hiringManagerIds).toEqual(['__no_hiring_managers_selected__']);
  });

  it('stores the marker beside the leader\'s ids and reads it back', () => {
    const cols = inviteAccessColumns(team);
    expect(cols.access_locked_filters).toEqual({ hiringManagerIds: ['gh-hm-odile'], hiringManagerScope: ['team'] });
    expect(inviteAccess({ role: 'member', ...cols })).toEqual(team);
    // A marker with no leader is not a team lock (and not a restriction on its own).
    expect(inviteAccess({ role: 'member', access_pages: null, access_locked_filters: { hiringManagerScope: ['team'] }, access_hide_offer_pay: false })).toBeNull();
  });
});
