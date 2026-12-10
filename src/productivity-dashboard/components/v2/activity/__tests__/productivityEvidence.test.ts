/**
 * productivityEvidence — a drawer's rows are the cell's own ids, one row per
 * visit or application, so the row count equals the number on screen.
 */

import {
  cellEvidence,
  formatWeight,
  itemsEvidence,
  noteRefsEvidence,
  openReqsEvidence,
  outreachRowsEvidence,
  passThroughEvidence,
  personEvidence,
  rangeLabel,
  toEvidenceRefs,
  unscoredRolesEvidence,
  visitsEvidence,
  weightReason,
  workByReq,
} from '../productivityEvidence';
import { buildOutreachFacts } from '../productivityRows';
import { USERS, makeCtx, makeReport, makeSnapshot, makeSummary } from '../__fixtures__/productivityFixture';

const ctx = makeCtx();
const report = ctx.report;

describe('cellEvidence', () => {
  it('opens one interview row per held visit the cell counted', () => {
    const request = cellEvidence(ctx, { measure: 'screens', cell: report.team.screens, mode: 'raw', title: 'Screens', subject: 'the team', spanLabel: 'Sep 1 – Sep 30, 2026' });
    const section = request.sections[0];
    expect(section.shape).toBe('interview');
    expect(section.rows).toHaveLength(report.team.screens.count);
    expect(section.rows.map(r => r.candidateId)).toEqual(['c1', 'c2']);
    expect(section.rows[1].interview?.interviewers).toEqual(['Ana Recruiter', 'Ben Recruiter']);
    // The credit rule rides on the row.
    expect(section.rows[0].reason).toBe('Recorded interviewer');
    expect(request.description).toContain('2 held recruiter screens credited to the team');
  });

  it('says one item in the singular ("1 held recruiter screen")', () => {
    const one = { ...report.team.screens, count: 1, ids: report.team.screens.ids.slice(0, 1) };
    expect(cellEvidence(ctx, { measure: 'screens', cell: one, mode: 'raw', title: 'Screens', subject: 'the team', spanLabel: 'September' }).description)
      .toBe('1 held recruiter screen credited to the team, September.');
    const oneOffer = { ...report.team.offers, count: 1, ids: report.team.offers.ids.slice(0, 1) };
    expect(cellEvidence(ctx, { measure: 'offers', cell: oneOffer, mode: 'raw', title: 'Offers', subject: 'the team', spanLabel: 'September' }).description)
      .toBe('1 offer extended credited to the team, September.');
    const oneLoop = { ...report.team.full_loops, count: 1 };
    expect(cellEvidence(ctx, { measure: 'full_loops', cell: oneLoop, mode: 'raw', title: 'Full loops', subject: 'the team', spanLabel: 'September' }).description)
      .toContain('1 held full loop (an onsite or final) credited');
  });

  it('says what each row weighs, and why, in Weighted mode', () => {
    const request = cellEvidence(ctx, { measure: 'screens', cell: report.team.screens, mode: 'weighted', title: 'Screens', subject: 'the team', spanLabel: 'September' });
    const section = request.sections[0];
    expect(section.shape).toBe('reason');
    expect(section.rows[0].reason).toBe('weight 1.2 = level 1.2 × market 1.0 × niche 1.0 × HM 1.0');
    expect(request.description).toContain('weighted 2.4');
    expect(request.note).toMatch(/complexity score/);
  });

  it('opens offers with their outcome and hires in the hire shape', () => {
    const offers = cellEvidence(ctx, { measure: 'offers', cell: report.team.offers, mode: 'raw', title: 'Offers', subject: 'the team', spanLabel: 'September' }).sections[0];
    expect(offers.shape).toBe('offer');
    expect(offers.rows[0].offerOutcome).toBe('pending');
    expect(offers.rows[0].at).toEqual(new Date(report.items.offers[0].at!));
    const hires = cellEvidence(ctx, { measure: 'hires', cell: report.team.hires, mode: 'raw', title: 'Hires', subject: 'the team', spanLabel: 'September' }).sections[0];
    expect(hires.shape).toBe('hire');
    expect(hires.rows.map(r => r.candidateId)).toEqual(['c6']);
  });
});

