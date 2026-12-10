import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { WeekEvidenceDrawer, type WeekEvidenceSectionSpec } from '../overview/WeekEvidenceDrawer';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../hooks/useIsMobile';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

// Evidence rows carry ids only (candidate names design, D8). Demo-shaped ids
// print as "Candidate n", so the label under test is the id-derived one;
// no AuthProvider is mounted, so nothing is ever asked of the name store.
function section(count: number, shape: WeekEvidenceSectionSpec['shape'] = 'people'): WeekEvidenceSectionSpec {
  return {
    key: 'hires', label: 'Hires', dateHeader: 'Hired on', shape,
    rows: Array.from({ length: count }, (_, index) => ({
      candidateId: `cand_week_${index}`,
      reqId: `R${index}`, reqNumber: null, atsCandidateId: null, reqTitle: `Engineer ${index}`, currentStage: 'HIRED',
      at: new Date(Date.UTC(2026, 8, 1, 0, index)), reason: null,
      recruiterName: 'Recruiter', hiringManagerName: 'Manager',
    })),
  };
}

const panel = (spec: WeekEvidenceSectionSpec) => (
  <DataMaskingProvider><WeekEvidenceDrawer open title="Week evidence" sections={[spec]} onClose={() => {}} /></DataMaskingProvider>
);

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

describe('large week evidence', () => {
  it('limits desktop DOM rows while preserving the full total and access to every record', () => {
    render(panel(section(65)));
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(26);
    expect(screen.getByText('Hires (65)')).toBeTruthy();
    expect(screen.getByText('Candidate 64')).toBeTruthy();
    expect(screen.queryByText('Candidate 0')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Candidate 0')).toBeTruthy();
    expect(within(table).getAllByRole('row')).toHaveLength(16);
  });

  it('resets to the first page when the week changes', () => {
    const { rerender } = render(panel(section(65)));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    rerender(panel(section(70)));
    expect(screen.getByText('Candidate 69')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('lets the reader reach all requisitions instead of dropping everything after the top fifteen', () => {
    render(panel(section(65, 'reqSummary')));
    expect(screen.getByText('65 candidates across 65 reqs')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('R64 · Engineer 64')).toBeTruthy();
  });

  it('keeps mobile cards bounded and lets them page through the complete dataset', () => {
    (useIsMobile as jest.Mock).mockReturnValue(true);
    render(panel(section(65)));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('Candidate 64')).toBeTruthy();
    expect(screen.queryByText('Candidate 59')).toBeNull();
  });
});
