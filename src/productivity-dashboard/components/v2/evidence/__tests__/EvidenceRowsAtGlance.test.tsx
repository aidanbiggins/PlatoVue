// The picture above a drawer section's table: the section's own rows counted
// one way at a time. The groups always add up to the section's count (blank
// values are a group, never dropped), a group that does not split the rows is
// not offered, a bar narrows the table to its rows, names stay masked, and
// outreach sections and requisition lists of their own get no picture. A
// group carries the colour the app already fixes for it (a source, a
// canonical stage, an outcome); blanks are grey; people stay plain.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider, useDataMasking } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceRow, EvidenceSectionSpec } from '../../../../types/evidence';
import { GLANCE_MAX_GROUPS, MUTED_TONE, NOT_DATED, NOT_RECORDED, OTHER_KEY, glanceDimensions, glanceOf, inGlanceGroup, type GlanceRow } from '../evidenceGlance';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const glanceRow = (over: Partial<GlanceRow>): GlanceRow => ({
  stage: 'Screen', reason: '—', source: 'Referral', recruiter: 'A', hiringManager: 'H', reqLabel: 'Role', at: new Date(2026, 8, 1), ...over,
});

describe('glanceOf', () => {
  it('puts every row in one group, blanks included, so the groups add up to the count', () => {
    const rows = [glanceRow({ recruiter: 'A' }), glanceRow({ recruiter: 'A' }), glanceRow({ recruiter: 'B' }), glanceRow({ recruiter: '—' })];
    const g = glanceOf(rows, 'recruiter', 'people')!;
    expect(g.groups.map(x => [x.label, x.count])).toEqual([['A', 2], ['B', 1], [NOT_RECORDED, 1]]);
    expect(g.groups.reduce((s, x) => s + x.count, 0)).toBe(rows.length);
  });

  it('is not offered when every row falls in one group', () => {
    expect(glanceOf([glanceRow({}), glanceRow({})], 'recruiter', 'people')).toBeNull();
  });

  it('folds the smallest groups into one "others" bar that still filters to exactly its rows', () => {
    const rows = Array.from({ length: 12 }, (_, i) => glanceRow({ recruiter: `R${i}` })).concat(glanceRow({ recruiter: 'R0' }));
    const g = glanceOf(rows, 'recruiter', 'people')!;
    expect(g.groups).toHaveLength(GLANCE_MAX_GROUPS);
    const other = g.groups[g.groups.length - 1];
    expect(other.key).toBe(OTHER_KEY);
    expect(other.label).toBe('5 others');
    expect(g.groups.reduce((s, x) => s + x.count, 0)).toBe(13);
    expect(rows.filter(r => inGlanceGroup(r, g, OTHER_KEY, 'people'))).toHaveLength(other.count);
  });

  it('dates rows by week with empty weeks kept and undated rows counted apart', () => {
    const rows = [
      glanceRow({ at: new Date(2026, 8, 1) }), glanceRow({ at: new Date(2026, 8, 2) }),
      glanceRow({ at: new Date(2026, 8, 22) }), glanceRow({ at: null }),
    ];
    const g = glanceOf(rows, 'when', 'people')!;
    expect(g.grain).toBe('week');
    expect(g.groups.map(x => x.count)).toEqual([2, 0, 0, 1]);
    expect(g.undated).toEqual({ key: NOT_DATED, label: NOT_DATED, count: 1, tone: MUTED_TONE });
    expect(g.groups.reduce((s, x) => s + x.count, 0) + g.undated!.count).toBe(rows.length);
  });

  it('opens a reason section on its reasons, a role count on stage, and leaves outreach alone', () => {
    const rows = [glanceRow({ reason: 'Too junior', stage: 'Screen' }), glanceRow({ reason: 'Location', stage: 'Onsite' })];
    expect(glanceDimensions(rows, 'reason')[0].dimension).toBe('reason');
    expect(glanceDimensions(rows, 'reqSummary')[0].dimension).toBe('stage');
    expect(glanceDimensions(rows, 'reqSummary').map(g => g.dimension)).not.toContain('req');
    expect(glanceDimensions(rows, 'outreach')).toEqual([]);
  });

  it('colours a group only where the app fixes its colour: sources, canonical stages, outcomes; blanks grey, people plain', () => {
    const source = glanceOf([glanceRow({ source: 'Referral' }), glanceRow({ source: 'Agency' }), glanceRow({ source: '—' })], 'source', 'people')!;
    expect(source.groups.find(g => g.label === 'Referral')!.tone).toBe('#22c55e');
    expect(source.groups.find(g => g.label === 'Agency')!.tone).toBe('#f59e0b');
    expect(source.groups.find(g => g.label === NOT_RECORDED)!.tone).toBe(MUTED_TONE);
    const stage = glanceOf([glanceRow({ stage: 'HM Screen' }), glanceRow({ stage: 'Withdrew' }), glanceRow({ stage: 'Take-home' })], 'stage', 'people')!;
    expect(stage.groups.find(g => g.label === 'HM Screen')!.tone).toBe('#8b5cf6');
    expect(stage.groups.find(g => g.label === 'Withdrew')!.tone).toBe('#64748b');
    expect(stage.groups.find(g => g.label === 'Take-home')!.tone).toBeUndefined();
    // An interview's stage is the ATS's interview name: plain even when it reads like a canonical stage.
    const interview = glanceOf([glanceRow({ interview: { stage: 'Onsite', status: 'held' } }), glanceRow({ interview: { stage: 'Screen', status: 'held' } })], 'stage', 'interview')!;
    expect(interview.groups.every(g => g.tone === undefined)).toBe(true);
    const offers = glanceOf([glanceRow({ offerOutcome: 'accepted' }), glanceRow({ offerOutcome: 'declined' }), glanceRow({ offerOutcome: 'pending' })], 'outcome', 'offer')!;
    expect(offers.groups.find(g => g.label === 'Accepted')!.tone).toBe('hsl(var(--success))');
    expect(offers.groups.find(g => g.label === 'Declined')!.tone).toBe('hsl(var(--warning))');
    expect(offers.groups.find(g => g.label === 'Pending')!.tone).toBeUndefined();
    const people = glanceOf([glanceRow({ recruiter: 'A' }), glanceRow({ recruiter: 'B' })], 'recruiter', 'people')!;
    expect(people.groups.every(g => g.tone === undefined)).toBe(true);
  });
});

