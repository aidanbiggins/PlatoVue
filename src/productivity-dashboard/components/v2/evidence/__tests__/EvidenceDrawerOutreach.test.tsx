/**
 * The shared drawer over a connected tool's weekly rows (shape 'outreach'):
 * the header count is the total the rows add up to, names are masked and
 * emails never shown, the table stays inside the drawer's seven columns,
 * phones get cards, and candidate sections are untouched.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { outreachEvidence } from '../../../../services/evidenceRows';
import { buildOutreachSummary } from '../../../../services/outreachService';
import { UserRole, type User } from '../../../../types/entities';
import type { EvidenceRequest } from '../../../../types/evidence';
import type { OutreachSnapshot } from '../../../../types/outreach';
import type { SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));

const SYNCED_AT = '2026-09-30T13:00:00Z';
const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: '2026-09-21', recruiter_key: 'jb-juno', recruiter_email: 'juno@example.test', recruiter_name: 'Juno N', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
const snapshot: OutreachSnapshot = {
  orgId: 'org-1', available: true, connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT }, connectionError: null,
  rows: [
    row({ contacted: 1200, replied: 130, interested: 40, still_running: 600 }),
    row({ enrolled_by: 'agent_auto', contacted: 2600, replied: 90, interested: 20, still_running: 1900 }),
    row({ week_start: '2026-09-14', recruiter_key: 'jb-silas', recruiter_email: 'silas@example.test', recruiter_name: 'Silas Kowalski', contacted: 512, replied: 60 }),
  ],
  weeks: ['2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21'].map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: week_start === '2026-09-14' })),
  rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT,
};
const users = [{ user_id: 'gh-recruiter-7', name: 'Juno Noreno', role: UserRole.Recruiter, email: 'juno@example.test' }] as unknown as User[];
const summary = buildOutreachSummary({ snapshot, window: { kind: 'recent', count: 4 }, filters: null, users, now: new Date('2026-09-30T15:00:00Z') });

function renderDrawer(request: EvidenceRequest, { masked = false, mobile = false } = {}) {
  localStorage.setItem('dataMaskingEnabled', String(masked));
  (useIsMobile as jest.Mock).mockReturnValue(mobile);
  return render(
    <DataMaskingProvider>
      <EvidenceDrawer open title={request.title} subtitle={request.subtitle} description={request.description} sections={request.sections} note={request.note} onClose={() => undefined} />
    </DataMaskingProvider>,
  );
}

it('heads the section with the total its rows add up to', () => {
  renderDrawer(outreachEvidence(summary, { measure: 'contacted', title: 'Put into outreach' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('heading', { name: 'Put into outreach (4,312)' })).toBeTruthy();
  expect(dialog.textContent).toContain('3 weekly rows · Put into outreach adds up to 4,312');
  expect(dialog.textContent).toContain('Juicebox weekly rows that add up to 4,312 put into outreach, weeks of Aug 31 – Sep 21 (UTC)');
  const values = within(within(dialog).getByRole('table')).getAllByRole('row').slice(1)
    .map(r => Number(within(r).getAllByRole('cell')[3].textContent!.replace(/,/g, '')));
  expect(values.reduce((s, v) => s + v, 0)).toBe(4312);
});

it('shows people by name (masked when masking is on) and never an email', () => {
  renderDrawer(outreachEvidence(summary, { measure: 'contacted', title: 'Put into outreach' }), { masked: true });
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).not.toContain('@');
  expect(dialog.textContent).not.toContain('Juno Noreno');
  expect(dialog.textContent).not.toContain('Silas Kowalski');
  // The unmatched user's note and the capped week's note still read.
  expect(dialog.textContent).toContain('No PlatoVue person has this email');
  expect(dialog.textContent).toContain('May be incomplete');
});

it('keeps to at most seven columns, with Replied carrying the people still in sequences', () => {
  renderDrawer(outreachEvidence(summary, { measure: 'contacted', title: 'Put into outreach' }));
  const table = within(screen.getByRole('dialog')).getByRole('table');
  const headers = within(table).getAllByRole('columnheader').map(h => h.textContent);
  expect(headers.length).toBeLessThanOrEqual(7);
  expect(headers).toEqual(['Week of', 'Person', 'How enrolled', 'Put into outreach', 'Positive replies', 'Replied']);
  expect(table.textContent).toContain('1,900 still in sequences');
  // Another measure takes the measure column; Put into outreach stays beside it.
  const { unmount } = renderDrawer(outreachEvidence(summary, { measure: 'replied', title: 'Replied' }));
  const replied = within(screen.getAllByRole('dialog')[1]).getByRole('table');
  expect(within(replied).getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Week of', 'Person', 'How enrolled', 'Replied', 'Put into outreach', 'Positive replies']);
  unmount();
});

it('renders cards on a phone: the person, the week, the count and how they were enrolled', () => {
  renderDrawer(outreachEvidence(summary, { measure: 'contacted', enrolledBy: 'agent_auto', title: 'By agents, no one approving' }), { mobile: true });
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).queryByRole('table')).toBeNull();
  expect(within(dialog).getByRole('heading', { name: 'By agents, no one approving (2,600)' })).toBeTruthy();
  expect(dialog.textContent).toContain('Juno Noreno');
  expect(dialog.textContent).toContain('By an agent, no one approving');
  expect(dialog.textContent).toContain('2,600');
});
