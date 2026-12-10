import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OpenReqStageVisibilitySettings } from '../OpenReqStageVisibilitySettings';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';

const mockUpdateConfig = jest.fn();
const mockState = { dataStore: { config: { ...DEFAULT_CONFIG, stageMapping: { ...DEFAULT_CONFIG.stageMapping, mappings: [{ atsStage: 'Phone', canonicalStage: CanonicalStage.SCREEN }] } }, candidates: [] as Candidate[], requisitions: [] as Requisition[], events: [] } };
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: mockState, updateConfig: mockUpdateConfig }) }));

beforeEach(() => { mockUpdateConfig.mockReset(); mockState.dataStore.candidates = []; mockState.dataStore.requisitions = []; });

/** Each column picker is the shared Select: a combobox whose listbox is portalled to the body. */
const picker = (column: string) => screen.getByRole('combobox', { name: column });
const choose = (column: string, option: string) => {
  fireEvent.click(picker(column));
  fireEvent.click(screen.getByRole('option', { name: option }));
};

it('removes Unmapped from the preview even with active unmapped candidates and saves that choice', async () => {
  mockUpdateConfig.mockResolvedValue({ saved: true });
  mockState.dataStore.requisitions = [{ req_id: 'role', status: RequisitionStatus.Open } as Requisition];
  mockState.dataStore.candidates = [{ candidate_id: 'one', req_id: 'role', current_stage: 'Custom', disposition: CandidateDisposition.Active } as Candidate];
  render(<OpenReqStageVisibilitySettings />);
  const preview = within(screen.getByLabelText('Pipeline column preview'));
  expect(preview.getByText('Unmapped')).not.toBeNull();
  fireEvent.click(picker('Unmapped'));
  expect(screen.getByRole('option', { name: 'Hide column' })).not.toBeNull();
  fireEvent.click(screen.getByRole('option', { name: 'Hide column' }));
  expect(preview.queryByText('Unmapped')).toBeNull();
  expect(screen.getByText(/Column hidden. Affected roles/)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ openReqStageVisibility: { Other: 'hide' } })));
});

it('previews auto columns and saves preferences through shared config without rewriting mappings', async () => {
  mockUpdateConfig.mockResolvedValue({ saved: true });
  render(<OpenReqStageVisibilitySettings />);
  const preview = screen.getByLabelText('Pipeline column preview');
  expect(within(preview).queryByText('Onsite')).toBeNull();
  choose('Onsite', 'Show');
  expect(within(preview).getByText('Onsite')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('saved for your workspace'));
  expect(mockUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ stageMapping: mockState.dataStore.config.stageMapping, openReqStageVisibility: { ONSITE: 'show' } }));
});

it('preserves unsaved choices and offers retry after a failed save', async () => {
  mockUpdateConfig.mockResolvedValue({ saved: false, error: 'Server unavailable' });
  render(<OpenReqStageVisibilitySettings />);
  choose('Onsite', 'Show');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Server unavailable'));
  expect(picker('Onsite').textContent).toContain('Show');
  expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole('status')).toBeNull();
});