function rows(): EvidenceRow[] {
  return Array.from({ length: 6 }, (_, i) => ({
    candidateId: `gh-app-${i + 1}`,
    atsCandidateId: `${i + 1}`,
    reqId: 'req-eng',
    reqNumber: 'JR100',
    reqTitle: 'Staff Engineer',
    currentStage: i < 4 ? 'SCREEN' : 'ONSITE',
    reason: null,
    at: new Date(2026, 8, 1 + i * 7),
    source: 'Referral',
    recruiterName: i < 4 ? 'Rita Recruiter' : 'Sam Sourcer',
    hiringManagerName: 'Hal Manager',
  }));
}

const section = (shape: EvidenceSectionSpec['shape'] = 'people'): EvidenceSectionSpec => ({
  key: 'screens', label: 'Screens', shape, dateHeader: 'Entered on', rows: rows(),
});

function MaskOn({ children }: { children: React.ReactNode }) {
  const { isMasked, toggleMasking } = useDataMasking();
  React.useEffect(() => { if (!isMasked) toggleMasking(); }, [isMasked, toggleMasking]);
  return <>{children}</>;
}

const panel = (spec: EvidenceSectionSpec, masked = false) => (
  <DataMaskingProvider>
    {masked
      ? <MaskOn><EvidenceDrawer open title="Screens" sections={[spec]} onClose={() => {}} /></MaskOn>
      : <EvidenceDrawer open title="Screens" sections={[spec]} onClose={() => {}} />}
  </DataMaskingProvider>
);

const bodyRows = () => screen.getAllByRole('row').slice(1);
const switcher = (picture: HTMLElement) => within(within(picture).getByRole('group', { name: 'Count Screens by' }));
const bars = (picture: HTMLElement) => within(picture.querySelector('ul') as HTMLElement).getAllByRole('button');

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('draws the rows by stage first, and a bar narrows the table to its rows until pressed again', () => {
  render(panel(section()));
  const picture = document.querySelector('[data-rows-at-glance]') as HTMLElement;
  expect(picture).not.toBeNull();
  expect(switcher(picture).getByRole('button', { name: 'Stage' }).getAttribute('aria-pressed')).toBe('true');
  expect(bodyRows()).toHaveLength(6);

  fireEvent.click(within(picture).getByRole('button', { name: /^Onsite: 2 of 6/ }));
  expect(bodyRows()).toHaveLength(2);
  expect(screen.getByText('Showing 2 of 6 · Onsite')).not.toBeNull();
  // The heading keeps the number the screen showed.
  expect(screen.getByText(/Screens \(6\)/)).not.toBeNull();

  fireEvent.click(within(picture).getByRole('button', { name: /^Onsite: 2 of 6/ }));
  expect(bodyRows()).toHaveLength(6);

  fireEvent.click(within(picture).getByRole('button', { name: /^Screen: 4 of 6/ }));
  expect(bodyRows()).toHaveLength(4);
  fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(bodyRows()).toHaveLength(6);
});

