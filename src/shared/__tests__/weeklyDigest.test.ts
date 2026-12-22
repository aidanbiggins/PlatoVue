/**
 * @jest-environment <rootDir>/src/testing/losAngelesNodeEnvironment.js
 *
 * The Monday email's content per member (item 3, slices 3 and 6), on a
 * hand-counted organization (weeklyDigestFixture: its header has the counts),
 * plus the example company (Tallowbrook) for the PII gate and timing.
 *
 * The fixture organization keeps Los Angeles dates, and the file runs with
 * the process clock there (Jest copies process.env per file, so the
 * digest's own withTimezone cannot move it here). The switch between an
 * organization on Los Angeles dates and one on UTC dates is proved on the
 * server bundle in plain Node (scripts/test-assistant-bundle.js).
 */
import { buildDemoRows, DEMO_SEED } from '../../components/landing/demo/demoDataset';
import { EVAL_AS_OF, evalRawRows, evalStoredConfig } from '../../productivity-dashboard/evals/askEval/fixture';
import type { ActionItem, ActionStatus } from '../../productivity-dashboard/types/actionTypes';
import type { MemberAccess } from '../../productivity-dashboard/services/memberAccessRules';
import { actionQueueFromRows } from '../actionQueueFromRows';
import { withTimezone } from '../calendarDays';
import { prepareOrgRows } from '../prepareOrgRows';
import {
  checkWeeklyDigestForPII,
  digestActions,
  digestWeekStart,
  streakLine,
  streakWeeks,
  carryStreak,
  weekCleared,
  weeklyDigestFor,
  type PriorDigest,
  type WeeklyDigestContent,
} from '../weeklyDigest';
import { DIGEST_AS_OF, DIGEST_TZ, digestFixture, OTHER_HM, PLANTED_NAMES, REC_A } from './weeklyDigestFixture';

