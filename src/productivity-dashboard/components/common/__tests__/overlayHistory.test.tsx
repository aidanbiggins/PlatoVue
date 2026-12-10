/**
 * Overlay history: an open overlay holds one history step, so Back (Android
 * Back, the iOS swipe, the browser's Back) closes the top overlay before it
 * leaves the page; closing any other way takes the step back out; a route
 * change from on top of an overlay takes its step instead of stacking above
 * it; and a router call made while our own Back is in flight waits for it.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GlassModal } from '../overlay/GlassModal';
import { GlassDrawer } from '../overlay/GlassDrawer';
import { getOverlayHistoryDepth, isOverlayHistoryIdle } from '../overlay/overlayHistory';

const MARK = '__pvOverlay';
const mark = () => (window.history.state as Record<string, unknown> | null)?.[MARK] ?? null;

/**
 * Let jsdom finish a traversal (it fires popstate from a task). Waits on the
 * module's own in-flight traversals rather than a fixed delay, which lost the
 * race under a loaded parallel run.
 */
async function settle() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  await waitFor(() => expect(isOverlayHistoryIdle()).toBe(true));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

function Harness({ initial = true }: { initial?: boolean }) {
  const [drawer, setDrawer] = React.useState(initial);
  const [confirm, setConfirm] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setDrawer(true)}>Open drawer</button>
      <GlassDrawer open={drawer} title="Evidence" onClose={() => setDrawer(false)}>
        <button type="button" onClick={() => setConfirm(true)}>Ask</button>
      </GlassDrawer>
      <GlassModal open={confirm} title="Sure?" size="sm" onClose={() => setConfirm(false)}>
        <p>Body</p>
      </GlassModal>
    </>
  );
}

beforeEach(async () => {
  // Start every test on a plain page entry with a router-like state.
  window.history.replaceState({ idx: 0, key: 'base' }, '');
  await settle();
});

it('adds one step when an overlay opens and takes it back out when it closes', async () => {
  const before = window.history.length;
  render(<Harness />);
  expect(getOverlayHistoryDepth()).toBe(1);
  expect(window.history.length).toBe(before + 1);
  expect(mark()).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await settle();
  expect(getOverlayHistoryDepth()).toBe(0);
  await waitFor(() => expect(mark()).toBeNull());
  expect((window.history.state as { key?: string }).key).toBe('base');
});

it('closes the top overlay on Back and leaves the one under it open', async () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect(getOverlayHistoryDepth()).toBe(2);
  await act(async () => { window.history.back(); });
  await settle();
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sure?' })).toBeNull());
  expect(screen.getByRole('dialog', { name: 'Evidence' })).toBeTruthy();
  expect(getOverlayHistoryDepth()).toBe(1);

  await act(async () => { window.history.back(); });
  await settle();
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Evidence' })).toBeNull());
  expect(getOverlayHistoryDepth()).toBe(0);
  expect(mark()).toBeNull();
});

it('keeps the router from hearing the steps it spends on overlays', async () => {
  const routerHeard = jest.fn();
  window.addEventListener('popstate', routerHeard);
  try {
    render(<Harness />);
    await act(async () => { window.history.back(); });
    await settle();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Evidence' })).toBeNull());
    await settle();
    expect(routerHeard).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('popstate', routerHeard);
  }
});

it('lets a route change take the overlay\'s step instead of stacking above it', async () => {
  render(<Harness />);
  // What React Router does for <Link> / navigate().
  act(() => { window.history.pushState({ idx: 1, key: 'next' }, '', '/next'); });
  expect(window.location.pathname).toBe('/next');
  expect(mark()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await settle();
  // Nothing to undo: closing does not walk back off the new screen.
  expect(window.location.pathname).toBe('/next');
  // And one Back reaches the page the overlay was opened on, not an orphan step.
  await act(async () => { window.history.back(); });
  await settle();
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  expect(mark()).toBeNull();
  expect((window.history.state as { key?: string }).key).toBe('base');
});

it('holds a navigation made while its own Back is in flight until that Back lands', async () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  // The close has started a traversal; an evidence action navigates now.
  act(() => { window.history.pushState({ idx: 1, key: 'action' }, '', '/action'); });
  await settle();
  await settle();
  expect(window.location.pathname).toBe('/action');
  expect((window.history.state as { key?: string }).key).toBe('action');
  window.history.replaceState({ idx: 0, key: 'base' }, '', '/');
});

it('keeps an overlay\'s step when the router rewrites the URL in place', async () => {
  render(<Harness />);
  act(() => { window.history.replaceState({ idx: 0, key: 'filtered' }, '', '/?bu=sales'); });
  expect(mark()).not.toBeNull();
  await act(async () => { window.history.back(); });
  await settle();
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Evidence' })).toBeNull());
  await settle();
  // The page keeps the filter it got while the sheet was open.
  expect(window.location.search).toBe('?bu=sales');
  window.history.replaceState({ idx: 0, key: 'base' }, '', '/');
});

describe('steps no overlay owns any more', () => {
  /** A previous screen, then the page the test runs on. */
  async function twoScreens() {
    window.history.replaceState({ idx: 0, key: 'prev' }, '', '/prev');
    window.history.pushState({ idx: 1, key: 'base' }, '', '/');
    await settle();
  }
  afterEach(() => { window.history.replaceState({ idx: 0, key: 'base' }, '', '/'); });

  it('skips the step Back left in the forward list, so Forward and the next Back are not dead presses', async () => {
    await twoScreens();
    const routerHeard = jest.fn();
    render(<Harness />);
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Evidence' })).toBeNull());
    await settle();
    expect(window.location.pathname).toBe('/');
    window.addEventListener('popstate', routerHeard);
    try {
      // Forward lands on the closed overlay's step: there is nothing beyond
      // it, so the page stays where it is and the router hears nothing.
      await act(async () => { window.history.forward(); });
      await settle();
      expect(window.location.pathname).toBe('/');
      expect(routerHeard).not.toHaveBeenCalled();
      // One Back reaches the previous screen.
      await act(async () => { window.history.back(); });
      await waitFor(() => expect(window.location.pathname).toBe('/prev'));
      await settle();
      expect(routerHeard).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      window.removeEventListener('popstate', routerHeard);
    }
  });

  it('after a reload with an overlay open, the first Back reaches the previous screen', async () => {
    await twoScreens();
    // What the reloaded page finds: its entry is the old overlay's step.
    window.history.pushState({ idx: 1, key: 'base', [MARK]: 'overlay-oldload-1' }, '');
    await settle();
    const routerHeard = jest.fn();
    window.addEventListener('popstate', routerHeard);
    try {
      await act(async () => { window.history.back(); });
      await waitFor(() => expect(window.location.pathname).toBe('/prev'));
      await settle();
      expect(routerHeard).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('popstate', routerHeard);
    }
  });

  it('gives a reloaded page\'s first overlay its own step, so Back still closes it', async () => {
    await twoScreens();
    window.history.pushState({ idx: 1, key: 'base', [MARK]: 'overlay-1' }, '');
    await settle();
    render(<Harness />);
    expect(mark()).not.toBe('overlay-1');
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Evidence' })).toBeNull());
    await settle();
    expect(window.location.pathname).toBe('/');
  });
});