it('switches what it counts by, clearing the picked bar, and only offers groupings that split the rows', () => {
  render(panel(section()));
  const picture = document.querySelector('[data-rows-at-glance]') as HTMLElement;
  const options = switcher(picture).getAllByRole('button').map(o => o.textContent);
  // One hiring manager, one source, one requisition: nothing to compare, so not offered.
  expect(options).toEqual(['Stage', 'When', 'Recruiter']);

  fireEvent.click(within(picture).getByRole('button', { name: /^Onsite: 2 of 6/ }));
  fireEvent.click(switcher(picture).getByRole('button', { name: 'Recruiter' }));
  expect(bodyRows()).toHaveLength(6);
  const sum = bars(picture).reduce((s, b) => s + Number(/: (\d+) of 6/.exec(b.getAttribute('aria-label') ?? '')?.[1] ?? 0), 0);
  expect(sum).toBe(6);
});

it('shows masked names, never the recorded ones, when masking is on', () => {
  render(panel(section(), true));
  const picture = document.querySelector('[data-rows-at-glance]') as HTMLElement;
  fireEvent.click(switcher(picture).getByRole('button', { name: 'Recruiter' }));
  const text = picture.textContent ?? '';
  expect(text).not.toContain('Rita Recruiter');
  expect(text).not.toContain('Sam Sourcer');
  // The bars carry the same pseudonyms as the table's recruiter cells.
  const tableText = (screen.getByRole('table').textContent ?? '');
  for (const bar of bars(picture)) {
    const label = (bar.getAttribute('aria-label') ?? '').split(':')[0];
    expect(tableText).toContain(label);
  }
});

it('counts a role-count section by stage, and a bar narrows the requisition table to the rows it counts', () => {
  const spec = { ...section('reqSummary'), rows: [...rows(), { ...rows()[0], candidateId: 'gh-app-9', reqId: 'req-pm', reqNumber: 'JR200', reqTitle: 'PM', currentStage: 'ONSITE' }] };
  render(panel(spec));
  const picture = document.querySelector('[data-rows-at-glance]') as HTMLElement;
  expect(switcher(picture).getByRole('button', { name: 'Stage' }).getAttribute('aria-pressed')).toBe('true');
  expect(bodyRows()).toHaveLength(2);
  fireEvent.click(within(picture).getByRole('button', { name: /^Screen: 4 of 7/ }));
  // Only the Staff Engineer req has Screen rows; its count is those four.
  expect(bodyRows()).toHaveLength(1);
  expect(bodyRows()[0].textContent).toContain('4');
  expect(screen.getByText('Showing 4 of 7 · Screen')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  expect(bodyRows()).toHaveLength(2);
});

it('gives a section that lists requisitions of its own no picture', () => {
  render(panel({ ...section('reqSummary'), requisitions: [{ reqId: 'req-eng', reqNumber: 'JR100', reqTitle: 'Staff Engineer' }] }));
  expect(document.querySelector('[data-rows-at-glance]')).toBeNull();
});

it('folds the picture behind "Count these rows" on a phone', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  render(panel(section()));
  expect(document.querySelector('[data-rows-at-glance]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Count these rows/ }));
  expect(document.querySelector('[data-rows-at-glance]')).not.toBeNull();
});

it('holds the filter line open on a phone while the picture is showing, so picking a bar does not push the rows down', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  render(panel(section()));
  expect(document.querySelector('[aria-live="polite"].min-h-11')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Count these rows/ }));
  const line = document.querySelector('[aria-live="polite"].min-h-11');
  expect(line).not.toBeNull();
  const picture = document.querySelector('[data-rows-at-glance]') as HTMLElement;
  fireEvent.click(within(picture).getByRole('button', { name: /^Onsite: 2 of 6/ }));
  expect(document.querySelector('[aria-live="polite"].min-h-11')).toBe(line);
});

