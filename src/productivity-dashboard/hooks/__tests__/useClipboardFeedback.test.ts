import { act, renderHook } from '@testing-library/react';
import { useClipboardFeedback } from '../useClipboardFeedback';

const writeText = jest.fn();
beforeEach(() => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

it('reports success only after the clipboard write finishes', async () => {
  let finish: () => void = () => {};
  writeText.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const { result } = renderHook(() => useClipboardFeedback());
  let pending: Promise<boolean>;
  act(() => { pending = result.current.copy('Test text'); });
  expect(result.current.copied).toBe(false);
  await act(async () => { finish(); await pending; });
  expect(result.current.copied).toBe(true);
});

it('shows a useful fallback instead of an unhandled rejection', async () => {
  writeText.mockRejectedValue(new Error('Not allowed'));
  const { result } = renderHook(() => useClipboardFeedback());
  await act(async () => { expect(await result.current.copy('Test text')).toBe(false); });
  expect(result.current.copied).toBe(false);
  expect(result.current.error).toContain('copy it manually');
});

it('handles browsers without clipboard support', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  const { result } = renderHook(() => useClipboardFeedback());
  await act(async () => { await result.current.copy('Test text'); });
  expect(result.current.error).toBeTruthy();
});

it('does not label new content copied when an old write finishes', async () => {
  let finish: () => void = () => {};
  writeText.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const { result, rerender } = renderHook(({ content }) => useClipboardFeedback(content), { initialProps: { content: 'First' } });
  let pending: Promise<boolean>;
  act(() => { pending = result.current.copy('First'); });
  rerender({ content: 'Second' });
  await act(async () => { finish(); await pending; });
  expect(result.current.copied).toBe(false);
});