describe('weights', () => {
  it('falls back to the bare weight when the breakdown does not produce it', () => {
    expect(weightReason(ctx, 'r1', 2)).toBe('weight 2.0');
    expect(weightReason(ctx, 'r1', 1)).toBe('weight 1.0 (role not scored)');
    expect(weightReason(ctx, 'missing', 1.3)).toBe('weight 1.3');
    expect(formatWeight(1.25)).toBe('1.25');
    expect(formatWeight(1)).toBe('1.0');
  });
});

describe('lines and quality', () => {
  it('opens booked visits for a tile line', () => {
    const request = visitsEvidence(ctx, { ids: report.cadence!.thisWeek.bookedAhead.screens.ids, mode: 'raw', title: 'Screens booked this week', description: 'Booked.' });
    expect(request.sections[0].rows).toHaveLength(1);
    expect(request.sections[0].rows[0].interview?.status).toBe('Booked');
  });

  it('opens the offers waiting on the candidate', () => {
    const request = itemsEvidence(ctx, { list: 'waiting', ids: report.offersNow.waiting.ids, mode: 'raw', title: 'Waiting', description: 'Waiting.', dateHeader: 'Extended on' });
    expect(request.sections[0].rows.map(r => r.candidateId)).toEqual(['c5']);
  });

  it('splits pass-through into advanced, not advanced and pending', () => {
    const pt = report.rows[0].screenPassThrough;
    const request = passThroughEvidence(ctx, pt, { title: 'Pass-through', subject: 'Ana', spanLabel: 'September' });
    expect(request.sections.map(s => [s.key, s.rows.length])).toEqual([['advanced', 1], ['missed', 0], ['pending', 1]]);
    expect(request.description).toContain('7 days after the screen');
  });
});

