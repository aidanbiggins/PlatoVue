/**
 * Status mapping on a phone: the four canonical statuses are a key, so they
 * are plain lines there, not filled boxes that read as buttons.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { StatusMappingSettingsV2 } from '../StatusMappingSettingsV2';

const mockPhone = jest.fn();
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone() }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
// One stable value: the component re-reads its values whenever the store's arrays change.
const mockDashboard = {
  state: { dataStore: { requisitions: [{ req_id: 'r1', raw_status: 'Active', status: 'Open' }], candidates: [], users: [], config: { statusMapping: { mappings: [{ atsStatus: 'Active', canonicalStatus: 'Open' }] } } } },
  rawDataStore: null,
  updateConfig: jest.fn(),
  refreshMetrics: jest.fn(),
  dispatch: jest.fn(),
};
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));

describe('Status mapping canonical statuses', () => {
  test('a phone lists them as plain lines', () => {
    mockPhone.mockReturnValue(true);
    render(<StatusMappingSettingsV2 />);
    const open = screen.getByText('Open', { selector: 'span' });
    const item = open.closest('li') as HTMLElement;
    expect(item).toBeTruthy();
    expect(item.className).not.toContain('bg-muted');
    expect(item.parentElement?.tagName).toBe('UL');
  });

  test('wider screens keep the boxes', () => {
    mockPhone.mockReturnValue(false);
    render(<StatusMappingSettingsV2 />);
    const open = screen.getByText('Open', { selector: 'span' });
    expect(open.closest('li')).toBeNull();
    expect(open.parentElement?.className).toContain('bg-muted/50');
  });
});