// The forecasting worker needs import.meta, which Jest cannot load; the example data's import chain reaches it, nothing here runs it.
jest.mock('../../productivity-dashboard/workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null, resetForecastingWorker: () => undefined }));

const BASE = 'https://app.example.test';
const OPTIONS = { baseUrl: BASE };
const OWNER = { user_id: 'member-owner', email: 'owner@example.test' };
const LEADER = { user_id: 'member-leader', email: 'leader@example.test' };
const WK = '2026-12-14';
const link = (path: string, wk = WK) => `${BASE}${path}?src=weekly_email&wk=${wk}`;
const access = (over: Partial<MemberAccess>): MemberAccess => ({ pages: null, lockedFilters: null, hideOfferPay: false, ...over });
/** Every grantable page this file reads, minus the ones named. */
const pagesWithout = (...closed: string[]) => ['group:command-center', 'tab:open-req-status', 'diagnose:offers', 'diagnose:overview'].filter(p => !closed.includes(p));

const rows = digestFixture();
const queue = withTimezone(DIGEST_TZ, () => actionQueueFromRows(rows, DIGEST_AS_OF));
const idOn = (reqId: string) => queue.find(a => a.req_id === reqId)!.action_id;
const reqsOf = (content: WeeklyDigestContent) => content.actions?.items.map(a => a.req_number);

describe('the fixture', () => {
  it('has the queue its header counts: five reviews for the owner, one for the other manager', () => {
    expect(queue.map(a => [a.req_id, a.priority, a.due_in_days])).toEqual([
      ['req-1', 'P0', -7], ['req-6', 'P0', -6], ['req-2', 'P0', -5], ['req-3', 'P1', -3], ['req-4', 'P1', -2], ['req-5', 'P1', -1],
    ]);
  });
});

describe('weeklyDigestFor: the owner (full access, matched by email)', () => {
  const digest = weeklyDigestFor(OWNER, rows, null, {}, [], DIGEST_AS_OF, OPTIONS);

  it('reports on last Monday-to-Sunday week in the organization timezone', () => {
    expect(digest.week_start).toBe(WK);
    expect(digest.content.week).toEqual({ start: WK, end: '2026-12-20', label: 'Dec 14 – Dec 20' });
    expect(digest.content.timezone).toBe(DIGEST_TZ);
  });

  it('takes the three what-changed lines word for word, each naming its page and linking to it', () => {
    expect(digest.content.what_changed.map(({ chart: _chart, ...line }) => line)).toEqual([
      { key: 'hires', page: 'Command Center', text: '1 hire last week, 1 more than the week before.', href: link('/command-center') },
      { key: 'offers', page: 'Offers', text: 'Offers out: 1 live now, level with the 26-week high of 1.', href: link('/diagnose/offers') },
      // HM screens entered Dec 15, 16 and 17 (6, 5 and 4 days before); Dec 11-13 fall in the week before.
      { key: 'activity', page: 'Overview', text: 'Last week: recruiter screens 0 entered, held not recorded; HM screens 3 entered, held not recorded; onsites 0 entered, held not recorded; 0 applications received.', href: link('/diagnose/overview') },
    ]);
  });

  it('carries the numbers each chart draws: eight weeks of hires, offers against their high, held interviews', () => {
    const [hires, offers, activity] = digest.content.what_changed;
    expect(hires.key === 'hires' && hires.chart.weeks.map(w => w.hires)).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(hires.key === 'hires' && hires.chart.weeks.map(w => w.label).slice(-2)).toEqual(['Dec 7', 'Dec 14']);
    expect(offers.key === 'offers' && offers.chart).toEqual({ live: 1, high: 1, weeks: 26 });
    // No interview is on record: unknown in both weeks, never 0.
    expect(activity.key === 'activity' && activity.chart).toEqual({
      stages: ['Recruiter screens', 'HM screens', 'Onsites'].map(name => ({ name, last: null, prior: null })),
      applied: { last: 0, prior: 0 },
    });
  });

  it('counts their own roles, and says the wider count beside them', () => {
    // They manage req-1 to req-5, all moving; the two stuck roles are the other manager's.
    expect(digest.content.roles).toEqual({
      basis: 'owned', count: 0, open: 5, items: [], more_href: link('/open-req-status'), everyone: { count: 2, open: 8 },
    });
  });

  it('lists the roles that need attention among theirs, with their finding, a role-page link and a filtered list', () => {
    // The other manager: req-6 to req-8, two of them stuck.
    const other = weeklyDigestFor({ user_id: 'member-other', email: 'florian@example.test' }, rows, null, {}, [], DIGEST_AS_OF, OPTIONS);
    expect(other.content.roles).toEqual({
      basis: 'owned',
      count: 2,
      open: 3,
      more_href: `${BASE}/open-req-status?hms=${OTHER_HM}&src=weekly_email&wk=${WK}`,
      everyone: { count: 2, open: 8 },
      items: [
        { req_number: 'JR-107', req_title: 'Engineering Role 7', signal: 'No recorded stage movement', wait: null, idle_days: 21, href: link('/open-req-status/req-7') },
        { req_number: null, req_title: 'Sales Role 8', signal: 'No recorded stage movement', wait: null, idle_days: 21, href: link('/open-req-status/req-8') },
      ],
    });
    // No ATS person has this email: every role they can see, and it says so.
    const leader = weeklyDigestFor(LEADER, rows, null, {}, [], DIGEST_AS_OF, OPTIONS).content.roles;
    expect(leader).toMatchObject({ basis: 'scope', count: 2, open: 8, more_href: link('/open-req-status'), everyone: null });
  });

  it('lists a role once, its first action, and counts the others on it', () => {
    const filters = { dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) }, useWeighted: false, normalizeByLoad: false };
    const [first, ...rest] = queue;
    const twins = [first, { ...first, action_id: 'twin-1' }, { ...first, action_id: 'twin-2' }, ...rest];
    const picked = digestActions(twins, rows.requisitions, filters, new Set(), { 'twin-2': 'DONE' });
    expect(picked.actions.map(a => a.req_id)).toEqual(['req-1', 'req-6', 'req-2']);
    expect([...picked.more]).toEqual([[first.action_id, 1]]);
  });

  it('sends their top 3 of 5 actions by priority then due date, with req, reason and one link', () => {
    expect(digest.content.actions?.basis).toBe('owned');
    expect(digest.content.actions?.items).toEqual([
      // The req title named the person backfilled: redacted.
      { title: 'Resume review needed', req_number: 'JR-101', req_title: 'Staff Engineer (Backfill)', reason: '10d waiting, 7d overdue', more: 0, href: link('/open-req-status/req-1') },
      { title: 'Resume review needed', req_number: 'JR-102', req_title: 'Engineering Role 2', reason: '8d waiting, 5d overdue', more: 0, href: link('/open-req-status/req-2') },
      { title: 'Resume review needed', req_number: 'JR-103', req_title: 'Engineering Role 3', reason: '6d waiting, 3d overdue', more: 0, href: link('/open-req-status/req-3') },
    ]);
    expect(digest.sent_action_ids).toEqual([idOn('req-1'), idOn('req-2'), idOn('req-3')]);
  });

  it('names the workspace on every link when given, so a member of two lands in this one', () => {
    const named = weeklyDigestFor(OWNER, rows, null, {}, [], DIGEST_AS_OF, { ...OPTIONS, workspace: 'org-example' });
    const hrefs = [
      ...named.content.what_changed.map(l => l.href),
      ...(named.content.roles?.items ?? []).map(r => r.href),
      ...(named.content.actions?.items ?? []).map(a => a.href),
    ];
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      const url = new URL(href);
      expect(url.searchParams.get('workspace')).toBe('org-example');
      expect(url.searchParams.get('src')).toBe('weekly_email');
      expect(url.searchParams.get('wk')).toBe(WK);
    }
    expect(named.violations).toEqual([]);
  });

  it('leaves out what they marked done or dismissed', () => {
    const states: Record<string, ActionStatus> = { [idOn('req-1')]: 'DONE', [idOn('req-2')]: 'DISMISSED', [idOn('req-3')]: 'OPEN' };
    const next = weeklyDigestFor(OWNER, rows, null, states, [], DIGEST_AS_OF, OPTIONS);
    // req-5 has no number of its own.
    expect(reqsOf(next.content)).toEqual(['JR-103', 'JR-104', null]);
  });

  it('carries no candidate id, candidate name or person in a title, and passes the gate', () => {
    expect(digest.violations).toEqual([]);
    const json = JSON.stringify(digest);
    for (const name of [...PLANTED_NAMES, 'Quentin', 'Marlowe']) expect(json).not.toContain(name);
    expect(json).not.toMatch(/c-1\d\d|9000\d/);
    expect(checkWeeklyDigestForPII(digest.content, rows, PLANTED_NAMES)).toEqual([]);
  });
});

