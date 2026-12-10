/**
 * The Command Center's weekly-report outreach: each report keyed by what it
 * says (a reply landing never rebuilds the TA brief, which would drop its AI
 * narration), and each report's line opening one drawer with a section per
 * number it says, every section adding up to its figure.
 */
import React from 'react';
import { fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useWeeklyOutreach, weeklyOutreachEvidence } from '../useWeeklyOutreach';
import { EvidenceProvider, useEvidence } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { buildOutreachSummary } from '../../../../services/outreachService';
import { WEEKLY_OUTREACH_WINDOW, weeklyOutreachFacts } from '../../../../services/weeklyOutreachLine';
import type { EvidenceRequest } from '../../../../types/evidence';
import type { OutreachSnapshot, OutreachSummary } from '../../../../types/outreach';
import type { JuiceboxConnection, SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));

// A Wednesday: last week is Sep 21 (UTC), the four before it Aug 24 – Sep 14.
const NOW = new Date('2026-09-30T15:00:00Z');
const SYNCED_AT = '2026-09-30T13:00:00Z';
const LAST = '2026-09-21';
const EARLIER = ['2026-08-24', '2026-08-31', '2026-09-07', '2026-09-14'];

const conn: JuiceboxConnection = { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null };
const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: LAST, recruiter_key: 'jb-juno', recruiter_email: 'juno@example.test', recruiter_name: 'Juno Noreno', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
const BEFORE = [1200, 1300, 1244, 1200].map((contacted, i) => row({ week_start: EARLIER[i], contacted }));
/** Last week: 402 by a person and 610 by agents with no one approving (1,012); 94 replied, 21 positive. */
const lastWeek = (replied = [60, 34], interested = [15, 6]) => [
  row({ contacted: 402, replied: replied[0], interested: interested[0], still_running: 150 }),
  row({ enrolled_by: 'agent_auto', contacted: 610, replied: replied[1], interested: interested[1], still_running: 400 }),
];
const snap = (rows: SourcingActivityRow[]): OutreachSnapshot => ({
  orgId: 'org-1', available: true, connection: conn, connectionError: null, rows,
  weeks: [...EARLIER, LAST, '2026-09-28'].map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false })),
  rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT,
});
const summarize = (snapshot: OutreachSnapshot): OutreachSummary =>
  buildOutreachSummary({ snapshot, window: WEEKLY_OUTREACH_WINDOW, filters: null, users: [], now: NOW });

describe('useWeeklyOutreach', () => {
  const setup = (rows: SourcingActivityRow[]) => { const snapshot = snap(rows); return { summary: summarize(snapshot), read: snapshot }; };
  const hook = (initial: { summary: OutreachSummary; read: OutreachSnapshot | null; off?: boolean }) =>
    renderHook(({ summary, read, off }) => useWeeklyOutreach(summary, read, { off: !!off, isAdmin: false }), { initialProps: initial });

  it('keeps the brief\'s block when only replies change, so the brief is not rebuilt; the update follows them', () => {
    const { result, rerender } = hook(setup([...BEFORE, ...lastWeek()]));
    const first = result.current;
    expect(first.facts).toMatchObject({ state: 'ok', contacted: 1012, repliedSoFar: 94 });
    expect(first.brief).toMatchObject({ put_into_outreach: 1012, change_pct: 18, agents_no_one_approving: 610 });

    rerender(setup([...BEFORE, ...lastWeek([90, 50], [25, 9])]));
    expect(result.current.facts).not.toBe(first.facts);
    expect(result.current.facts).toMatchObject({ repliedSoFar: 140, positiveSoFar: 34 });
    expect(result.current.brief).toBe(first.brief);
  });

  it('keeps both when a re-check says the same, and gives the brief a new block when its own numbers change', () => {
    const { result, rerender } = hook(setup([...BEFORE, ...lastWeek()]));
    const first = result.current;
    rerender(setup([...BEFORE, ...lastWeek()]));
    expect(result.current.facts).toBe(first.facts);
    expect(result.current.brief).toBe(first.brief);

    rerender(setup([...BEFORE, row({ contacted: 500 }), row({ enrolled_by: 'agent_auto', contacted: 610 })]));
    expect(result.current.brief).not.toBe(first.brief);
    expect(result.current.brief).toMatchObject({ put_into_outreach: 1110 });
  });

  it('gives neither report any outreach on demo data', () => {
    const { result } = hook({ ...setup([...BEFORE, ...lastWeek()]), off: true });
    expect(result.current).toEqual({ facts: null, brief: null });
  });
});

describe('weeklyOutreachEvidence', () => {
  const at = (rows: SourcingActivityRow[]) => {
    const snapshot = snap(rows);
    const summary = summarize(snapshot);
    return { summary, facts: weeklyOutreachFacts(summary, snapshot) };
  };
  const totals = (request: EvidenceRequest | null) => request!.sections.map(section => [section.label, section.outreach!.total]);

  it('opens a section for each number the hiring update\'s line says, each adding up to it', () => {
    const { summary, facts } = at([...BEFORE, ...lastWeek()]);
    const request = weeklyOutreachEvidence(summary, facts, 'update');
    expect(totals(request)).toEqual([
      ['Put into outreach', 1012],
      ['Replied', 94],
      ['Positive replies', 21],
      ['By agents, no one approving', 610],
    ]);
    expect(request!.title).toBe('Outreach · week of Sep 21');
    expect(request!.description).toMatch(/^Juicebox weekly rows behind each number in the line, week of Sep 21 \(UTC\), as of .+\.$/);
    // Only last week's rows: the weeks it is compared with are not in the line's numbers.
    expect(request!.sections.every(section => section.outreach!.rows.every(r => r.weekStart === LAST))).toBe(true);
  });

  it('opens only the brief\'s own numbers: put into outreach and the agents\' count behind its share', () => {
    const { summary, facts } = at([...BEFORE, ...lastWeek()]);
    expect(totals(weeklyOutreachEvidence(summary, facts, 'brief'))).toEqual([
      ['Put into outreach', 1012],
      ['By agents, no one approving', 610],
    ]);
  });

  it('opens no reply sections when the line says no one has replied', () => {
    const { summary, facts } = at([...BEFORE, ...lastWeek([0, 0], [0, 0])]);
    expect(totals(weeklyOutreachEvidence(summary, facts, 'update'))).toEqual([
      ['Put into outreach', 1012],
      ['By agents, no one approving', 610],
    ]);
  });

  it('is null when the report has no line', () => {
    const { summary } = at([...BEFORE, ...lastWeek()]);
    expect(weeklyOutreachEvidence(summary, null, 'update')).toBeNull();
    expect(weeklyOutreachEvidence(summary, weeklyOutreachFacts(summary, null), 'brief')).toBeNull();
  });

  it('shows every section in the shared drawer, each with its figure', () => {
    const { summary, facts } = at([...BEFORE, ...lastWeek()]);
    const Opener = () => {
      const { openEvidence } = useEvidence();
      return <button type="button" onClick={() => openEvidence(weeklyOutreachEvidence(summary, facts, 'update')!)}>open</button>;
    };
    localStorage.setItem('dataMaskingEnabled', 'false');
    render(<DataMaskingProvider><EvidenceProvider><Opener /></EvidenceProvider></DataMaskingProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const drawer = screen.getByRole('dialog');
    for (const heading of ['Put into outreach (1,012)', 'Replied (94)', 'Positive replies (21)', 'By agents, no one approving (610)']) {
      expect(within(drawer).getByRole('heading', { name: heading })).toBeTruthy();
    }
  });
});
