import React from 'react';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';

import { WhereToStartCard, useWhereToStart, WHERE_TO_START_PREF } from '../WhereToStartCard';

jest.mock('../../../services/userPreferencesService', () => ({
  readUserPreferences: jest.fn(),
  saveUserPreferences: jest.fn(),
}));

const prefs = require('../../../services/userPreferencesService');

beforeEach(() => {
  localStorage.clear();
  prefs.readUserPreferences.mockResolvedValue({ ok: true, prefs: { ai_enabled: true } });
  prefs.saveUserPreferences.mockResolvedValue(true);
});

describe('WhereToStartCard', () => {
  it('names a first page for each role and opens it', () => {
    const onGo = jest.fn();
    const onOpenFinder = jest.fn();
    render(<WhereToStartCard onGo={onGo} onOpenFinder={onOpenFinder} onDismiss={jest.fn()} />);
    for (const role of ['TA leader', 'Recruiter', 'Hiring manager', 'Exec']) expect(screen.getByText(role)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open req status' }));
    expect(onGo).toHaveBeenCalledWith({ kind: 'tab', tab: 'open-req-status' });
    fireEvent.click(screen.getByRole('button', { name: 'Productivity' }));
    expect(onGo).toHaveBeenCalledWith({ kind: 'page', id: 'activity' });
    // ia-16: the hiring manager row opens Pending actions itself, so no hint says where it is.
    fireEvent.click(screen.getByRole('button', { name: 'Hiring managers › Pending actions' }));
    expect(onGo).toHaveBeenCalledWith({ kind: 'path', path: '/diagnose/hiring-managers?tab=actions' });
    expect(screen.queryByText(/Pending actions is a tab on Hiring managers/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Find any page/ }));
    expect(onOpenFinder).toHaveBeenCalledTimes(1);
  });
});

describe('useWhereToStart', () => {
  it('is due after the first-run screen and shows once data arrives', () => {
    const { result, rerender } = renderHook(({ saw, data }) => useWhereToStart('u-1', 'org-a', saw, data), { initialProps: { saw: false, data: false } });
    expect(result.current.show).toBe(false);
    rerender({ saw: true, data: false });
    expect(result.current.show).toBe(false);
    rerender({ saw: false, data: true });
    expect(result.current.show).toBe(true);
  });

  it('never shows for someone who did not see the first-run screen', () => {
    const { result } = renderHook(() => useWhereToStart('u-1', 'org-a', false, true));
    expect(result.current.show).toBe(false);
  });

  it('remembers a dismissal here and in the saved preferences', () => {
    const { result, rerender } = renderHook(({ saw, data }) => useWhereToStart('u-1', 'org-a', saw, data), { initialProps: { saw: true, data: false } });
    rerender({ saw: false, data: true });
    act(() => result.current.dismiss());
    expect(result.current.show).toBe(false);
    expect(localStorage.getItem('platovue_where_to_start:u-1')).toBe('dismissed');
    expect(prefs.saveUserPreferences).toHaveBeenCalledWith({ [WHERE_TO_START_PREF]: true });
    // A later first-run screen (data cleared) does not bring it back.
    rerender({ saw: true, data: false });
    rerender({ saw: false, data: true });
    expect(result.current.show).toBe(false);
  });

  it('hides when another device already dismissed it', async () => {
    prefs.readUserPreferences.mockResolvedValue({ ok: true, prefs: { ai_enabled: true, [WHERE_TO_START_PREF]: true } });
    localStorage.setItem('platovue_where_to_start:u-1:org-a', 'pending');
    const { result } = renderHook(() => useWhereToStart('u-1', 'org-a', false, true));
    await act(async () => {});
    expect(result.current.show).toBe(false);
  });
  it('shows only in the org that was empty: seeing an empty org does not show it in a populated one', () => {
    type P = { org: string; saw: boolean; data: boolean };
    const { result, rerender } = renderHook(({ org, saw, data }: P) => useWhereToStart('u-1', org, saw, data), { initialProps: { org: 'org-b', saw: false, data: true } });
    expect(result.current.show).toBe(false);
    // Switch into an empty org: its first-run screen marks the card due there.
    rerender({ org: 'org-a', saw: true, data: false });
    expect(localStorage.getItem('platovue_where_to_start:u-1:org-a')).toBe('pending');
    // Back to the populated org: not due here, never "Your data is in".
    rerender({ org: 'org-b', saw: false, data: true });
    expect(result.current.show).toBe(false);
    // Data arrives in the org that was empty: now it shows.
    rerender({ org: 'org-a', saw: false, data: true });
    expect(result.current.show).toBe(true);
  });

  it('a dismissal in one org holds in every org', () => {
    localStorage.setItem('platovue_where_to_start:u-1:org-b', 'pending');
    const { result, rerender } = renderHook(({ org }: { org: string }) => useWhereToStart('u-1', org, false, true), { initialProps: { org: 'org-b' } });
    expect(result.current.show).toBe(true);
    act(() => result.current.dismiss());
    localStorage.setItem('platovue_where_to_start:u-1:org-a', 'pending');
    rerender({ org: 'org-a' });
    expect(result.current.show).toBe(false);
  });
});