describe('weeklyDigestFor: access', () => {
  it('a locked recruiter sees only their reqs: lines, roles and actions', () => {
    const lock = access({ lockedFilters: { recruiterIds: [REC_A] } });
    // No ATS person has this email: the top of their scope (req-1 to req-3).
    const digest = weeklyDigestFor(LEADER, rows, lock, {}, [], DIGEST_AS_OF, OPTIONS);
    expect(digest.content.what_changed.map(l => l.text)).toEqual([
      expect.stringMatching(/^0 hires last week/),
      expect.stringMatching(/^Offers out: 0 live now/),
      // Only req-3's entry (Dec 15) is theirs and last week's.
      'Last week: recruiter screens 0 entered, held not recorded; HM screens 1 entered, held not recorded; onsites 0 entered, held not recorded; 0 applications received.',
    ]);
    expect(digest.content.roles?.items.map(r => r.req_number)).toEqual(['JR-107']);
    expect(digest.content.roles?.count).toBe(1);
    expect(digest.content.actions?.basis).toBe('scope');
    expect(reqsOf(digest.content)).toEqual(['JR-101', 'JR-102', 'JR-103']);
  });

  it('a matched member who owns no action gets an empty list, never a colleague’s', () => {
    const recruiter = { user_id: 'member-rae', email: 'rae@example.test' };
    const digest = weeklyDigestFor(recruiter, rows, access({ lockedFilters: { recruiterIds: [REC_A] } }), {}, [], DIGEST_AS_OF, OPTIONS);
    expect(digest.content.actions).toEqual({ basis: 'owned', items: [] });
    expect(digest.sent_action_ids).toEqual([]);
  });

  it('Command Center closed: no actions section, no hires line, nothing sent', () => {
    const digest = weeklyDigestFor(OWNER, rows, access({ pages: pagesWithout('group:command-center') }), {}, [], DIGEST_AS_OF, OPTIONS);
    expect(digest.content.actions).toBeNull();
    expect(digest.content.what_changed.map(l => l.key)).toEqual(['offers', 'activity']);
    expect(digest.sent_action_ids).toEqual([]);
    expect(digest.content.streak.line).toBeNull();
  });

  it('Offers closed: no offers line', () => {
    const digest = weeklyDigestFor(OWNER, rows, access({ pages: pagesWithout('diagnose:offers') }), {}, [], DIGEST_AS_OF, OPTIONS);
    expect(digest.content.what_changed.map(l => l.key)).toEqual(['hires', 'activity']);
    expect(digest.content.actions?.items).toHaveLength(3);
  });

  it('Open Req Status closed: no roles section, and action links go to Command Center', () => {
    const digest = weeklyDigestFor(OWNER, rows, access({ pages: pagesWithout('tab:open-req-status') }), {}, [], DIGEST_AS_OF, OPTIONS);
    expect(digest.content.roles).toBeNull();
    expect(digest.content.actions?.items.map(a => a.href)).toEqual([link('/command-center'), link('/command-center'), link('/command-center')]);
  });

  it('a leader with no ATS match gets the top 3 of the whole queue', () => {
    const digest = weeklyDigestFor(LEADER, rows, null, {}, [], DIGEST_AS_OF, OPTIONS);
    expect(digest.content.actions?.basis).toBe('scope');
    expect(reqsOf(digest.content)).toEqual(['JR-101', 'JR-106', 'JR-102']);
  });

  it('a team lock with no org chart narrows to the leader’s own reqs, never wider', () => {
    const lock = access({ lockedFilters: { hiringManagerIds: [OTHER_HM], hiringManagerScope: ['team'] } });
    const digest = weeklyDigestFor(LEADER, rows, lock, {}, [], DIGEST_AS_OF, OPTIONS);
    expect(reqsOf(digest.content)).toEqual(['JR-106']);
    expect(digest.content.roles?.items.map(r => r.req_number)).toEqual(['JR-107', null]);
  });

  it('a source lock is applied to the rows, as at the app’s data boundary', () => {
    const digest = weeklyDigestFor(LEADER, rows, access({ lockedFilters: { sources: ['Agency'] } }), {}, [], DIGEST_AS_OF, OPTIONS);
    expect(digest.content.what_changed[0].text).toMatch(/^0 hires last week/);
    expect(digest.content.actions?.items).toEqual([]);
  });
});

