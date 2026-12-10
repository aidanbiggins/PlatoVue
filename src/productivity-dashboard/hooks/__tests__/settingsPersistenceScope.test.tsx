import { act, renderHook } from '@testing-library/react';
import { DashboardProvider, useDashboard } from '../useDashboardContext';
import { DEFAULT_CONFIG } from '../../types/config';

let mockOrgId = 'org-a';
const mockSave = jest.fn();
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: mockOrgId }, canImportData: true }) }));
jest.mock('../../services/configService', () => ({ saveOrgConfig: (...args: unknown[]) => mockSave(...args) }));
jest.mock('../../services', () => ({}));
jest.mock('../../services/dbService', () => ({}));
jest.mock('../useLoadingOperations', () => ({ useLoadingOperations: () => ({}) }));
jest.mock('../useMetricsCalculation', () => ({ useMetricsCalculation: () => ({}) }));
jest.mock('../useDataLifecycle', () => ({ useDataLifecycle: () => ({}) }));
jest.mock('../useEventGeneration', () => ({ useEventGeneration: () => ({ needsEventGeneration: false }) }));
jest.mock('../useIcimsEventSynthesis', () => ({ useIcimsEventSynthesis: () => ({}) }));
jest.mock('../../contexts/AiContext', () => {
  const react = require('react');
  return { AiContext: react.createContext({ aiConfig: {}, aiEnabled: false }) };
});

beforeEach(() => { mockOrgId = 'org-a'; mockSave.mockReset().mockResolvedValue(true); });

function deferredSave() {
  let finish: (value: boolean) => void = () => {};
  mockSave.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  return (value: boolean) => finish(value);
}

it('does not change current settings when persistence is refused', async () => {
  mockSave.mockResolvedValue(false);
  const { result } = renderHook(() => useDashboard(), { wrapper: DashboardProvider });
  const previous = result.current.state.dataStore.config;
  await act(async () => {
    expect((await result.current.updateConfig({ ...DEFAULT_CONFIG, dataWindowDays: 400 })).saved).toBe(false);
  });
  expect(result.current.state.dataStore.config).toBe(previous);
});

it('does not apply an old workspace save to the newly selected workspace', async () => {
  const finish = deferredSave();
  const { result, rerender } = renderHook(() => useDashboard(), { wrapper: DashboardProvider });
  let pending: ReturnType<typeof result.current.updateConfig>;
  act(() => { pending = result.current.updateConfig({ ...DEFAULT_CONFIG, dataWindowDays: 400 }); });
  mockOrgId = 'org-b';
  rerender();
  act(() => { result.current.dispatch({ type: 'SET_CONFIG', payload: { ...DEFAULT_CONFIG, dataWindowDays: 180 } }); });
  await act(async () => { finish(true); expect((await pending!).saved).toBe(false); });
  expect(result.current.state.dataStore.config.dataWindowDays).toBe(180);
});

it('rejects stale save callbacks before making a request', async () => {
  const { result, rerender } = renderHook(() => useDashboard(), { wrapper: DashboardProvider });
  const oldSave = result.current.updateConfig;
  mockOrgId = 'org-b';
  rerender();
  await act(async () => { expect((await oldSave(DEFAULT_CONFIG)).saved).toBe(false); });
  expect(mockSave).not.toHaveBeenCalled();
});

it('does not revive an old save after switching away and back', async () => {
  const finish = deferredSave();
  const { result, rerender } = renderHook(() => useDashboard(), { wrapper: DashboardProvider });
  let pending: ReturnType<typeof result.current.updateConfig>;
  act(() => { pending = result.current.updateConfig({ ...DEFAULT_CONFIG, dataWindowDays: 400 }); });
  mockOrgId = 'org-b'; rerender();
  mockOrgId = 'org-a'; rerender();
  await act(async () => { finish(true); expect((await pending!).saved).toBe(false); });
  expect(result.current.state.dataStore.config.dataWindowDays).not.toBe(400);
});

it('prevents overlapping whole-config writes and allows retry after completion', async () => {
  const finish = deferredSave();
  const { result } = renderHook(() => useDashboard(), { wrapper: DashboardProvider });
  let first: ReturnType<typeof result.current.updateConfig>;
  act(() => { first = result.current.updateConfig({ ...DEFAULT_CONFIG, dataWindowDays: 400 }); });
  await act(async () => { expect((await result.current.updateConfig({ ...DEFAULT_CONFIG, dataWindowDays: 180 })).saved).toBe(false); });
  expect(mockSave).toHaveBeenCalledTimes(1);
  await act(async () => { finish(true); await first!; });
  await act(async () => { expect((await result.current.updateConfig({ ...DEFAULT_CONFIG, dataWindowDays: 180 })).saved).toBe(true); });
  expect(result.current.state.dataStore.config.dataWindowDays).toBe(180);
});

it('does not start a write from an unmounted provider', async () => {
  const { result, unmount } = renderHook(() => useDashboard(), { wrapper: DashboardProvider });
  const save = result.current.updateConfig;
  unmount();
  expect((await save(DEFAULT_CONFIG)).saved).toBe(false);
  expect(mockSave).not.toHaveBeenCalled();
});
