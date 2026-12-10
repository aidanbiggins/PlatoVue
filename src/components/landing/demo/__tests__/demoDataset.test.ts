/**
 * The landing's example data has to hold together the way real data does:
 * nothing happens after "now" except booked interviews, an interview
 * earlier today has been held, scorecards follow their interviews and come
 * before the decision, start dates follow accepted offers, terminal dates
 * sit only on terminal outcomes, no interviewer is in two places at once,
 * and every number the page invites a click on opens a handful of rows.
 * Pinned to the visitor's clock on several days: a Thursday afternoon (the
 * day this was written), a Monday and a Tuesday morning (the board shows last
 * week), a Wednesday, a Friday evening and a Sunday.
 */
import { createDemoModel, demoNow } from '../demoModel';
import { DEMO_COMPANY, FEATURED_CANDIDATES, FIRST_NAMES, HIRING_MANAGERS, INTERVIEWERS, RECRUITERS, STAFF_NAMES, SURNAMES } from '../demoNames';
import { CALENDAR_STAGES, visitFlags } from '../../../../productivity-dashboard/services/interviewCalendarService';
import { type ReqPipelineEvidence } from '../../../../productivity-dashboard/services/openReqPipelineEvidence';
import deny from '../../__tests__/fixtures/denyNames.json';

type Row = Record<string, unknown>;
const t = (value: unknown) => (typeof value === 'string' ? new Date(value).getTime() : NaN);
const meta = (event: Row) => (event.metadata ?? {}) as Record<string, unknown>;

const DAYS: Array<[string, Date]> = [
  ['Thursday 2026-10-08 4:40 pm', new Date(2026, 9, 8, 16, 40)],
  ['Monday 2026-10-12 9:10 am', new Date(2026, 9, 12, 9, 10)],
  ['Tuesday 2026-10-13 2:00 pm', new Date(2026, 9, 13, 14, 0)],
  ['Wednesday 2026-10-14 11:00 am', new Date(2026, 9, 14, 11, 0)],
  ['Friday 2026-10-09 6:15 pm', new Date(2026, 9, 9, 18, 15)],
  ['Sunday 2026-10-11 noon', new Date(2026, 9, 11, 12, 0)],
];