describe('the week, on the organization’s calendar days', () => {
  // Sunday Dec 20, 23:30 in Los Angeles is Monday 07:30 UTC.
  const sundayNight = new Date('2026-12-21T07:30:00Z');

  it('this file runs on Los Angeles dates (the bundle test proves the switch between timezones)', () => {
    expect(withTimezone(DIGEST_TZ, () => sundayNight.getDate())).toBe(20);
  });

  it('at Sun 23:30 in Los Angeles the last complete week is still the one before', () => {
    const digest = weeklyDigestFor(OWNER, rows, null, {}, [], sundayNight, OPTIONS);
    expect(digest.week_start).toBe('2026-12-07');
    expect(digest.content.week).toEqual({ start: '2026-12-07', end: '2026-12-13', label: 'Dec 7 – Dec 13' });
    expect(digest.content.actions?.items[0].href).toBe(link('/open-req-status/req-1', '2026-12-07'));
    expect(digestWeekStart(sundayNight, DIGEST_TZ)).toBe('2026-12-07');
  });

  it('an hour later, Monday 00:30 in Los Angeles, the week closed', () => {
    const digest = weeklyDigestFor(OWNER, rows, null, {}, [], new Date('2026-12-21T08:30:00Z'), OPTIONS);
    expect(digest.week_start).toBe(WK);
    expect(digest.content.actions?.items[0].href).toBe(link('/open-req-status/req-1'));
  });
});

