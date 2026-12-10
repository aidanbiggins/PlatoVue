import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OpenReqSchedule } from '../OpenReqSchedule';
import { loadOpenReqSchedule, saveOpenReqSchedule } from '../../../services/openReqScheduleService';

jest.mock('../../../services/openReqScheduleService', () => ({ loadOpenReqSchedule: jest.fn(), saveOpenReqSchedule: jest.fn() }));
const settings = { enabled: false, timezone: 'UTC', weekday: 1, hour: 9, revision: 0, workerAvailable: true, nextRunAt: null, lastAttemptAt: null, lastSuccessAt: null, lastError: null };
beforeEach(() => { jest.clearAllMocks(); jest.mocked(loadOpenReqSchedule).mockResolvedValue(settings); });

it('only enables captures after a successful shared save', async () => {
  jest.mocked(saveOpenReqSchedule).mockResolvedValue({ ...settings, enabled: true, revision: 1, nextRunAt: '2026-09-14T09:00:00Z' });
  render(<OpenReqSchedule orgId="org-a" canEdit />);
  fireEvent.click(await screen.findByLabelText('Capture automatically every week'));
  fireEvent.click(screen.getByRole('button', { name: 'Save weekly schedule' }));
  await screen.findByText('Weekly captures enabled for this workspace.');
  expect(saveOpenReqSchedule).toHaveBeenCalledWith('org-a', expect.objectContaining({ enabled: true, revision: 0 }));
});

it('surfaces revision conflicts and reloads before retrying', async () => {
  jest.mocked(saveOpenReqSchedule).mockRejectedValue(new Error('Someone changed this schedule. Reload it before saving your changes.'));
  render(<OpenReqSchedule orgId="org-a" canEdit />);
  fireEvent.click(await screen.findByRole('button', { name: 'Save weekly schedule' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Someone changed'));
  fireEvent.click(screen.getByRole('button', { name: 'Reload schedule' }));
  await waitFor(() => expect(loadOpenReqSchedule).toHaveBeenCalledTimes(2));
  await screen.findByRole('button', { name: 'Save weekly schedule' });
});

it('does not offer mutations to members or enable an unavailable worker', async () => {
  const { unmount } = render(<OpenReqSchedule orgId="org-a" canEdit={false} />);
  await screen.findByText(/An administrator can change this schedule/);
  expect(screen.queryByRole('button', { name: 'Save weekly schedule' })).toBeNull();
  unmount();
  jest.mocked(loadOpenReqSchedule).mockResolvedValue({ ...settings, workerAvailable: false });
  render(<OpenReqSchedule orgId="org-a" canEdit />);
  expect((await screen.findByLabelText('Capture automatically every week') as HTMLInputElement).disabled).toBe(true);
});

it('ignores a delayed response after the workspace changes', async () => {
  let resolve!: (value: typeof settings) => void;
  jest.mocked(loadOpenReqSchedule).mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue({ ...settings, timezone: 'America/New_York' });
  const { rerender } = render(<OpenReqSchedule orgId="org-a" canEdit />);
  rerender(<OpenReqSchedule orgId="org-b" canEdit />);
  await screen.findByDisplayValue('America/New_York');
  await act(async () => { resolve(settings); });
  expect((screen.getByLabelText('Reporting timezone') as HTMLInputElement).value).toBe('America/New_York');
});