describe.each(DAYS)('the example data on %s', (_label, at) => {
  const model = createDemoModel(demoNow(at));
  const { rows } = model;
  const now = model.now.getTime();
  const events = rows.events as Row[];
  const candidates = rows.candidates as Row[];

  it('is Tallowbrook, the one company the page may name', () => {
    expect(DEMO_COMPANY).toBe('Tallowbrook');
    expect(rows.company).toBe(DEMO_COMPANY);
  });

  it('runs on the visitor\'s clock, to the half hour', () => {
    expect(now).toBe(demoNow(at).getTime());
    expect(now).toBeLessThanOrEqual(at.getTime());
    expect(at.getTime() - now).toBeLessThan(30 * 60000);
  });

  it('has six open roles, opened three weeks to about four months ago, one of them the old one', () => {
    const open = (rows.requisitions as Row[]).filter(req => req.status === 'Open');
    expect(open.map(req => req.req_title).sort()).toEqual(['Account Executive', 'Customer Success Manager', 'Data Analyst', 'Engineering Manager', 'Product Designer', 'Senior Backend Engineer']);
    const ages = open.map(req => Math.round((now - t(req.opened_at)) / 86400000));
    for (const days of ages) expect(days >= 20 && days <= 130).toBe(true);
    expect(ages.filter(days => days > 90)).toHaveLength(1);
    // Every application on an open role came in after the role opened.
    for (const req of open) {
      for (const c of candidates.filter(item => item.req_id === req.req_id)) expect([c.candidate_id, t(c.applied_at) >= t(req.opened_at)]).toEqual([c.candidate_id, true]);
    }
    // The leader tile and the time to fill tell one story: roles open about as long as a fill takes.
    const { daysOpenMedian, timeToFillMedian } = model.leader().summary;
    expect(daysOpenMedian).not.toBeNull();
    expect(daysOpenMedian!).toBeLessThanOrEqual(timeToFillMedian ?? 0);
  });

  it('has nothing after now except interviews already booked, and nothing booked before now', () => {
    const late = events.filter(event => t(event.event_at) > now && event.event_type !== 'INTERVIEW_SCHEDULED');
    expect(late.map(event => `${event.event_type} ${event.event_at}`)).toEqual([]);
    // A booking still standing is ahead or under way: one that ended earlier today has been held.
    const stale = events.filter(event => event.event_type === 'INTERVIEW_SCHEDULED' && !meta(event).cancelled_at && t(meta(event).ended_at) <= now);
    expect(stale.map(event => `${event.event_id} ${meta(event).started_at}`)).toEqual([]);
    for (const event of events) {
      const m = meta(event);
      if (event.event_type === 'INTERVIEW_COMPLETED' || event.event_type === 'SCREEN_COMPLETED') expect(t(m.ended_at)).toBeLessThanOrEqual(now);
      if (m.cancelled_at) expect(t(m.cancelled_at)).toBeLessThanOrEqual(now);
    }
    for (const c of candidates) {
      for (const key of ['applied_at', 'current_stage_entered_at', 'hired_at', 'rejected_at', 'withdrawn_at', 'offer_extended_at', 'offer_accepted_at', 'offer_rejected_at']) {
        if (c[key]) expect([c.candidate_id, key, t(c[key]) <= now]).toEqual([c.candidate_id, key, true]);
      }
    }
  });

  it('files every scorecard after its interview ended, and before now', () => {
    const feedback = events.filter(event => event.event_type === 'FEEDBACK_SUBMITTED');
    expect(feedback.length).toBeGreaterThan(50);
    const interviews = events.filter(event => event.event_type === 'INTERVIEW_COMPLETED' || event.event_type === 'SCREEN_COMPLETED');
    for (const card of feedback) {
      const by = meta(card).interviewer_id;
      const sat = interviews.filter(iv => iv.candidate_id === card.candidate_id && iv.to_stage === card.to_stage && (meta(iv).interviewer_ids as string[]).includes(by as string));
      expect([card.event_id, sat.length > 0]).toEqual([card.event_id, true]);
      expect([card.event_id, sat.some(iv => t(meta(iv).ended_at) <= t(card.event_at))]).toEqual([card.event_id, true]);
      expect(t(card.event_at)).toBeLessThan(now);
    }
  });

  it('dates every rejection, withdrawal and declined offer after the scorecards before it', () => {
    const exits = new Map(events.filter(event => ['REJECTION_SENT', 'CANDIDATE_WITHDREW', 'OFFER_DECLINED'].includes(String(event.event_type))).map(event => [event.candidate_id, t(event.event_at)]));
    for (const card of events.filter(event => event.event_type === 'FEEDBACK_SUBMITTED')) {
      const exit = exits.get(card.candidate_id);
      if (exit !== undefined) expect([card.event_id, t(card.event_at) < exit]).toEqual([card.event_id, true]);
    }
  });

  it('never books an interviewer twice at once near the board', () => {
    const from = model.calendar().weekStart.getTime() - 7 * 86400000;
    const to = from + 21 * 86400000;
    const booked = events.filter(event => /INTERVIEW_|SCREEN_COMPLETED/.test(String(event.event_type)) && !meta(event).cancelled_at && t(meta(event).started_at) >= from && t(meta(event).started_at) < to);
    const byPerson = new Map<string, Array<[number, number, unknown]>>();
    for (const event of booked) {
      for (const person of meta(event).interviewer_ids as string[]) {
        const list = byPerson.get(person) ?? [];
        list.push([t(meta(event).started_at), t(meta(event).ended_at), `${event.event_id} ${event.candidate_id} ${event.to_stage} ${meta(event).started_at}-${meta(event).ended_at} ${event.event_type}`]);
        byPerson.set(person, list);
      }
    }
    const clashes: string[] = [];
    for (const [person, list] of byPerson) {
      list.sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < list.length; i++) if (list[i][0] < list[i - 1][1]) clashes.push(`${person} ${list[i - 1][2]} ${list[i][2]}`);
    }
    expect(clashes).toEqual([]);
  });

  it('fills the board: interviews held, scorecards owed, one cancelled, and every stage booked next week', () => {
    const cal = model.calendar();
    const flags = cal.visits.map(visit => visitFlags(visit, model.now, cal.data.config));
    expect(cal.visits.filter(visit => visit.first.startedAt.getTime() < now).length).toBeGreaterThanOrEqual(8);
    expect(flags.filter(f => f.overdueScorecards > 0).length).toBeGreaterThanOrEqual(3);
    expect(flags.filter(f => f.inexperienced > 0).length).toBeGreaterThanOrEqual(1);
    const cancelled = events.filter(event => meta(event).cancelled_at && t(meta(event).started_at) >= cal.weekStart.getTime() && t(meta(event).started_at) < cal.weekStart.getTime() + 7 * 86400000);
    expect(cancelled.length).toBeGreaterThanOrEqual(1);
    for (const stage of CALENDAR_STAGES) expect([stage, cal.next![stage].length > 0]).toEqual([stage, true]);
  });

  it('spreads the board\'s week: no weekday holds more than twice the usual day', () => {
    // People in play wait in working days, so a weekend never piles the week onto one day.
    const cal = model.calendar();
    const perDay = [0, 1, 2, 3, 4].map(offset => {
      const day = new Date(cal.weekStart);
      day.setDate(day.getDate() + offset);
      return new Set(cal.visits.filter(visit => visit.day.toDateString() === day.toDateString()).map(visit => visit.first.candidateId)).size;
    });
    const median = [...perDay].sort((a, b) => a - b)[2];
    expect([perDay, Math.max(...perDay) <= 2 * median]).toEqual([perDay, true]);
    expect([perDay, Math.min(...perDay) >= 3]).toEqual([perDay, true]);
  });

  it('gives interviews everything the calendar reads', () => {
    for (const event of events.filter(e => /INTERVIEW_|SCREEN_COMPLETED/.test(String(e.event_type)))) {
      const m = meta(event);
      for (const key of ['started_at', 'ended_at', 'duration_min', 'interview_name', 'interviewer_ids', 'responses']) expect([event.event_id, key, m[key] != null]).toEqual([event.event_id, key, true]);
      expect(t(m.ended_at)).toBeGreaterThan(t(m.started_at));
    }
  });

  it('sets a start date only on an offer, after it: accepted, or still out with the start it proposes', () => {
    for (const c of candidates) {
      if (!c.planned_start_at) continue;
      if (c.disposition === 'Active') {
        // An offer still out: Greenhouse's offer carries a proposed start and an expiry.
        expect(c.current_stage).toBe('Offer');
        expect(t(c.planned_start_at)).toBeGreaterThan(now);
        expect(c.offer_expires_at).toBeTruthy();
        expect(t(c.offer_expires_at)).toBeGreaterThan(t(c.offer_extended_at));
        continue;
      }
      expect(c.disposition).toBe('Hired');
      expect(t(c.offer_accepted_at)).toBeLessThanOrEqual(now);
      expect(t(c.planned_start_at)).toBeGreaterThan(t(c.offer_accepted_at));
    }
  });

  it('books every interview, cancelled ones too, after the move into its stage, and cancels before the slot', () => {
    const entered = new Map<string, number>();
    for (const event of events) {
      if (event.event_type === 'STAGE_CHANGE') entered.set(`${event.candidate_id}|${event.to_stage}`, t(event.event_at));
    }
    const RAW: Record<string, string> = { SCREEN: 'Recruiter screen', HM_SCREEN: 'HM screen', ONSITE: 'Onsite', FINAL: 'Final' };
    const wrong: string[] = [];
    for (const event of events.filter(e => /INTERVIEW_|SCREEN_COMPLETED/.test(String(e.event_type)))) {
      const m = meta(event);
      const entry = entered.get(`${event.candidate_id}|${RAW[String(event.to_stage)]}`);
      if (entry === undefined) continue;
      if (t(m.started_at) < entry) wrong.push(`slot before stage entry ${event.event_id}`);
      if (m.cancelled_at) {
        if (t(m.cancelled_at) >= t(m.started_at)) wrong.push(`cancelled at/after slot ${event.event_id}`);
        if (t(m.cancelled_at) < entry) wrong.push(`cancelled before stage entry ${event.event_id}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('files scorecards, rejections and withdrawals in working hours on working days', () => {
    const off = events.filter(event => ['FEEDBACK_SUBMITTED', 'REJECTION_SENT', 'CANDIDATE_WITHDREW', 'OFFER_DECLINED'].includes(String(event.event_type))).filter(event => {
      const d = new Date(String(event.event_at));
      return d.getDay() === 0 || d.getDay() === 6 || d.getHours() < 9 || d.getHours() >= 17;
    });
    expect(off.map(event => `${event.event_type} ${event.event_at}`)).toEqual([]);
  });

  it('keeps every panel but one seat accepting a booked interview', () => {
    const declinedAll = events.filter(event => event.event_type === 'INTERVIEW_SCHEDULED').filter(event => {
      const answers = Object.values((meta(event).responses ?? {}) as Record<string, string>);
      return answers.length > 1 && answers.every(answer => answer === 'declined');
    });
    expect(declinedAll).toEqual([]);
  });

  it('puts terminal dates only on terminal outcomes, in the right words', () => {
    for (const c of candidates) {
      const d = c.disposition;
      expect(['Active', 'Hired', 'Rejected', 'Withdrawn']).toContain(d);
      expect([c.candidate_id, !!c.hired_at]).toEqual([c.candidate_id, d === 'Hired']);
      expect([c.candidate_id, !!c.rejected_at]).toEqual([c.candidate_id, d === 'Rejected']);
      expect([c.candidate_id, !!c.withdrawn_at]).toEqual([c.candidate_id, d === 'Withdrawn']);
      // The company rejects; a candidate withdraws or declines an offer.
      if (d === 'Rejected') expect(String(c.rejection_reason)).not.toMatch(/declin|withdr/i);
      if (d === 'Withdrawn') expect(String(c.rejection_reason)).not.toMatch(/reject/i);
    }
    const disposition = new Map(candidates.map(c => [c.candidate_id, c.disposition]));
    for (const event of events) {
      if (event.event_type === 'REJECTION_SENT') expect(disposition.get(event.candidate_id)).toBe('Rejected');
      if (event.event_type === 'CANDIDATE_WITHDREW' || event.event_type === 'OFFER_DECLINED') expect(disposition.get(event.candidate_id)).toBe('Withdrawn');
    }
  });

  it('opens a handful of rows behind each number the page points at', () => {
    const build = model.openReqs();
    expect(build.heroRows).toHaveLength(3);
    // The amber, stale stage on the hero holds 8 to 12 waiting.
    const waiting = build.heroRows.flatMap(row => build.pipelineEvidence(row).stages.filter(stage => stage.stale.length > 0).map(stage => stage.current.length));
    expect(waiting.some(n => n >= 8 && n <= 12)).toBe(true);

    const cal = model.calendar();
    const owed = cal.visits.filter(visit => visitFlags(visit, model.now, cal.data.config).overdueScorecards > 0);
    expect(owed.length).toBeGreaterThanOrEqual(3);
    expect(owed.length).toBeLessThanOrEqual(10);
    const week = cal.visits.length;
    expect(week).toBeGreaterThanOrEqual(20);
    expect(week).toBeLessThanOrEqual(50);

    const { outcomes, starts } = model.hires();
    expect(outcomes.total).toBe(outcomes.hiredIds.length);
    expect(outcomes.total).toBeGreaterThanOrEqual(5);
    expect(outcomes.total).toBeLessThanOrEqual(15);
    expect(starts.pending.count).toBeGreaterThanOrEqual(4);
    expect(starts.pending.count).toBeLessThanOrEqual(9);
  });

  it('narrows every funnel it shows the way a real one does, on the hero and the role page', () => {
    const build = model.openReqs();
    // Observed rates only: a stage no one has left yet shows no rate.
    const BANDS: Record<string, [number, number]> = {
      APPLIED: [0.2, 0.5], SCREEN: [0.35, 0.7], HM_SCREEN: [0.4, 0.8], ONSITE: [0.4, 0.8], FINAL: [0.5, 0.9],
    };
    const outOfBand = (title: string, evidence: ReqPipelineEvidence) => evidence.stages
      .filter(stage => !evidence.visibleStageKeys || evidence.visibleStageKeys.includes(stage.key))
      .flatMap(stage => {
        const t = stage.transition;
        const band = BANDS[stage.key];
        if (!t || !t.resolved || !band) return [];
        const rate = t.observed / t.resolved;
        return rate < band[0] || rate > band[1] ? [`${title} ${stage.label} ${t.observed}/${t.resolved}`] : [];
      });
    const misses = [
      ...build.heroRows.flatMap(row => outOfBand(row.req.req_title, build.pipelineEvidence(row))),
      ...outOfBand('role page', model.role().evidence),
    ];
    expect(misses).toEqual([]);
    // The role page's offer rate is not a lone 100% beside an offer still out.
    const offer = model.role().evidence.stages.find(stage => stage.key === 'OFFER');
    expect(offer?.transition && offer.transition.resolved > 1 && offer.transition.observed < offer.transition.resolved).toBe(true);
  });

  it('compares against cohorts of at least 12', () => {
    const { outcomes } = model.hires();
    expect(outcomes.comparison).not.toBeNull();
    expect(outcomes.comparison!.priorTotal).toBeGreaterThanOrEqual(12);
    expect(model.leader().summary.timeToFillSample).toBeGreaterThanOrEqual(12);
  });

  it('names people only from the example lists, each once', () => {
    const staff = (rows.users as Row[]).map(user => String(user.name));
    expect(staff.sort()).toEqual([...STAFF_NAMES].sort());
    const names = [...rows.names.values()];
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      const [a, ...b] = name.split(' ');
      expect([name, FIRST_NAMES.includes(a) && SURNAMES.includes(b.join(' '))]).toEqual([name, true]);
      expect(STAFF_NAMES).not.toContain(name);
    }
    expect(names.slice(0, FEATURED_CANDIDATES.length)).toEqual([...FEATURED_CANDIDATES]);
    // No surname piles up on the people past the pools' size.
    const bySurname = new Map<string, number>();
    for (const name of names) bySurname.set(name.split(' ').slice(1).join(' '), (bySurname.get(name.split(' ').slice(1).join(' ')) ?? 0) + 1);
    expect(Math.max(...bySurname.values())).toBeLessThanOrEqual(Math.ceil(names.length * 0.04));
    for (const id of rows.names.keys()) expect(candidates.some(c => c.candidate_id === id)).toBe(true);
  });

  it('never repeats a first name or a surname among the people a screen shows', () => {
    // Who the frames and their drawers can name: everyone in play on an open
    // role, everyone with an interview on the board's three weeks, the hires
    // in the Hires range and the starts ahead.
    const cal = model.calendar();
    const onBoard = new Set([...cal.week, ...Object.values(cal.prior ?? {}).flat().flatMap(v => v.interviews), ...Object.values(cal.next ?? {}).flat().flatMap(v => v.interviews)].map(iv => iv.candidateId));
    const { outcomes, starts } = model.hires();
    const shown = new Set<string>([
      ...candidates.filter(c => c.disposition === 'Active').map(c => String(c.candidate_id)),
      ...onBoard,
      ...outcomes.hiredIds,
      ...starts.pending.ids,
    ]);
    const visible = [...shown].map(id => rows.names.get(id)).filter((name): name is string => !!name);
    expect(visible.length).toBeGreaterThan(100);
    const firsts = visible.map(name => name.split(' ')[0]);
    const lasts = visible.map(name => name.split(' ').slice(1).join(' '));
    expect(firsts.filter((name, index) => firsts.indexOf(name) !== index)).toEqual([]);
    expect(lasts.filter((name, index) => lasts.indexOf(name) !== index)).toEqual([]);
  });

  it('never carries a customer name, a masked id or a placeholder name', () => {
    const text = JSON.stringify({ requisitions: rows.requisitions, candidates, users: rows.users, names: [...rows.names.values()], events: events.slice(0, 2000) }).toLowerCase();
    for (const word of deny.names as string[]) expect([word, text.includes(word.toLowerCase())]).toEqual([word, false]);
    expect(text).not.toMatch(/person_|candidate \d/);
  });
});

it('keeps the staff lists the spec names', () => {
  expect(RECRUITERS).toHaveLength(4);
  expect(HIRING_MANAGERS).toHaveLength(5);
  expect(INTERVIEWERS).toHaveLength(8);
  expect(FEATURED_CANDIDATES).toHaveLength(23);
});

it('keeps the past the same all day: hires, their dates, start dates and names', () => {
  const hires = (at: Date) => {
    const { rows } = createDemoModel(demoNow(at));
    return (rows.candidates as Row[]).filter(c => c.disposition === 'Hired').map(c => `${rows.names.get(String(c.candidate_id))} ${c.req_id} ${c.hired_at} ${c.planned_start_at}`).sort();
  };
  const morning = hires(new Date(2026, 9, 8, 3, 0));
  for (const at of [new Date(2026, 9, 8, 3, 30), new Date(2026, 9, 8, 9, 0), new Date(2026, 9, 8, 16, 30), new Date(2026, 9, 8, 23, 30)]) expect(hires(at)).toEqual(morning);
  const total = (at: Date) => createDemoModel(demoNow(at)).rows.candidates.length;
  expect(total(new Date(2026, 9, 8, 9, 0))).toBe(total(new Date(2026, 9, 8, 16, 30)));
  const tile = (at: Date) => createDemoModel(demoNow(at)).leader().summary.timeToFillMedian;
  expect(tile(new Date(2026, 9, 8, 3, 0))).toBe(tile(new Date(2026, 9, 8, 16, 30)));
});

it('takes the company\'s holidays off', () => {
  // Mon Jan 4 2027: last week holds New Year's Day.
  const { rows } = createDemoModel(new Date(2027, 0, 4, 10, 0));
  const onHoliday = (rows.events as Row[]).filter(event => /INTERVIEW_|SCREEN_COMPLETED|FEEDBACK/.test(String(event.event_type))).filter(event => {
    const d = new Date(String((meta(event).started_at as string | undefined) ?? event.event_at));
    return d.getMonth() === 0 && d.getDate() === 1 && d.getFullYear() === 2027;
  });
  expect(onHoliday).toEqual([]);
});

it('is the same company every time for the same moment', () => {
  const a = createDemoModel(new Date(2026, 9, 8, 16, 30));
  const b = createDemoModel(demoNow(new Date(2026, 9, 8, 16, 47)));
  expect(a.rows.events.length).toBe(b.rows.events.length);
  expect([...a.rows.names.values()]).toEqual([...b.rows.names.values()]);
});