describe('streak (slice 6)', () => {
  const action = (id: string, type: ActionItem['action_type'] = 'REVIEW_DUE'): ActionItem => ({ ...queue[0], action_id: id, action_type: type });
  const prior = (weekStart: string, sent: string[], weeks: number, status = 'sent'): PriorDigest => ({ week_start: weekStart, status, sent_action_ids: sent, content: { streak: { weeks } } });
  const THIS = '2026-12-14';
  const LAST = '2026-12-07';

  it('all cleared: an action left the queue, another was marked done', () => {
    const now = [action('a2'), action('a3')];
    expect(weekCleared(['a1', 'a2'], now, { a2: 'DONE' })).toBe(true);
    expect(streakWeeks(THIS, [prior(LAST, ['a1', 'a2'], 3)], now, { a2: 'DONE' })).toBe(4);
  });

  it('one still open breaks it', () => {
    expect(streakWeeks(THIS, [prior(LAST, ['a1', 'a2'], 3)], [action('a2')], {})).toBe(0);
  });

  it('all marked done, though still in the queue', () => {
    const states: Record<string, ActionStatus> = { a1: 'DONE', a2: 'DONE' };
    expect(streakWeeks(THIS, [prior(LAST, ['a1', 'a2'], 1)], [action('a1'), action('a2')], states)).toBe(2);
  });

  it('dismissed is not done', () => {
    expect(streakWeeks(THIS, [prior(LAST, ['a1'], 1)], [action('a1')], { a1: 'DISMISSED' })).toBe(0);
  });

  it('a pace action whose waiting set changed is still open (base key plus stage)', () => {
    const sent = 'action_p1:SCREEN:hash1';
    expect(streakWeeks(THIS, [prior(LAST, [sent], 2)], [action('action_p1:SCREEN:hash2', 'PACE_BEHIND')], {})).toBe(0);
    // The same req at another step is another action.
    expect(streakWeeks(THIS, [prior(LAST, [sent], 2)], [action('action_p1:ONSITE:hash2', 'PACE_BEHIND')], {})).toBe(3);
    // The one sent marked done counts, and so does every current one on that step.
    expect(streakWeeks(THIS, [prior(LAST, [sent], 2)], [action('action_p1:SCREEN:hash2', 'PACE_BEHIND')], { [sent]: 'DONE' })).toBe(3);
    expect(streakWeeks(THIS, [prior(LAST, [sent], 2)], [action('action_p1:SCREEN:hash2', 'PACE_BEHIND')], { 'action_p1:SCREEN:hash2': 'DONE' })).toBe(3);
  });

  it('an empty week holds; a missing prior week resets', () => {
    expect(streakWeeks(THIS, [prior(LAST, [], 3)], [], {})).toBe(3);
    expect(streakWeeks(THIS, [prior('2026-11-30', ['a1'], 3)], [], {})).toBe(0);
    expect(streakWeeks(THIS, [], [], {})).toBe(0);
  });

  it('a skipped week (no email) neither grows nor breaks the streak', () => {
    // Sent Dec 7 with a1 (streak 3); Dec 14 skipped carries both; Dec 21 checks a1.
    const carried = carryStreak(prior(LAST, ['a1'], 3));
    expect(carried).toEqual({ content: { streak: { weeks: 3, line: null } }, sent_action_ids: ['a1'] });
    const skipped: PriorDigest = { week_start: THIS, status: 'skipped', ...carried };
    expect(streakWeeks('2026-12-21', [skipped], [], {})).toBe(4);
    expect(streakWeeks('2026-12-21', [skipped], [action('a1')], {})).toBe(0);
    // Two skipped weeks in a row still hold.
    const again: PriorDigest = { week_start: '2026-12-21', status: 'skipped', ...carryStreak(skipped) };
    expect(streakWeeks('2026-12-28', [again], [action('a2')], {})).toBe(4);
    // A skipped row with nothing carried (older rows, or no usable week before) starts at 0.
    expect(streakWeeks('2026-12-21', [{ week_start: THIS, status: 'skipped', sent_action_ids: [], content: {} }], [], {})).toBe(0);
    expect(carryStreak(undefined)).toEqual({ content: { streak: { weeks: 0, line: null } }, sent_action_ids: [] });
    // An unsent draft carries nothing on the schedule, but does on a dry-run backfill.
    expect(carryStreak(prior(LAST, ['a1'], 3, 'draft')).content.streak.weeks).toBe(0);
    expect(carryStreak(prior(LAST, ['a1'], 3, 'draft'), ['sent', 'draft']).content.streak.weeks).toBe(3);
  });

  it('counts sent emails only, unless a dry run asks for drafts', () => {
    expect(streakWeeks(THIS, [prior(LAST, ['a1'], 1, 'draft')], [], {})).toBe(0);
    expect(streakWeeks(THIS, [prior(LAST, ['a1'], 1, 'draft')], [], {}, ['sent', 'draft'])).toBe(2);
    expect(streakWeeks(THIS, [prior(LAST, ['a1'], 1, 'failed')], [], {}, ['sent', 'draft'])).toBe(0);
  });

  it('shows only at 2 weeks or more', () => {
    expect(streakLine(0)).toBeNull();
    expect(streakLine(1)).toBeNull();
    expect(streakLine(2)).toBe('2 weeks in a row you cleared your actions');
  });

  it('chains through the ledger, week by week', () => {
    const week1 = weeklyDigestFor(OWNER, rows, null, {}, [], DIGEST_AS_OF, OPTIONS);
    expect(week1.content.streak).toEqual({ weeks: 0, line: null });
    const ledger: PriorDigest[] = [{ week_start: week1.week_start, status: 'sent', sent_action_ids: week1.sent_action_ids, content: week1.content }];
    // The three sent are marked done by the next Monday (the same people still wait).
    const done: Record<string, ActionStatus> = Object.fromEntries(week1.sent_action_ids.map(id => [id, 'DONE' as const]));
    const week2 = weeklyDigestFor(OWNER, rows, null, done, ledger, new Date('2026-12-28T15:00:00Z'), OPTIONS);
    expect(week2.week_start).toBe('2026-12-21');
    expect(week2.content.streak).toEqual({ weeks: 1, line: null });
    expect(reqsOf(week2.content)).toEqual(['JR-104', null]);
    ledger.push({ week_start: week2.week_start, status: 'sent', sent_action_ids: week2.sent_action_ids, content: week2.content });
    const allDone = { ...done, ...Object.fromEntries(week2.sent_action_ids.map(id => [id, 'DONE' as const])) };
    const week3 = weeklyDigestFor(OWNER, rows, null, allDone, ledger, new Date('2027-01-04T15:00:00Z'), OPTIONS);
    expect(week3.content.streak).toEqual({ weeks: 2, line: '2 weeks in a row you cleared your actions' });
    // Nothing left to send: an empty week, which holds the count next Monday.
    expect(week3.sent_action_ids).toEqual([]);
    ledger.push({ week_start: week3.week_start, status: 'sent', sent_action_ids: [], content: week3.content });
    const week4 = weeklyDigestFor(OWNER, rows, null, allDone, ledger, new Date('2027-01-11T15:00:00Z'), OPTIONS);
    expect(week4.content.streak.weeks).toBe(2);
    // A Monday with no email before it starts again.
    const week6 = weeklyDigestFor(OWNER, rows, null, allDone, ledger, new Date('2027-01-25T15:00:00Z'), OPTIONS);
    expect(week6.content.streak.weeks).toBe(0);
  });
});

