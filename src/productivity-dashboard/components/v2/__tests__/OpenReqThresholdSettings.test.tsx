import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OpenReqThresholdSettings } from '../OpenReqThresholdSettings';

const movementField = () => screen.getByLabelText('No recorded movement') as HTMLInputElement;

it('loads late workspace settings without overwriting an edited draft', () => {
  const save = jest.fn();
  const { rerender } = render(<OpenReqThresholdSettings onSave={save} />);
  rerender(<OpenReqThresholdSettings onSave={save} configured={{ movementBusinessDays: 20, stageAgeRatio: 2 }} />);
  expect(movementField().value).toBe('20');
  fireEvent.change(movementField(), { target: { value: '15' } });
  rerender(<OpenReqThresholdSettings onSave={save} configured={{ movementBusinessDays: 25, stageAgeRatio: 2 }} />);
  expect(movementField().value).toBe('15');
});

it('offers Save only once something is unsaved, and Discard puts the saved values back', () => {
  render(<OpenReqThresholdSettings onSave={jest.fn()} configured={{ movementBusinessDays: 20, stageAgeRatio: 2 }} />);
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  fireEvent.change(movementField(), { target: { value: '12' } });
  expect(screen.getByText('Unsaved changes to investigation thresholds')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  expect(movementField().value).toBe('20');
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
});

it('validates inputs before submitting a shared configuration change', () => {
  const save = jest.fn();
  render(<OpenReqThresholdSettings onSave={save} />);
  fireEvent.change(movementField(), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('1–365');
});

it('only confirms success after the server accepts the save and allows retry on failure', async () => {
  const save = jest.fn().mockResolvedValueOnce({ saved: false }).mockResolvedValue({ saved: true });
  render(<OpenReqThresholdSettings configured={{ movementBusinessDays: 20, stageAgeRatio: 2 }} onSave={save} />);
  fireEvent.change(movementField(), { target: { value: '21' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('not saved'));
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('saved for this workspace'));
  expect(save).toHaveBeenLastCalledWith({ movementBusinessDays: 21, stageAgeRatio: 2 });
});
