import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { ImportProgressModal } from '../ImportProgressModal';
import type { ImportProgress } from '../../../services/dbService';

const progress: ImportProgress = {
  phase: 'persisting', table: 'Candidates', step: 3, totalSteps: 4,
  rowsProcessed: 50, totalRows: 100, status: 'processing',
};

describe('import progress dialog', () => {
  it('provides a named progress indicator and no misleading close action', () => {
    render(<ImportProgressModal isOpen progress={progress} />);
    const indicator = screen.getByRole('progressbar', { name: 'Import progress' });
    expect(Number(indicator.getAttribute('aria-valuenow'))).toBeGreaterThan(15);
    expect(Number(indicator.getAttribute('aria-valuenow'))).toBeLessThan(60);
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Saving Candidates');
  });

  it('never publishes NaN or an out-of-range percentage', () => {
    render(<ImportProgressModal isOpen progress={{ ...progress, totalSteps: 0, step: 1 }} />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
  });

  it('preserves the final progress while the modal closes', async () => {
    const { rerender } = render(<ImportProgressModal isOpen progress={progress} />);
    rerender(<ImportProgressModal isOpen={false} progress={null} />);
    expect(screen.getByRole('progressbar')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