describe('the PII gate', () => {
  const clean = weeklyDigestFor(LEADER, rows, null, {}, [], DIGEST_AS_OF, OPTIONS).content;
  const plant = (mutate: (c: WeeklyDigestContent) => void) => {
    const copy = JSON.parse(JSON.stringify(clean)) as WeeklyDigestContent;
    mutate(copy);
    return copy;
  };

  it('refuses a planted candidate name', () => {
    const named = plant(c => { c.actions!.items[0].reason = 'Odessa Brightwater has waited 10 days'; });
    expect(checkWeeklyDigestForPII(named, rows, PLANTED_NAMES)).toEqual(['listed name (1)']);
    // A person named after a backfill marker is caught without a list.
    const titled = plant(c => { c.roles!.items[0].req_title = 'Engineer (Backfill - Jane Doe)'; });
    expect(checkWeeklyDigestForPII(titled, rows)).toEqual(['person name in a title or line (1)']);
  });

  it('refuses a candidate, application or ATS person id as a whole token, never a part of one', () => {
    expect(checkWeeklyDigestForPII(plant(c => { c.actions!.items[0].reason = 'see c-101.'; }), rows)).toEqual(['candidate or application id (1)']);
    expect(checkWeeklyDigestForPII(plant(c => { c.actions!.items[0].href += '&p=9000101'; }), rows)).toEqual(['candidate or application id (1)']);
    expect(checkWeeklyDigestForPII(plant(c => { c.actions!.items[0].reason = 'see c-10'; }), rows)).toEqual([]);
  });

  it('says what kind it caught and how many, never the value (the builder logs and stores these)', () => {
    const planted = plant(c => {
      c.actions!.items[0].reason = 'Odessa Brightwater, c-101, odessa@example.test, 415-555-0100';
      c.roles!.items[0].req_title = 'Engineer (Backfill - Jane Doe)';
    });
    const violations = checkWeeklyDigestForPII(planted, rows, PLANTED_NAMES);
    expect(violations).toEqual(['email address (1)', 'phone number (1)', 'candidate or application id (1)', 'person name in a title or line (1)', 'listed name (1)']);
    const said = JSON.stringify(violations);
    for (const value of ['Odessa', 'Brightwater', 'c-101', 'odessa@', '415-555', 'Jane', 'Doe']) expect(said).not.toContain(value);
  });

  it('refuses candidate fields, emails and phone numbers', () => {
    const fields = plant(c => { (c.actions!.items[0] as unknown as Record<string, unknown>).application_id = 'x'; });
    expect(checkWeeklyDigestForPII(fields, rows)).toEqual(['candidate field (1)']);
    expect(checkWeeklyDigestForPII(plant(c => { c.what_changed[0].text = 'mail a@b.test or 415-555-0100'; }), rows)).toEqual(['email address (1)', 'phone number (1)']);
  });
});

