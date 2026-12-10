/**
 * Column mapping on a phone: the three configuration counts are one row of
 * numbers in the columns card (not three tiles over half a screen), and each
 * column's picker leads with the field's plain name, so a cut-off label
 * still says where the column goes.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ColumnMappingSettingsV2 } from '../ColumnMappingSettingsV2';

const mockPhone = jest.fn();
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone() }));
// One stable value, as the page reads its headers from the store's config.
const mockDashboard = {
  state: {
    dataStore: {
      requisitions: [], candidates: [], events: [], users: [],
      config: { columnMapping: { customAliases: { req_title: ['Posting'] }, lastImportHeaders: ['req_id', 'Posting', 'Favourite colour'] } },
    },
  },
  rawDataStore: null,
  updateConfig: jest.fn(),
  refreshMetrics: jest.fn(),
};
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));

describe('Column mapping counts and pickers', () => {
  test('a phone shows one count row in the columns card, and plain-name pickers', () => {
    mockPhone.mockReturnValue(true);
    render(<ColumnMappingSettingsV2 />);
    expect(screen.queryByText('Auto-matched')).toBeNull();
    const card = screen.getByRole('heading', { name: 'Columns from your last import' }).closest('section') as HTMLElement;
    const counts = card.querySelector('dl') as HTMLElement;
    expect(Array.from(counts.querySelectorAll('dt')).map(dt => dt.textContent)).toEqual(['auto-matched', 'custom-mapped', 'skipped']);
    expect(Array.from(counts.querySelectorAll('dd')).map(dd => dd.firstChild?.textContent)).toEqual(['1', '1', '1']);
    // What each count means is read out after it.
    expect(counts.textContent).toContain('matched a built-in field name');
    const picker = screen.getByRole('combobox', { name: 'Mapped field for req_id' }) as HTMLSelectElement;
    expect(picker.selectedOptions[0].textContent).toBe('Requisition / job ID · req_id');
  });

  test('wider screens keep the three tiles and the key-first labels', () => {
    mockPhone.mockReturnValue(false);
    const { container } = render(<ColumnMappingSettingsV2 />);
    expect(screen.getByText('Auto-matched')).toBeTruthy();
    expect(screen.getByText('Custom-mapped')).toBeTruthy();
    expect(container.querySelector('dl')).toBeNull();
    expect(screen.getAllByText('req_id — Requisition / job ID').length).toBeGreaterThan(0);
  });
});
