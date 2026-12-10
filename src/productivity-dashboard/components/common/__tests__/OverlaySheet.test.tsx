/**
 * On a phone GlassDrawer and GlassModal rise from the bottom as sheets: a
 * grabber and a compact pinned title, the eyebrow and description scrolling
 * with the content, footer actions in one row, pulled down to dismiss (only
 * when the content under the finger is at its top), refused closes spring
 * back, and the sheet sits on the on-screen keyboard. Tablets and desktops
 * keep the side panel and centred modal.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { GlassDrawer } from '../overlay/GlassDrawer';
import { GlassModal } from '../overlay/GlassModal';
import { ConfirmDialog } from '../overlay/ConfirmDialog';
import { SHEET_MEDIA_QUERY } from '../overlay/useSheetMode';

let phone = true;
const originalMatchMedia = window.matchMedia;

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: query === SHEET_MEDIA_QUERY ? phone : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterAll(() => { window.matchMedia = originalMatchMedia; });
beforeEach(() => { phone = true; });

const sheet = () => screen.getByRole('dialog') as HTMLElement;
const touch = (y: number) => ({ touches: [{ clientX: 100, clientY: y }] });

function drag(from: HTMLElement, distance: number) {
  fireEvent.touchStart(from, touch(100));
  fireEvent.touchMove(from, touch(100 + distance / 2));
  fireEvent.touchMove(from, touch(100 + distance));
  fireEvent.touchEnd(from, { touches: [] });
}

async function nextFrame() {
  await act(async () => { await new Promise(resolve => requestAnimationFrame(() => resolve(null))); });
}

it('opens a drawer as a bottom sheet with a grabber and a compact pinned title', () => {
  render(
    <GlassDrawer open title="Hires" subtitle="107 hired" description="Dated by the hire date." onClose={() => {}}
      footer={<><button type="button" className="w-full">Export</button><button type="button" className="w-full">Open</button></>}>
      <p>Rows</p>
    </GlassDrawer>,
  );
  const dialog = sheet();
  expect(dialog.getAttribute('data-sheet')).toBe('');
  expect(dialog.className).toContain('bottom-0');
  expect(dialog.className).toContain('rounded-t-3xl');
  expect(dialog.className).toContain('supports-[height:100dvh]:max-h-[92dvh]');
  // The fixed shell clips rather than hides: code cannot scroll the title and close button away.
  expect(dialog.className).toContain('overflow-clip');
  const header = dialog.querySelector('header') as HTMLElement;
  expect(header.textContent).toContain('Hires');
  // Eyebrow and description scroll with the content instead of being pinned.
  expect(header.textContent).not.toContain('107 hired');
  expect(header.textContent).not.toContain('Dated by');
  const body = screen.getByRole('group', { name: 'Hires content' });
  expect(body.textContent).toContain('107 hired');
  expect(body.textContent).toContain('Dated by the hire date.');
  // The description still describes the dialog.
  const describedBy = dialog.getAttribute('aria-describedby') as string;
  expect(document.getElementById(describedBy)?.textContent).toBe('Dated by the hire date.');
  // One footer row: the actions share it.
  const footer = dialog.querySelector('.glass-drawer-footer') as HTMLElement;
  expect(footer.className).toContain('flex-row');
  expect(footer.className).toContain('[&>button]:flex-[1_1_auto]');
  expect(footer.className).not.toContain('flex-col');
});

it('keeps the side panel and centred modal off phones', () => {
  phone = false;
  const { unmount } = render(<GlassDrawer open title="Hires" description="Why" onClose={() => {}}><p>Rows</p></GlassDrawer>);
  expect(sheet().getAttribute('data-sheet')).toBeNull();
  expect(sheet().className).toContain('top-2');
  expect((sheet().querySelector('header') as HTMLElement).textContent).toContain('Why');
  unmount();
  render(<GlassModal open title="Brief" onClose={() => {}}><p>Body</p></GlassModal>);
  expect(sheet().getAttribute('data-sheet')).toBeNull();
  expect(sheet().className).toContain('max-h-[90vh]');
});

it('leaves the left-hand nav sheet a side sheet on a phone', () => {
  render(<GlassDrawer open side="left" title="Navigation" onClose={() => {}}><p>Links</p></GlassDrawer>);
  expect(sheet().getAttribute('data-sheet')).toBeNull();
  expect(sheet().className).toContain('left-2');
});

it('dismisses when pulled down from the header', async () => {
  const onClose = jest.fn();
  render(<GlassDrawer open title="Hires" onClose={onClose}><p>Rows</p></GlassDrawer>);
  drag(sheet().querySelector('header') as HTMLElement, 300);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('springs back from a short, slow pull', async () => {
  const onClose = jest.fn();
  render(<GlassDrawer open title="Hires" onClose={onClose}><p>Rows</p></GlassDrawer>);
  const dialog = sheet();
  jest.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({ height: 600 } as DOMRect);
  drag(dialog.querySelector('header') as HTMLElement, 12);
  expect(onClose).not.toHaveBeenCalled();
  expect(dialog.style.transform).toBe('');
});

it('scrolls the content instead of dragging when the list under the finger is not at its top', () => {
  const onClose = jest.fn();
  render(<GlassDrawer open title="Hires" onClose={onClose}><p>Rows</p></GlassDrawer>);
  const body = screen.getByRole('group', { name: 'Hires content' });
  body.style.overflowY = 'auto';
  Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 2000 });
  Object.defineProperty(body, 'clientHeight', { configurable: true, value: 400 });
  body.scrollTop = 120;
  drag(screen.getByText('Rows'), 300);
  expect(onClose).not.toHaveBeenCalled();
  body.scrollTop = 0;
  drag(screen.getByText('Rows'), 300);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('goes back up when the close is refused', async () => {
  // An editor whose onClose asks first stays open.
  render(<GlassModal open title="Goals" onClose={() => {}}><p>Fields</p></GlassModal>);
  const dialog = sheet();
  drag(dialog.querySelector('header') as HTMLElement, 300);
  expect(dialog.style.transform).toContain('300px');
  await nextFrame();
  expect(dialog.style.transform).toBe('');
});

it('does not drag away a confirmation that is busy', () => {
  const onCancel = jest.fn();
  render(<ConfirmDialog open busy title="Clearing" confirmLabel="Clear" onConfirm={() => {}} onCancel={onCancel} />);
  drag(sheet().querySelector('header') as HTMLElement, 300);
  expect(onCancel).not.toHaveBeenCalled();
  expect(sheet().style.transform).toBe('');
});

it('puts an editor on the whole screen', () => {
  render(<GlassModal open fullScreenOnPhone title="Goals" onClose={() => {}}><p>Fields</p></GlassModal>);
  expect(sheet().getAttribute('data-sheet')).toBe('full');
  expect(sheet().className).not.toContain('max-h-[92vh]');
});

it('sits on the on-screen keyboard and fits what is left', () => {
  const listeners: Array<() => void> = [];
  const viewport = {
    height: 360, offsetTop: 0,
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
    removeEventListener: () => {},
  };
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 760 });
  try {
    render(
      <GlassModal open fullScreenOnPhone title="Goals" onClose={() => {}} footer={<button type="button">Save</button>}>
        <input aria-label="Goal" />
      </GlassModal>,
    );
    expect(sheet().style.bottom).toBe('400px');
    expect(sheet().style.height).toBe('calc(360px - 0.5rem)');
    // The editor's footer steps aside while typing.
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    viewport.height = 760;
    act(() => listeners.forEach(fn => fn()));
    expect(sheet().style.bottom).toBe('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  } finally {
    if (original) Object.defineProperty(window, 'visualViewport', original);
    else delete (window as { visualViewport?: unknown }).visualViewport;
  }
});