describe('the example company (Tallowbrook)', () => {
  const demo = buildDemoRows(EVAL_AS_OF, DEMO_SEED);
  // The example people have no email; give each one, so members match them as ATS people.
  const withEmails = () => {
    const raw = evalRawRows(demo);
    return { ...raw, users: raw.users.map(u => ({ ...u, email: `${u.user_id}@example.test` })) };
  };
  const prepared = prepareOrgRows(withEmails(), evalStoredConfig(demo));
  const names = Array.from(new Set(demo.names.values()));
  const members = [...prepared.users.map(u => ({ user_id: `m-${u.user_id}`, email: u.email })), LEADER];

  it('every member’s digest, full or locked, passes the gate with every candidate name listed', () => {
    let actions = 0;
    for (const member of members) {
      const digest = weeklyDigestFor(member, prepared, null, {}, [], EVAL_AS_OF, { ...OPTIONS, names });
      expect(digest.violations).toEqual([]);
      expect(digest.content.what_changed).toHaveLength(3);
      actions += digest.sent_action_ids.length;
    }
    // Some members own actions in the example company, and the leader gets the top of the queue.
    expect(actions).toBeGreaterThan(3);
    const recruiter = prepared.users.find(u => u.role === 'Recruiter')!;
    const locked = weeklyDigestFor(members[0], prepared, access({ lockedFilters: { recruiterIds: [recruiter.user_id] } }), {}, [], EVAL_AS_OF, { ...OPTIONS, names });
    expect(locked.violations).toEqual([]);
  });

  // Timing, on demand: DIGEST_PERF=1 (and DIGEST_PERF_FIXTURE=<large-fixture.json> for the perf fixture).
  (process.env.DIGEST_PERF ? it : it.skip)('times weeklyDigestFor per member', () => {
    const time = (label: string, org: typeof prepared, asOf: Date, people: typeof members) => {
      const ms: number[] = [];
      for (const member of people) {
        const started = performance.now();
        weeklyDigestFor(member, org, null, {}, [], asOf, OPTIONS);
        ms.push(performance.now() - started);
      }
      const warm = ms.slice(1);
      // A member with a lock of their own builds their own hiring update.
      const lockedMs: number[] = [];
      for (const recruiter of org.users.filter(u => u.role === 'Recruiter').slice(0, 5)) {
        const started = performance.now();
        weeklyDigestFor(people[0], org, access({ lockedFilters: { recruiterIds: [recruiter.user_id] } }), {}, [], asOf, OPTIONS);
        lockedMs.push(performance.now() - started);
      }
      const mean = (xs: number[]) => (xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length)).toFixed(1);
      // eslint-disable-next-line no-console
      console.log(`${label}: first member ${ms[0].toFixed(0)} ms (org builds), then ${mean(warm)} ms per member over ${warm.length}; ${mean(lockedMs)} ms per recruiter-locked member over ${lockedMs.length}`);
    };
    time('Tallowbrook', prepareOrgRows(withEmails(), evalStoredConfig(demo)), EVAL_AS_OF, members);
    const path = process.env.DIGEST_PERF_FIXTURE;
    if (path) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const large = prepareOrgRows(require(path), null);
      const latest = new Date(large.events.reduce((max, e) => Math.max(max, e.event_at?.getTime() ?? 0), 0));
      const people = large.users.slice(0, 20).map(u => ({ user_id: `m-${u.user_id}`, email: u.email }));
      time(`Large fixture (${large.requisitions.length} reqs, ${large.candidates.length} applications, ${large.events.length} events)`, large, latest, people);
    }
  });
});
