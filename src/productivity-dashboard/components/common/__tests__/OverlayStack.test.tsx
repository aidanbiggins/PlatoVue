import React from 'react';
import { render, screen } from '@testing-library/react';
import { GlassDrawer } from '../overlay/GlassDrawer';
import { GlassModal } from '../overlay/GlassModal';
import { getOverlayPopoverZ } from '../overlay/useOverlayLayer';

it.each([GlassDrawer, GlassModal])('marks only the mounted body portal as an application-blur boundary', Shell => {
  const view = render(<Shell title="Review" onClose={() => {}}>Content</Shell>);
  const portal = document.querySelector('body > [data-overlay-root]');
  expect(portal).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Review content' }).getAttribute('tabindex')).toBe('0');
  expect(view.container.contains(portal)).toBe(false);
  view.unmount();
  expect(document.querySelector('body > [data-overlay-root]')).toBeNull();
});

describe('overlay stack', () => {
  it('places a nested backdrop above the parent panel and pickers above both', () => {
    const parent = render(<GlassDrawer title="Evidence" onClose={() => {}}>Evidence</GlassDrawer>);
    const firstPanel = Number(screen.getByRole('dialog').style.zIndex);
    const child = render(<GlassModal title="Confirm" onClose={() => {}}>Confirm</GlassModal>);
    const backdrops = screen.getAllByTestId('overlay-backdrop');
    const childPanel = Number(screen.getByRole('dialog', { name: 'Confirm' }).parentElement!.style.zIndex);
    expect(Number(backdrops[1].style.zIndex)).toBeGreaterThan(firstPanel);
    expect(childPanel).toBeGreaterThan(Number(backdrops[1].style.zIndex));
    expect(getOverlayPopoverZ()).toBeGreaterThan(childPanel);
    child.unmount();
    expect(getOverlayPopoverZ()).toBe(firstPanel + 1);
    parent.unmount();
  });

  it('keeps descriptions associated and complete titles available', () => {
    render(<GlassDrawer title="A deliberately long explanation title that should wrap rather than disappear"
      description="Review the evidence before making a decision." onClose={() => {}}>Body</GlassDrawer>);
    const dialog = screen.getByRole('dialog');
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent)
      .toBe('Review the evidence before making a decision.');
    expect(screen.getByRole('heading', { level: 2 }).className).not.toContain('truncate');
  });
});
