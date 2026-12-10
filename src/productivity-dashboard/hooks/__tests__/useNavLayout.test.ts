/**
 * The sidebar arrangement follows the person across devices, ordered by the
 * server's revision, never by a device clock: a device with nothing of its
 * own takes the server's copy (and never sends its default up), a failed
 * read changes nothing, an edit saves on its own revision and loses to a
 * newer arrangement from elsewhere (never overwriting one it did not see),
 * a slow read cannot undo a landed save, tabs follow each other, every
 * reader shares one copy, and each person keeps their own.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { resetNavLayoutStoreForTests, useNavLayout } from '../useNavLayout';
import { defaultNavLayout, moveNavEntry, type NavCatalog } from '../../services/navLayout';

let mockUser: { id: string } | null = { id: 'u-1' };
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../../../lib/supabase', () => ({ supabase: null }));
jest.mock('../../services/userPreferencesService', () => ({ readUserPreferences: jest.fn(), saveNavLayout: jest.fn() }));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prefs = require('../../services/userPreferencesService');

const catalog: NavCatalog = { top: ['group:a', 'tab:x', 'tab:y'], groups: { 'group:a': ['diagnose:one', 'diagnose:two'] } };
const key = 'platovue_nav:u-1';
const arranged = (first: string) => moveNavEntry(defaultNavLayout(catalog), first, 'top', 0);
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

beforeEach(() => {
  mockUser = { id: 'u-1' };
  localStorage.clear();
  resetNavLayoutStoreForTests();
  prefs.readUserPreferences.mockResolvedValue({ ok: true, prefs: { ai_enabled: true } });
  prefs.saveNavLayout.mockResolvedValue({ saved: true, rev: 1 });
});

it('on a device with nothing of its own, takes the server\'s arrangement and sends nothing up', async () => {
  prefs.readUserPreferences.mockResolvedValue({ ok: true, prefs: { ai_enabled: true, nav_layout: { ...arranged('tab:y'), rev: 7 } } });
  const { result } = renderHook(() => useNavLayout(catalog));
  expect(result.current.layout.top[0]).toBe('group:a');
  await waitFor(() => expect(result.current.layout.top[0]).toBe('tab:y'));
  expect(prefs.saveNavLayout).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({ rev: 7, dirty: false });
});

it('changes nothing when the read fails', async () => {
  localStorage.setItem(key, JSON.stringify({ layout: arranged('tab:x'), rev: 3, dirty: true }));
  prefs.readUserPreferences.mockResolvedValue({ ok: false, prefs: { ai_enabled: true } });
  const { result } = renderHook(() => useNavLayout(catalog));
  await settle();
  expect(result.current.layout.top[0]).toBe('tab:x');
  expect(prefs.saveNavLayout).not.toHaveBeenCalled();
});

it('takes a newer revision from elsewhere over an older unsaved edit found here', async () => {
  localStorage.setItem(key, JSON.stringify({ layout: arranged('tab:x'), rev: 3, dirty: true }));
  prefs.readUserPreferences.mockResolvedValue({ ok: true, prefs: { nav_layout: { ...arranged('tab:y'), rev: 5 } } });
  prefs.saveNavLayout.mockResolvedValue({ saved: false, rev: 5, layout: { ...arranged('tab:y'), rev: 5 } });
  const { result } = renderHook(() => useNavLayout(catalog));
  await waitFor(() => expect(result.current.layout.top[0]).toBe('tab:y'));
  expect(prefs.saveNavLayout).toHaveBeenCalledTimes(1);
  expect(prefs.saveNavLayout.mock.calls[0][1]).toBe(3);
  expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({ rev: 5, dirty: false });
});

it('saves an edit a beat later on its own revision, and lets a newer arrangement from elsewhere win', async () => {
  jest.useFakeTimers();
  try {
    localStorage.setItem(key, JSON.stringify({ layout: defaultNavLayout(catalog), rev: 2, dirty: false }));
    prefs.readUserPreferences.mockResolvedValue({ ok: true, prefs: { nav_layout: { ...defaultNavLayout(catalog), rev: 2 } } });
    prefs.saveNavLayout
      .mockResolvedValueOnce({ saved: true, rev: 3 })
      .mockResolvedValueOnce({ saved: false, rev: 5, layout: { ...arranged('tab:y'), rev: 5 } });
    const { result } = renderHook(() => useNavLayout(catalog));
    await settle();
    act(() => { result.current.setLayout(arranged('tab:x')); });
    expect(result.current.layout.top[0]).toBe('tab:x');
    expect(prefs.saveNavLayout).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(700); });
    await settle();
    expect(prefs.saveNavLayout.mock.calls[0][1]).toBe(2);
    expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({ rev: 3, dirty: false });
    // Another device saved rev 4 and 5 meanwhile: this edit is refused and theirs is taken, never overwritten.
    act(() => { result.current.setLayout(arranged('group:a')); });
    await act(async () => { jest.advanceTimersByTime(700); });
    await settle();
    expect(prefs.saveNavLayout).toHaveBeenCalledTimes(2);
    expect(result.current.layout.top[0]).toBe('tab:y');
    expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({ rev: 5, dirty: false });
  } finally {
    jest.useRealTimers();
  }
});

it('never lets a read older than a landed save undo it', async () => {
  jest.useFakeTimers();
  try {
    localStorage.setItem(key, JSON.stringify({ layout: defaultNavLayout(catalog), rev: 2, dirty: false }));
    let answerRead: (value: unknown) => void = () => undefined;
    prefs.readUserPreferences.mockImplementation(() => new Promise(resolve => { answerRead = resolve; }));
    prefs.saveNavLayout.mockResolvedValue({ saved: true, rev: 3 });
    const { result } = renderHook(() => useNavLayout(catalog));
    act(() => { result.current.setLayout(arranged('tab:y')); });
    await act(async () => { jest.advanceTimersByTime(700); });
    await settle();
    // The read that left first comes back with rev 2, older than the save that landed.
    await act(async () => { answerRead({ ok: true, prefs: { nav_layout: { ...defaultNavLayout(catalog), rev: 2 } } }); });
    await settle();
    expect(result.current.layout.top[0]).toBe('tab:y');
    expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({ rev: 3 });
  } finally {
    jest.useRealTimers();
  }
});

it('on a device that had not read the server yet, an edit never overwrites the stored arrangement', async () => {
  jest.useFakeTimers();
  try {
    prefs.readUserPreferences.mockResolvedValue({ ok: false, prefs: {} });
    prefs.saveNavLayout.mockResolvedValue({ saved: false, rev: 9, layout: { ...arranged('tab:y'), rev: 9 } });
    const { result } = renderHook(() => useNavLayout(catalog));
    await settle();
    act(() => { result.current.setLayout(arranged('tab:x')); });
    await act(async () => { jest.advanceTimersByTime(700); });
    await settle();
    expect(prefs.saveNavLayout).toHaveBeenCalledTimes(1);
    expect(result.current.layout.top[0]).toBe('tab:y');
  } finally {
    jest.useRealTimers();
  }
});

it('follows another tab of this browser when it saves a newer revision', () => {
  localStorage.setItem(key, JSON.stringify({ layout: defaultNavLayout(catalog), rev: 1, dirty: false }));
  const { result } = renderHook(() => useNavLayout(catalog));
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify({ layout: arranged('tab:y'), rev: 2, dirty: false }) }));
  });
  expect(result.current.layout.top[0]).toBe('tab:y');
});

it('keeps an edit marked unsaved when the save cannot reach the server', async () => {
  jest.useFakeTimers();
  try {
    prefs.saveNavLayout.mockResolvedValue(null);
    const { result } = renderHook(() => useNavLayout(catalog));
    await settle();
    act(() => { result.current.setLayout(arranged('tab:y')); });
    await act(async () => { jest.advanceTimersByTime(700); });
    await settle();
    expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({ dirty: true });
  } finally {
    jest.useRealTimers();
  }
});

it('shares one copy between readers and reads the server once', async () => {
  const a = renderHook(() => useNavLayout(catalog));
  const b = renderHook(() => useNavLayout(catalog));
  await settle();
  expect(prefs.readUserPreferences).toHaveBeenCalledTimes(1);
  act(() => { a.result.current.setLayout(arranged('tab:y')); });
  expect(b.result.current.layout.top[0]).toBe('tab:y');
});

it('keeps each person\'s arrangement apart on a shared browser', () => {
  localStorage.setItem(key, JSON.stringify({ layout: arranged('tab:y'), rev: 1, dirty: false }));
  const first = renderHook(() => useNavLayout(catalog));
  expect(first.result.current.layout.top[0]).toBe('tab:y');
  first.unmount();
  mockUser = { id: 'u-2' };
  const second = renderHook(() => useNavLayout(catalog));
  expect(second.result.current.layout.top[0]).toBe('group:a');
});