describe('outreach and people', () => {
  const snapshot = makeSnapshot();
  const summary = makeSummary(snapshot);
  const facts = buildOutreachFacts(summary, snapshot, USERS);

  it('lists the Juicebox rows that add up to the number', () => {
    const request = outreachRowsEvidence(summary, { rowIds: facts.team!.rowIds, measure: 'contacted', title: 'Outreach', weeks: facts.countedWeeks });
    expect(request.sections[0].outreach?.total).toBe(170);
    expect(request.description).toContain('Only complete, synced weeks');
  });

  it('narrows to one person', () => {
    const key = facts.personOfUser.get('src-1')!;
    const request = outreachRowsEvidence(summary, { rowIds: facts.byPerson.get(key)!.rowIds, measure: 'interested', title: 'Positive replies', weeks: facts.countedWeeks, personKey: key });
    expect(request.sections[0].outreach?.total).toBe(8);
  });

  it('opens one section per measure on a row click', () => {
    const request = personEvidence(ctx, {
      mode: 'raw', subject: 'Sam Sourcer', spanLabel: 'September', cells: report.rows[2].cells,
      measures: ['sourced', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires'],
      outreach: { summary, rowIds: facts.byPerson.get('person:sam@co.test')!.rowIds, weeks: facts.countedWeeks, personKey: 'person:sam@co.test' },
    });
    expect(request.sections.map(s => s.key)).toEqual(['outreach', 'sourced', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires']);
    expect(request.sections.find(s => s.key === 'hires')?.rows).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('turns follow-up refs into dated evidence refs', () => {
    expect(toEvidenceRefs([{ candidateId: 'c1', at: 0, reason: 'x' }, { candidateId: 'c2', at: null }])).toEqual([
      { candidateId: 'c1', at: new Date(0), reason: 'x' },
      { candidateId: 'c2', at: null },
    ]);
  });

  it('labels a range', () => {
    const r = makeReport();
    expect(rangeLabel(r.range.start, r.range.end)).toBe('Sep 1 – Sep 30, 2026');
    expect(rangeLabel(new Date(2025, 11, 29).getTime(), new Date(2026, 0, 4).getTime())).toBe('Dec 29, 2025 – Jan 4, 2026');
  });
});

describe('footnote evidence', () => {
  it('opens a footnote\'s applications from its refs', () => {
    const request = noteRefsEvidence(ctx, { refs: [{ candidateId: 'c5', at: new Date(2026, 8, 25).getTime() }, { candidateId: 'missing', at: null }], title: 'Offers with no extended date', description: 'd', dateHeader: 'Decided on' });
    expect(request.sections[0].rows.map(r => r.candidateId)).toEqual(['c5']);
    expect(request.sections[0].rows[0].at).toEqual(new Date(2026, 8, 25));
  });

  it('lists the unscored roles with the rows counted on them', () => {
    const request = unscoredRolesEvidence(ctx, ['r2'], 'raw');
    const section = request.sections[0];
    expect(section.shape).toBe('reqSummary');
    expect(section.requisitions?.map(r => r.reqId)).toEqual(['r2']);
    // On r2: the HM screen and onsite (c3), the sourced add (c3) and the hire (c6).
    expect(section.rows.map(r => r.candidateId).sort()).toEqual(['c3', 'c3', 'c3', 'c6']);
  });
});

describe('openReqsEvidence: the work beside each open req', () => {
  const work = (ids: number[], measure: 'screens' | 'offers' | 'hm_screens' = 'screens') => ({ measure, ids, windowLabel: 'in the last 8 weeks', windowShort: 'last 8 wks' });

  it('splits the row\'s counted ids between the reqs given and the rest, which add up to the row', () => {
    // Ana's screens v0 and v1 are on r1; Ben's v1 is on r1, which Ana owns, not him.
    expect(workByReq(report, 'screens', [0, 1], ['r1'])).toEqual({ byReq: new Map([['r1', { count: 2, last: report.visits[1].startedAt }]]), onIds: [0, 1], offIds: [] });
    const ben = workByReq(report, 'screens', [1], ['r2']);
    expect(ben.byReq.get('r2')).toEqual({ count: 0, last: null });
    expect(ben.offIds).toEqual([1]);
  });

  it('sets the owner\'s count, the latest one and the days open beside each req, the least worked (then longest open) first', () => {
    const request = openReqsEvidence(ctx, { reqIds: ['r1'], title: 'Open reqs · Ana Recruiter', owner: 'Ana Recruiter', work: work([0, 1]), by: 'by owner' });
    const [reqs, on] = request.sections;
    expect(reqs.measureHeader).toBe('Screens by owner, last 8 wks');
    expect(reqs.extraMeasures).toEqual([{ key: 'last', header: 'Latest by owner, last 8 wks' }, { key: 'open', header: 'Days open' }]);
    expect(reqs.initialSort).toEqual({ column: 'measure', direction: 'asc' });
    expect(reqs.tieBreak).toEqual({ column: 'open', direction: 'desc' });
    expect(reqs.requisitions?.[0].measure).toEqual({ value: 2, text: '2' });
    // The year is always printed: a range can cross one.
    expect(reqs.requisitions?.[0].extra?.last.text).toBe('Sep 23, 2026');
    expect(reqs.requisitions?.[0].extra?.open.text).toMatch(/days$/);
    // The rows behind the count follow it; with none elsewhere there is no "other reqs" section.
    expect(request.sections).toHaveLength(2);
    expect(on.label).toBe('Screens on these reqs');
    expect(on.rows).toHaveLength(2);
    expect(request.description).toBe('The 1 requisition open today owned by Ana Recruiter, in your filters. Of the 2 held recruiter screens credited to Ana Recruiter in the last 8 weeks, 2 were on these reqs.');
    expect(request.sectionsNote).toBe('Open reqs counts requisitions. The screens on these reqs and on other reqs add up to the 2 counted on the row.');
  });

  it('lists the work done on other reqs, so the drawer adds up to the row', () => {
    const request = openReqsEvidence(ctx, { reqIds: ['r2'], title: 'Open reqs · Ben Recruiter', owner: 'Ben Recruiter', work: work([1]), by: 'by owner' });
    const [reqs, on, off] = request.sections;
    expect(reqs.requisitions?.[0].measure?.value).toBe(0);
    expect(reqs.requisitions?.[0].extra?.last).toEqual({ value: null, text: 'None' });
    expect(on.rows).toHaveLength(0);
    expect(off.label).toBe('Screens on other reqs');
    expect(off.rows.map(r => r.candidateId)).toEqual(['c2']);
    expect(request.description).toContain('Of the 1 held recruiter screen credited to Ben Recruiter in the last 8 weeks, 0 were on these reqs and 1 on other reqs (closed, or owned by someone else).');
  });

  it('names no owner in the columns when the counts are everyone\'s (the team\'s total)', () => {
    const request = openReqsEvidence(ctx, { reqIds: ['r1', 'r2'], title: 'Open reqs · Team total', owner: 'the team', work: work([0, 1]), by: null });
    expect(request.sections[0].measureHeader).toBe('Screens, last 8 wks');
    expect(request.sections[0].extraMeasures?.[0].header).toBe('Latest, last 8 wks');
  });

  it('says plainly when the row owns no open reqs, and keeps its work on other reqs', () => {
    const request = openReqsEvidence(ctx, { reqIds: [], title: 'Open reqs · Sam Sourcer', owner: 'Sam Sourcer', work: work([0, 1]), by: 'by owner' });
    expect(request.description).toBe('Sam Sourcer owns no open reqs in your filters. All 2 held recruiter screens credited to Sam Sourcer in the last 8 weeks were on other reqs (closed, or owned by someone else).');
    expect(request.sections.map(s => s.label)).toEqual(['Open reqs', 'Screens on other reqs']);
    expect(request.sectionsNote).toBeUndefined();
  });

  it('places offers by their req, and says when nothing was credited', () => {
    const offers = openReqsEvidence(ctx, { reqIds: ['r1'], title: 'Open reqs · Ana Recruiter', owner: 'Ana Recruiter', work: work([0], 'offers'), by: 'by owner' });
    expect(offers.sections[0].measureHeader).toBe('Offers by owner, last 8 wks');
    expect(offers.sections[0].requisitions?.[0].measure?.value).toBe(1);
    expect(offers.sections[1].shape).toBe('offer');
    const none = openReqsEvidence(ctx, { reqIds: ['r2'], title: 'Open reqs · Ben Recruiter', owner: 'Ben Recruiter', work: work([]), by: 'by owner' });
    expect(none.description).toContain('No held recruiter screens are credited to Ben Recruiter in the last 8 weeks.');
  });

  it('keeps the days open alone when there is no work to set beside them', () => {
    const request = openReqsEvidence(ctx, { reqIds: ['r1', 'r2'], title: 'Open reqs · people without a row here', owner: 'people without a row here' });
    expect(request.sections).toHaveLength(1);
    expect(request.sections[0].measureHeader).toBe('Days open');
    expect(request.sections[0].extraMeasures).toBeUndefined();
    expect(request.description).toBe('The 2 requisitions open today owned by people without a row here, in your filters, with the days each has been open and the candidates still in play on it.');
  });

  it('carries the weights in Weighted mode, so the parts add up to the row\'s weighted figure', () => {
    const request = openReqsEvidence(ctx, { reqIds: ['r2'], title: 'Open reqs · Ben Recruiter', owner: 'Ben Recruiter', work: work([1, 2], 'hm_screens'), by: 'by owner', mode: 'weighted' });
    // v2 (weight 1.5) is on r2; v1 (weight 1.2) is on r1.
    expect(request.description).toContain('1 (weighted 1.5) was on these reqs and 1 (weighted 1.2) on other reqs');
    // The acronym keeps its capitals inside a sentence.
    expect(request.note).toContain('The HM screens beside each req are counts');
    expect(request.sections[1].rows[0].reason).toMatch(/^weight /);
  });
});