it('shows each bar as its share of the section count on "%", with both in its label, and a bar still narrows the table', () => {
  render(panel(section()));
  const picture = document.querySelector('[data-rows-at-glance]') as HTMLElement;
  const shareSwitch = within(picture).getByRole('group', { name: 'Show Screens as' });
  expect(within(shareSwitch).getByRole('button', { name: '#' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(shareSwitch).getByRole('button', { name: '%' }));
  const labels = bars(picture).map(b => b.getAttribute('aria-label') ?? '');
  expect(labels).toEqual(['Screen: 4 of 6, 67%. Show these rows', 'Onsite: 2 of 6, 33%. Show these rows']);
  expect(bars(picture).map(b => b.textContent)).toEqual(['Screen67%', 'Onsite33%']);
  // The ": n of N" the probes read still adds up to the section's count.
  expect(labels.reduce((s, l) => s + Number(/: (\d+) of 6/.exec(l)?.[1] ?? 0), 0)).toBe(6);
  fireEvent.click(within(picture).getByRole('button', { name: /^Onsite: 2 of 6/ }));
  expect(bodyRows()).toHaveLength(2);
  // "When" takes "%" too (the dates never overlap and add up to the count): "%" stays live and pressed.
  fireEvent.click(switcher(picture).getByRole('button', { name: 'When' }));
  expect((within(shareSwitch).getByRole('button', { name: '%' }) as HTMLButtonElement).disabled).toBe(false);
  expect(within(shareSwitch).getByRole('button', { name: '%' }).getAttribute('aria-pressed')).toBe('true');
  const when = within(picture).getAllByRole('button', { name: /: \d+ of 6, / });
  expect(when.length).toBeGreaterThan(0);
  expect(when.every(b => /: \d+ of 6, (<1|\d+)%\. /.test(b.getAttribute('aria-label') ?? ''))).toBe(true);
  fireEvent.click(within(shareSwitch).getByRole('button', { name: '#' }));
  expect(within(picture).queryAllByRole('button', { name: /: \d+ of 6, / })).toHaveLength(0);
  fireEvent.click(within(shareSwitch).getByRole('button', { name: '%' }));
  // Back on a grouping, the choice is still "%".
  fireEvent.click(switcher(picture).getByRole('button', { name: 'Recruiter' }));
  expect(bars(picture).map(b => (b.textContent ?? '').slice(-3))).toEqual(['67%', '33%']);
});

it('drops a pick when the rows change under it (Ever reached → Current): every row shows, no filter is left on', () => {
  const ever: EvidenceSectionSpec = { ...section('source'), rows: rows().map((r, i) => ({ ...r, journeyOutcome: i < 2 ? { kind: 'hired', label: 'Hired', at: null, reason: null, detail: null } : { kind: 'rejected', label: 'Rejected', at: null, reason: null, detail: null } })) };
  const { rerender } = render(panel(ever));
  const picture = () => document.querySelector('[data-rows-at-glance]') as HTMLElement;
  fireEvent.click(within(picture()).getByRole('button', { name: /^Hired: 2 of 6/ }));
  expect(bodyRows()).toHaveLength(2);
  // The same section, now the Current cohort: no outcomes, so no Outcome grouping.
  rerender(panel({ ...section('source'), rows: rows() }));
  expect(within(picture()).queryByRole('button', { name: 'Outcome' })).toBeNull();
  expect(bodyRows()).toHaveLength(6);
  expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  expect(within(picture()).getAllByRole('button', { pressed: true }).every(b => !/ of 6/.test(b.getAttribute('aria-label') ?? ''))).toBe(true);
});

it('puts the # / % switch on the row even when the rows split only one way', () => {
  const spec = { ...section(), rows: rows().map(r => ({ ...r, at: new Date(2026, 8, 1), recruiterName: 'Rita Recruiter' })) };
  render(panel(spec));
  const picture = document.querySelector('[data-rows-at-glance]') as HTMLElement;
  expect(within(picture).queryByRole('group', { name: 'Count Screens by' })).toBeNull();
  expect(within(picture).getByText('By stage')).not.toBeNull();
  fireEvent.click(within(within(picture).getByRole('group', { name: 'Show Screens as' })).getByRole('button', { name: '%' }));
  expect(bars(picture).map(b => b.getAttribute('aria-label'))).toEqual(['Screen: 4 of 6, 67%. Show these rows', 'Onsite: 2 of 6, 33%. Show these rows']);
});
