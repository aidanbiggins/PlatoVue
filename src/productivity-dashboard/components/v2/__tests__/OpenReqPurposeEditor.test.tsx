import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OpenReqPurposeEditor } from '../OpenReqPurposeEditor';
import { DEFAULT_CONFIG } from '../../../types/config';
const mockUpdateConfig = jest.fn();
const mockConfig = { ...DEFAULT_CONFIG, requisitionPurposes: { existing: 'review_queue' as const } };
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { config: mockConfig } }, updateConfig: mockUpdateConfig }) }));
beforeEach(() => mockUpdateConfig.mockReset());

/** The shared Select is a combobox with a portalled listbox, not a native <select>. */
const classification = () => screen.getByRole('combobox', { name: 'Purpose' });
const choose = (option: RegExp) => {
  fireEvent.click(classification());
  fireEvent.click(screen.getByRole('option', { name: option }));
};

it('saves an explicit shared purpose while preserving other classifications and settings', async () => {
  mockUpdateConfig.mockResolvedValue({ saved: true });
  const saved = jest.fn();
  render(<OpenReqPurposeEditor reqId="role" onSaved={saved} />);
  fireEvent.click(screen.getByText('Requisition purpose · Hiring role'));
  choose(/Talent pool/);
  fireEvent.click(screen.getByRole('button', { name: 'Save requisition purpose' }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith(true));
  expect(mockUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ requisitionPurposes: { existing: 'review_queue', role: 'review_queue' }, stageMapping: DEFAULT_CONFIG.stageMapping }));
});

it('does not remove the role on save failure and retains the choice for retry', async () => {
  mockUpdateConfig.mockResolvedValue({ saved: false, error: 'Workspace settings could not be saved' });
  const saved = jest.fn();
  render(<OpenReqPurposeEditor reqId="role" onSaved={saved} />);
  fireEvent.click(screen.getByText('Requisition purpose · Hiring role'));
  choose(/Talent pool/);
  fireEvent.click(screen.getByRole('button', { name: 'Save requisition purpose' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('could not be saved'));
  expect(saved).not.toHaveBeenCalled();
  expect(classification().textContent).toContain('Talent pool / review queue');
});

it('names the setting Purpose and says in one line what a review queue changes and where to undo it', () => {
  render(<OpenReqPurposeEditor reqId="role" onSaved={jest.fn()} />);
  fireEvent.click(screen.getByText('Requisition purpose · Hiring role'));
  expect(classification()).not.toBeNull();
  expect(screen.getByText('Review queues never count in hiring columns, forecasts or benchmarks; Include review queues in the master filters still shows them. Shared with your workspace; undo it from Review queues beside the Open req status title.')).not.toBeNull();
});

it('allows restoring a review queue as a hiring role', async () => {
  mockUpdateConfig.mockResolvedValue({ saved: true });
  const saved = jest.fn();
  render(<OpenReqPurposeEditor reqId="existing" onSaved={saved} />);
  fireEvent.click(screen.getByText('Requisition purpose · Talent pool / review queue'));
  choose(/Hiring role/);
  fireEvent.click(screen.getByRole('button', { name: 'Save requisition purpose' }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith(false));
});
