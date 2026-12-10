/**
 * GlassDrawer — the shared side-sheet shell.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { GlassDrawer } from '../overlay/GlassDrawer';
import { DRAWER_WIDTHS, OVERLAY_Z } from '../overlay/overlayConstants';
import { getBodyScrollLockCount } from '../overlay/useBodyScrollLock';

/** Let the two enter frames run so the "open" classes land. */
function flushEnter() {
  act(() => {
    jest.advanceTimersByTime(50);
  });
}

describe('GlassDrawer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('renders eyebrow, title, description, body and footer', () => {
    render(
      <GlassDrawer
        title="Req detail"
        subtitle="Evidence"
        description="Why this req is stalled"
        onClose={() => {}}
        footer={<button type="button">Save</button>}
      >
        <p>Body content</p>
      </GlassDrawer>,
    );

    expect(screen.getByText('Evidence')).toBeTruthy();
    expect(screen.getByText('Req detail')).toBeTruthy();
    expect(screen.getByText('Why this req is stalled')).toBeTruthy();
    expect(screen.getByText('Body content')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('labels the dialog with its title and marks it modal', () => {
    render(
      <GlassDrawer title="Req detail" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const labelId = dialog.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId!)!.textContent).toBe('Req detail');
  });

  it('applies the size width through the --overlay-w variable', () => {
    render(
      <GlassDrawer title="Wide" size="lg" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );

    const dialog = screen.getByRole('dialog') as HTMLElement;
    expect(dialog.style.getPropertyValue('--overlay-w')).toBe(`${DRAWER_WIDTHS.lg}px`);
    expect(dialog.className).toContain('md:w-[var(--overlay-w)]');
    // No injected <style> block any more.
    expect(dialog.querySelector('style')).toBeNull();
  });

  it('lets the legacy width prop override the size preset', () => {
    render(
      <GlassDrawer title="Custom" size="lg" width="480px" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );
    const dialog = screen.getByRole('dialog') as HTMLElement;
    expect(dialog.style.getPropertyValue('--overlay-w')).toBe('480px');
  });

  it('uses the single overlay z stack', () => {
    render(
      <GlassDrawer title="Z" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );
    expect((screen.getByRole('dialog') as HTMLElement).style.zIndex).toBe(
      String(OVERLAY_Z.panel),
    );
    expect((screen.getByTestId('overlay-backdrop') as HTMLElement).style.zIndex).toBe(
      String(OVERLAY_Z.backdrop),
    );
  });

  it('animates in: closed transform first, open transform after a frame', () => {
    render(
      <GlassDrawer open title="Animated" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('translate-x-full');
    expect(dialog.className).toContain('opacity-0');

    flushEnter();

    expect(dialog.className).toContain('translate-x-0');
    expect(dialog.className).toContain('opacity-100');
    // Shells transition transform + opacity only — never transition-all.
    expect(dialog.className).toContain('transition-[transform,opacity]');
    expect(dialog.className).not.toContain('transition-all');
  });

  it('slides from the left when side="left"', () => {
    render(
      <GlassDrawer open side="left" title="Nav" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );
    expect(screen.getByRole('dialog').className).toContain('-translate-x-full');
  });

  it('plays the exit animation before unmounting when open is controlled', () => {
    const { rerender } = render(
      <GlassDrawer open title="Exit" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );
    flushEnter();

    rerender(
      <GlassDrawer open={false} title="Exit" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );

    expect(screen.getByRole('dialog').className).toContain('translate-x-full');

    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on the close button, on the backdrop and on Escape', () => {
    const onClose = jest.fn();
    render(
      <GlassDrawer title="Closable" onClose={onClose}>
        <p>Body</p>
      </GlassDrawer>,
    );
    flushEnter();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('overlay-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('Escape closes only the topmost layer', () => {
    const closeOuter = jest.fn();
    const closeInner = jest.fn();
    render(
      <>
        <GlassDrawer title="Outer" onClose={closeOuter}>
          <p>Outer body</p>
        </GlassDrawer>
        <GlassDrawer title="Inner" onClose={closeInner}>
          <p>Inner body</p>
        </GlassDrawer>
      </>,
    );
    flushEnter();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).not.toHaveBeenCalled();
  });

  it('gives the close button a 44px touch target', () => {
    render(
      <GlassDrawer title="Touch" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.className).toContain('min-w-[44px]');
    expect(close.className).toContain('min-h-[44px]');
  });

  // ── bodyClassName ──────────────────────────────────────
  //
  // Same escape hatch GlassModal already had: a caller that needs the body to
  // stop being a `space-y-5` stack (a full-bleed table, a flex column) can say
  // so without forking the shell.

  it('keeps the standard body classes when bodyClassName is omitted', () => {
    render(
      <GlassDrawer title="Plain" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );
    const body = screen.getByText('Body').parentElement as HTMLElement;
    expect(body.className).toContain('grow');
    expect(body.className).toContain('overflow-auto');
    expect(body.className).toContain('space-y-5');
  });

  // ── Mobile viewport ────────────────────────────────────
  //
  // iOS Safari's `100vh` is the viewport with the browser chrome ignored, so a
  // `h-full` fixed sheet ran its footer under the toolbar; `100dvh` tracks the
  // visible viewport. The page behind must not scroll either.

  it('leaves floating margins inside the visible viewport with a vh fallback', () => {
    render(
      <GlassDrawer title="Viewport" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );
    const panel = screen.getByTestId('glass-drawer');
    expect(panel.className).toContain('supports-[height:100dvh]:h-[calc(100dvh-1rem)]');
    expect(panel.className).toContain('h-[calc(100vh-1rem)]');
    expect(panel.className).toContain('max-w-[calc(100vw-1rem)]');
  });

  it('pads the footer past the home indicator', () => {
    render(
      <GlassDrawer title="Footer" onClose={() => {}} footer={<button type="button">Save</button>}>
        <p>Body</p>
      </GlassDrawer>,
    );
    const footer = screen.getByRole('button', { name: 'Save' }).parentElement as HTMLElement;
    expect(footer.className).toContain('pb-[max(1rem,env(safe-area-inset-bottom))]');
    expect(footer.className).toContain('shrink-0');
  });

  it('locks and releases the page scroll behind it', () => {
    const before = getBodyScrollLockCount();
    const { unmount } = render(
      <GlassDrawer title="Locked" onClose={() => {}}>
        <p>Body</p>
      </GlassDrawer>,
    );
    expect(getBodyScrollLockCount()).toBe(before + 1);
    unmount();
    expect(getBodyScrollLockCount()).toBe(before);
  });

  it('appends bodyClassName to the scrolling body', () => {
    render(
      <GlassDrawer title="Custom" onClose={() => {}} bodyClassName="space-y-0 p-0">
        <p>Body</p>
      </GlassDrawer>,
    );
    const body = screen.getByText('Body').parentElement as HTMLElement;
    expect(body.className).toContain('space-y-0');
    expect(body.className).toContain('p-0');
    // tailwind-merge drops the classes it replaces.
    expect(body.className).not.toContain('space-y-5');
    expect(body.className).toContain('grow');
    expect(body.className).toContain('overflow-auto');
  });
});
