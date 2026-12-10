/**
 * GlassModal + ConfirmDialog — the shared centered shells.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { GlassModal } from '../overlay/GlassModal';
import { ConfirmDialog } from '../overlay/ConfirmDialog';
import { MODAL_WIDTHS, OVERLAY_Z } from '../overlay/overlayConstants';

function flushEnter() {
  act(() => {
    jest.advanceTimersByTime(50);
  });
}

describe('GlassModal', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    document.body.style.overflow = '';
  });

  it('renders eyebrow, title, description, body and footer', () => {
    render(
      <GlassModal
        title="Clear data"
        subtitle="Danger"
        description="This cannot be undone"
        onClose={() => {}}
        footer={<button type="button">Confirm</button>}
      >
        <p>Body content</p>
      </GlassModal>,
    );

    expect(screen.getByText('Danger')).toBeTruthy();
    expect(screen.getByText('Clear data')).toBeTruthy();
    expect(screen.getByText('This cannot be undone')).toBeTruthy();
    expect(screen.getByText('Body content')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeTruthy();
  });

  it('labels the dialog with its title and marks it modal', () => {
    render(
      <GlassModal title="Clear data" onClose={() => {}}>
        <p>Body</p>
      </GlassModal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const labelId = dialog.getAttribute('aria-labelledby')!;
    expect(document.getElementById(labelId)!.textContent).toBe('Clear data');
  });

  it('applies the size width through the --overlay-w variable', () => {
    render(
      <GlassModal title="Wide" size="lg" onClose={() => {}}>
        <p>Body</p>
      </GlassModal>,
    );
    const dialog = screen.getByRole('dialog') as HTMLElement;
    expect(dialog.style.getPropertyValue('--overlay-w')).toBe(`${MODAL_WIDTHS.lg}px`);
    expect(dialog.className).toContain('max-w-[calc(100vw-2rem)]');
    expect(dialog.className).toContain('max-h-[90vh]');
  });

  // iOS Safari's `vh` ignores the browser chrome, so a tall modal's footer ends
  // up under the toolbar. `dvh` tracks the visible viewport; `vh` is the
  // fallback for browsers that do not know the unit.
  it('caps its height against the visible viewport with a vh fallback', () => {
    render(
      <GlassModal title="Tall" onClose={() => {}}>
        <p>Body</p>
      </GlassModal>,
    );
    const dialog = screen.getByRole('dialog') as HTMLElement;
    expect(dialog.className).toContain('supports-[height:100dvh]:max-h-[90dvh]');
    expect(dialog.className).toContain('max-h-[90vh]');
  });

  it('pads the footer past the home indicator', () => {
    render(
      <GlassModal title="Footer" onClose={() => {}} footer={<button type="button">Save</button>}>
        <p>Body</p>
      </GlassModal>,
    );
    const footer = screen.getByRole('button', { name: 'Save' }).parentElement as HTMLElement;
    expect(footer.className).toContain('pb-[max(1rem,env(safe-area-inset-bottom))]');
    expect(footer.className).toContain('shrink-0');
  });

  it('uses the single overlay z stack', () => {
    render(
      <GlassModal title="Z" onClose={() => {}}>
        <p>Body</p>
      </GlassModal>,
    );
    expect((screen.getByTestId('overlay-backdrop') as HTMLElement).style.zIndex).toBe(
      String(OVERLAY_Z.backdrop),
    );
  });

  it('aligns to the top when align="top"', () => {
    const { rerender } = render(
      <GlassModal title="Doc" onClose={() => {}}>
        <p>Body</p>
      </GlassModal>,
    );
    expect(screen.getByRole('dialog').parentElement!.className).toContain('items-center');

    rerender(
      <GlassModal title="Doc" align="top" onClose={() => {}}>
        <p>Body</p>
      </GlassModal>,
    );
    expect(screen.getByRole('dialog').parentElement!.className).toContain('items-start');
  });

  it('animates in: scaled + transparent first, settled after a frame', () => {
    render(
      <GlassModal open title="Animated" onClose={() => {}}>
        <p>Body</p>
      </GlassModal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('scale-[0.98]');
    expect(dialog.className).toContain('opacity-0');

    flushEnter();

    expect(dialog.className).toContain('scale-100');
    expect(dialog.className).toContain('opacity-100');
    expect(dialog.className).toContain('transition-[transform,opacity]');
    expect(dialog.className).not.toContain('transition-all');
  });

  it('closes on the close button, on the backdrop, on the surround and on Escape', () => {
    const onClose = jest.fn();
    render(
      <GlassModal title="Closable" onClose={onClose}>
        <p>Body</p>
      </GlassModal>,
    );
    flushEnter();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('overlay-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(2);

    // Clicking the padding around the panel closes; clicking the panel does not.
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(3);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it('hides the close button when hideClose is set', () => {
    render(
      <GlassModal title="No close" hideClose onClose={() => {}}>
        <p>Body</p>
      </GlassModal>,
    );
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  describe('body scroll lock', () => {
    it('locks while open and restores on unmount', () => {
      const { unmount } = render(
        <GlassModal title="Locked" onClose={() => {}}>
          <p>Body</p>
        </GlassModal>,
      );
      expect(document.body.style.overflow).toBe('hidden');

      unmount();
      expect(document.body.style.overflow).toBe('');
    });

    it('refcounts across stacked modals', () => {
      const Stack = ({ inner }: { inner: boolean }) => (
        <>
          <GlassModal title="Outer" onClose={() => {}}>
            <p>Outer body</p>
          </GlassModal>
          {inner && (
            <GlassModal title="Inner" onClose={() => {}}>
              <p>Inner body</p>
            </GlassModal>
          )}
        </>
      );

      const { rerender, unmount } = render(<Stack inner />);
      expect(document.body.style.overflow).toBe('hidden');

      // Inner closes: the outer modal still holds the lock.
      rerender(<Stack inner={false} />);
      expect(document.body.style.overflow).toBe('hidden');

      unmount();
      expect(document.body.style.overflow).toBe('');
    });
  });
});

describe('ConfirmDialog', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    document.body.style.overflow = '';
  });

  it('renders the title, body and both actions', () => {
    render(
      <ConfirmDialog
        title="Delete organization?"
        confirmLabel="Delete"
        onConfirm={() => {}}
        onCancel={() => {}}
      >
        Everything goes away.
      </ConfirmDialog>,
    );

    expect(screen.getByText('Delete organization?')).toBeTruthy();
    expect(screen.getByText('Everything goes away.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('uses the destructive button for the danger tone', () => {
    const { rerender } = render(
      <ConfirmDialog
        title="Go on?"
        confirmLabel="Continue"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Continue' }).className).toContain(
      'brand-action',
    );

    rerender(
      <ConfirmDialog
        title="Go on?"
        confirmLabel="Continue"
        tone="danger"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    const confirm = screen.getByRole('button', { name: 'Continue' });
    expect(confirm.className).toContain('bg-destructive');
    expect(confirm.className).not.toContain('bg-primary ');
  });

  it('fires the handlers', () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    render(
      <ConfirmDialog
        title="Go on?"
        confirmLabel="Continue"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('disables both actions and ignores Escape while busy', () => {
    const onCancel = jest.fn();
    render(
      <ConfirmDialog
        title="Working"
        confirmLabel="Continue"
        busy
        onConfirm={() => {}}
        onCancel={onCancel}
      />,
    );
    flushEnter();

    expect(
      (screen.getByRole('button', { name: /Continue/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
  });
});
