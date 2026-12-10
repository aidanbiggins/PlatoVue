import { act, renderHook } from '@testing-library/react';
import { useIsMobile } from '../useIsMobile';

const originalMatchMedia = window.matchMedia;
afterEach(() => { window.matchMedia = originalMatchMedia; });

it('uses the CSS viewport when Safari innerWidth includes the scrollbar', () => {
  window.matchMedia = jest.fn().mockReturnValue({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() });
  const { result } = renderHook(() => useIsMobile());
  expect(result.current).toBe(true);
  expect(window.matchMedia).toHaveBeenCalledWith('(max-width: 767.98px)');
});

it('responds to media changes and releases the subscription on unmount', () => {
  const media = { matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() };
  window.matchMedia = jest.fn().mockReturnValue(media);
  const { result, unmount } = renderHook(() => useIsMobile());
  expect(result.current).toBe(false);
  const listener = media.addEventListener.mock.calls[0][1];
  act(() => { media.matches = true; listener(); });
  expect(result.current).toBe(true);
  unmount();
  expect(media.removeEventListener).toHaveBeenCalledWith('change', listener);
});

it('falls back safely in environments without matchMedia', () => {
  window.matchMedia = undefined as unknown as typeof window.matchMedia;
  const { result } = renderHook(() => useIsMobile(window.innerWidth + 1));
  expect(result.current).toBe(true);
});
