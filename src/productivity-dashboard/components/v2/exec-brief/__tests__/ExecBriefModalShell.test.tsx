/**
 * ExecBriefModal shell test.
 *
 * The brief moved onto `GlassModal size="lg" align="top"`. What has to survive
 * that move: one dialog named by the report, the report mode switch, the format
 * picker, the scope line, and the copy / download footer actions.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import { ExecBriefModal } from '../ExecBriefModal';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';

// CRA sets `resetMocks: true`, so implementations are re-established per test.
jest.mock('../../../../services/execReportService', () => ({
  generateExecBriefMarkdown: jest.fn(),
  generateExecBriefClipboard: jest.fn(),
  targetsFootnote: jest.fn(),
  generateDeterministicSummary: jest.fn(),
  selectTopChanges: jest.fn(),
  formatKPIValue: jest.fn(),
  dedupeAndCapActions: jest.fn(),
  formatDueText: jest.fn(),
  getKpiConfidence: jest.fn(),
  attentionReqLabel: jest.fn(),
  attentionCandidateText: jest.fn(),
  attentionGuidance: jest.fn(),
  staleAttentionNote: jest.fn(),
  scopeLine: jest.fn(),
  maskScopeMeta: jest.fn(),
  STALE_ATTENTION_LABEL: 'Stale',
}));

// The hiring-update body has its own pack shape and its own tests; this suite
// only checks that the shell switches to it.
jest.mock('../WeeklyHiringUpdate', () => ({
  WeeklyHiringUpdate: () => {
    const react = require('react');
    return react.createElement('div', { 'data-testid': 'weekly-hiring-update' });
  },
}));

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  const svc = require('../../../../services/execReportService');
  svc.generateExecBriefMarkdown.mockReturnValue('# Weekly TA Brief');
  svc.generateExecBriefClipboard.mockReturnValue('clipboard summary');
  svc.targetsFootnote.mockReturnValue('Time to fill is graded against this org\'s configured target (45 days).');
  svc.generateDeterministicSummary.mockReturnValue({
    headline: 'Hiring is on track',
    summary: 'Three hires landed in the window.',
  });
  svc.selectTopChanges.mockReturnValue([]);
  svc.formatKPIValue.mockReturnValue('\u2014');
  svc.dedupeAndCapActions.mockReturnValue({ items: [], overflow: 0 });
  svc.formatDueText.mockReturnValue('due today');
  svc.getKpiConfidence.mockReturnValue('high');
  svc.attentionReqLabel.mockReturnValue('');
  svc.attentionCandidateText.mockReturnValue('');
  svc.attentionGuidance.mockReturnValue('');
  svc.staleAttentionNote.mockReturnValue('');
  svc.scopeLine.mockReturnValue('Scope: all requisitions');
  svc.maskScopeMeta.mockImplementation((scope: unknown) => scope);
});

const factPack = {
  meta: { confidence: 'HIGH', scope: {} },
  export_meta: {
    org_name: 'Test Org',
    generated_at: '2026-03-01T00:00:00.000Z',
    blocked_sections: [],
    limited_sections: [],
    data_window: { start_date: '2026-02-01', end_date: '2026-03-01', days: 28 },
    sample_sizes: { total_reqs: 12, total_hires: 3 },
  },
  on_track: { verdict: 'ON_TRACK', kpis: [], verdict_reason: null },
  attention: { items: [], stale_count: 0 },
  risk: { items: [], total_at_risk: 0 },
  changes: { deltas: [] },
  ai_narration: null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

function renderModal(props: Record<string, unknown> = {}) {
  return render(
    <DataMaskingProvider>
      <ExecBriefModal isOpen onClose={jest.fn()} factPack={factPack} {...props} />
    </DataMaskingProvider>,
  );
}

describe('ExecBriefModal', () => {
  it('renders one dialog named Weekly TA Brief with the scope line', () => {
    renderModal();
    expect(screen.getByRole('dialog', { name: 'Weekly TA Brief' })).toBeTruthy();
    expect(screen.getByText('Scope: all requisitions')).toBeTruthy();
    expect(screen.getByText(/Test Org/)).toBeTruthy();
  });

  it('writes the data window as the page does, not as ISO keys', () => {
    renderModal();
    expect(screen.getByText('Feb 1 – Mar 1, 2026')).toBeTruthy();
    expect(screen.queryByText(/2026-02-01/)).toBeNull();
  });

  it('closes from the header close button', () => {
    const onClose = jest.fn();
    renderModal({ onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the format picker as one segmented control and swaps the footer action', () => {
    renderModal();

    const formats = screen.getByRole('group', { name: 'Format' });
    expect(formats).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'PDF' }));
    expect(screen.getByRole('button', { name: /print \/ save pdf/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Summary' }));
    expect(screen.getByText('clipboard summary')).toBeTruthy();
  });

  it('shows no report switch without a hiring update, and switches modes with one', () => {
    const { unmount } = renderModal();
    expect(screen.queryByRole('group', { name: 'Report' })).toBeNull();
    unmount();

    renderModal({ hiringUpdate: { weeks: [], generated_at: '2026-03-01T00:00:00.000Z' } });
    const report = screen.getByRole('group', { name: 'Report' });
    expect(report).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Hiring update' }));
    expect(screen.getByRole('dialog', { name: 'Weekly hiring update' })).toBeTruthy();
    expect(screen.getByTestId('weekly-hiring-update')).toBeTruthy();
    // The brief's own chrome (format picker) is hidden for the hiring update.
    expect(screen.queryByRole('group', { name: 'Format' })).toBeNull();
  });

  it("grades the brief once: the header badge and the document footer both read the pack's confidence", () => {
    // HIGH is what the old header rule (computeExportConfidence) said for this
    // pack; MED proves the badge reads meta.confidence, as the footer and the
    // Markdown export do.
    renderModal({ factPack: { ...factPack, meta: { ...factPack.meta, confidence: 'MED' } } });
    expect(screen.getByText('MED')).toBeTruthy();
    expect(screen.getByText('Confidence: MED')).toBeTruthy();
    expect(screen.queryByText('HIGH')).toBeNull();
    expect(screen.queryByText('Confidence: HIGH')).toBeNull();
  });

  it('prints "Generated by PlatoVue" once at each width: the document on a phone, the modal footer from md up', () => {
    renderModal();
    const lines = screen.getAllByText(/Generated by PlatoVue/);
    expect(lines).toHaveLength(2);
    const phoneOnly = lines.filter(el => el.classList.contains('md:hidden'));
    const desktopOnly = lines.filter(el => el.classList.contains('hidden') && el.classList.contains('md:block'));
    expect(phoneOnly).toHaveLength(1);
    expect(desktopOnly).toHaveLength(1);
  });

  it('renders nothing when closed', () => {
    renderModal({ isOpen: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
