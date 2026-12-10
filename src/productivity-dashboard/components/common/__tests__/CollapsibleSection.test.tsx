/**
 * CollapsibleSection — the wrapper the mobile wave puts around secondary
 * panels so a phone screen is not eight panels of scrolling.
 */

import React from 'react';
import { createPortal } from 'react-dom';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { CollapsibleSection } from '../CollapsibleSection';

/** Resize the jsdom window and let `useIsMobile`'s listener run. */
function setViewport(width: number) {
  act(() => {
    (window as unknown as { innerWidth: number }).innerWidth = width;
    window.dispatchEvent(new Event('resize'));
  });
}

function renderSection(props: Partial<React.ComponentProps<typeof CollapsibleSection>> = {}) {
  return render(
    <CollapsibleSection id="stalled" title="Stalled reqs" {...props}>
      <p>Panel body</p>
    </CollapsibleSection>
  );
}

describe('CollapsibleSection', () => {
  const originalWidth = window.innerWidth;

  afterEach(() => {
    (window as unknown as { innerWidth: number }).innerWidth = originalWidth;
  });

  // ── Defaults per breakpoint ────────────────────────────

  it('is open on desktop by default', () => {
    setViewport(1280);
    renderSection();
    expect(screen.getByRole('button', { name: /stalled reqs/i }).getAttribute('aria-expanded')).toBe(
      'true'
    );
    expect((screen.getByText('Panel body').closest('[role="region"]') as HTMLElement).hidden).toBe(
      false
    );
  });

  it('is collapsed on a phone by default', () => {
    setViewport(1280);
    const { rerender } = renderSection();
    setViewport(390);
    rerender(
      <CollapsibleSection id="stalled" title="Stalled reqs">
        <p>Panel body</p>
      </CollapsibleSection>
    );
    const region = screen.getByText('Panel body').closest('[role="region"]') as HTMLElement;
    expect(region.hidden).toBe(true);
    expect(screen.getByRole('button', { name: /stalled reqs/i }).getAttribute('aria-expanded')).toBe(
      'false'
    );
  });

  it('honours explicit per-breakpoint defaults', () => {
    setViewport(1280);
    renderSection({ defaultOpenDesktop: false });
    expect(screen.getByRole('button', { name: /stalled reqs/i }).getAttribute('aria-expanded')).toBe(
      'false'
    );
  });

  // ── Toggling ───────────────────────────────────────────

  it('toggles on click', () => {
    setViewport(1280);
    renderSection();
    const header = screen.getByRole('button', { name: /stalled reqs/i });
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
  });

  it("keeps the reader's choice when the viewport changes", () => {
    setViewport(1280);
    const { rerender } = renderSection();
    const header = screen.getByRole('button', { name: /stalled reqs/i });
    fireEvent.click(header); // reader closes it on desktop
    setViewport(390);
    rerender(
      <CollapsibleSection id="stalled" title="Stalled reqs">
        <p>Panel body</p>
      </CollapsibleSection>
    );
    setViewport(1280);
    // The desktop default must not reopen it behind the reader's back.
    expect(header.getAttribute('aria-expanded')).toBe('false');
  });

  // ── Summary ────────────────────────────────────────────

  it('shows the summary only while collapsed', () => {
    setViewport(1280);
    renderSection({ summary: '12 reqs' });
    expect(screen.queryByText('12 reqs')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /stalled reqs/i }));
    expect(screen.getByText('12 reqs')).toBeTruthy();
  });

  // ── Lazy ───────────────────────────────────────────────

  it('does not mount children until first open when lazy', () => {
    setViewport(1280);
    render(
      <CollapsibleSection id="lazy" title="Heavy" lazy defaultOpenDesktop={false}>
        <p>Expensive table</p>
      </CollapsibleSection>
    );
    expect(screen.queryByText('Expensive table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /heavy/i }));
    expect(screen.getByText('Expensive table')).toBeTruthy();
  });

  it('keeps lazy children mounted after they have been opened once', () => {
    setViewport(1280);
    render(
      <CollapsibleSection id="lazy" title="Heavy" lazy>
        <p>Expensive table</p>
      </CollapsibleSection>
    );
    const header = screen.getByRole('button', { name: /heavy/i });
    fireEvent.click(header);
    // Collapsed but still in the DOM, so reopening costs nothing.
    expect(screen.getByText('Expensive table')).toBeTruthy();
  });

  // ── Contract ───────────────────────────────────────────

  it('wires aria-controls to the region and gives the header a 44px target', () => {
    setViewport(1280);
    renderSection();
    const header = screen.getByRole('button', { name: /stalled reqs/i });
    expect(header.getAttribute('aria-controls')).toBe('stalled');
    expect(document.getElementById('stalled')?.getAttribute('aria-labelledby')).toBe(
      'stalled-header'
    );
    expect(header.className).toContain('min-h-[44px]');
    expect(header.className).toContain('focus-visible:ring-2');
    expect(header.className).not.toContain('transition-all');
  });

  it('titles the section with LabelTitle, not a raw heading', () => {
    setViewport(1280);
    renderSection();
    const heading = screen.getByRole('heading', { name: 'Stalled reqs' });
    expect(heading.tagName).toBe('H3');
    expect(heading.className).toContain('text-sm');
  });

  it('rotates the chevron when open', () => {
    setViewport(1280);
    const { container } = renderSection();
    const chevron = container.querySelector('svg') as SVGElement;
    expect(chevron.getAttribute('class')).toContain('rotate-180');
    fireEvent.click(screen.getByRole('button', { name: /stalled reqs/i }));
    expect(chevron.getAttribute('class')).not.toContain('rotate-180');
  });

  // ── Title row extras ───────────────────────────────────

  it('without extras the toggle is the whole title row, as before', () => {
    setViewport(390);
    const { container } = renderSection({ summary: '12 reqs' });
    const header = screen.getByRole('button', { name: /stalled reqs/i });
    expect(container.firstElementChild?.firstElementChild).toBe(header);
    expect(header.className).toContain('w-full');
    expect(header.querySelector('svg')).not.toBeNull();
  });

  it('puts headerExtra on the title row, outside the toggle, open or closed', () => {
    setViewport(390);
    const onHelp = jest.fn();
    renderSection({
      summary: '12 reqs',
      headerExtra: <button type="button" onClick={onHelp}>About stalled reqs</button>,
    });
    const header = screen.getByRole('button', { name: /^stalled reqs/i, expanded: false });
    const help = screen.getByRole('button', { name: 'About stalled reqs' });
    expect(header.contains(help)).toBe(false);
    expect(header.parentElement?.contains(help)).toBe(true);
    // The "?" is its own control: pressing it leaves the section as it was.
    fireEvent.click(help);
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'About stalled reqs' })).toBe(help);
    // The toggle still names and controls the region, with a 44px row.
    expect(header.getAttribute('aria-controls')).toBe('stalled');
    expect(document.getElementById('stalled')?.getAttribute('aria-labelledby')).toBe('stalled-header');
    expect(header.parentElement?.className).toContain('min-h-[44px]');
    expect(header.className).toContain('after:inset-0');
  });

  it('hands headerSlotRef an element on the title row for content portalled from inside', () => {
    setViewport(390);
    function Inner() {
      const [slot, setSlot] = React.useState<HTMLElement | null>(null);
      return (
        <CollapsibleSection id="stalled" title="Stalled reqs" defaultOpenMobile headerSlotRef={setSlot}>
          <p>Panel body</p>
          {slot && createPortal(<span>3 urgent</span>, slot)}
        </CollapsibleSection>
      );
    }
    render(<Inner />);
    const header = screen.getByRole('button', { name: /stalled reqs/i });
    const row = header.parentElement as HTMLElement;
    expect(within(row).getByText('3 urgent')).toBeTruthy();
    expect(header.contains(screen.getByText('3 urgent'))).toBe(false);
    expect(within(document.getElementById('stalled') as HTMLElement).queryByText('3 urgent')).toBeNull();
  });
});
