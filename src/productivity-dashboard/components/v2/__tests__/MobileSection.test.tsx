/**
 * MobileSection: from md up a section can keep its own header (desktopHeader),
 * which is how the Command Center's Outlook carries one name at every width.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MobileSection, useMobileFoldHeaderSlot } from '../MobileSection';

jest.mock('../../../hooks/useIsMobile', () => ({
  __esModule: true,
  useIsMobile: jest.fn(),
  default: jest.fn(),
}));

function setMobile(value: boolean) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  const mod = require('../../../hooks/useIsMobile');
  mod.useIsMobile.mockReturnValue(value);
  mod.default.mockReturnValue(value);
}

describe('MobileSection', () => {
  it('prints the title as the section header on desktop with desktopHeader', () => {
    setMobile(false);
    render(
      <MobileSection id="cc-forecast" title="Outlook" summary="2 pending offers" desktopHeader>
        <div>Forecast tiles</div>
      </MobileSection>,
    );
    expect(screen.getByText('Outlook')).toBeTruthy();
    expect(screen.getByText('Forecast tiles')).toBeTruthy();
  });

  it('prints no header on desktop without desktopHeader', () => {
    setMobile(false);
    render(
      <MobileSection id="cc-actions" title="Actions" summary="3 open">
        <div>Action rows</div>
      </MobileSection>,
    );
    expect(screen.queryByText('Actions')).toBeNull();
    expect(screen.getByText('Action rows')).toBeTruthy();
  });
});

/**
 * A panel header like CommandCenterSectionHeader: under a phone fold with the
 * same title it portals its badge and "?" onto the fold's title row and
 * leaves out its own row; anywhere else it draws its row as before.
 */
function PanelHeader({ title }: { title: string }) {
  const slot = useMobileFoldHeaderSlot(title);
  const extras = (
    <>
      <span>3 urgent</span>
      <button type="button">About {title}</button>
    </>
  );
  if (slot) return createPortal(extras, slot);
  return <div data-testid={`own-row-${title}`}><h3>{title}</h3>{extras}</div>;
}

describe('MobileSection title row', () => {
  it('lends its title row to the header inside with the same title (shareHeader)', () => {
    setMobile(true);
    render(
      <MobileSection id="cc-actions" title="Actions" shareHeader defaultOpenMobile>
        <PanelHeader title="Actions" />
        <div>Action rows</div>
      </MobileSection>,
    );
    const toggle = screen.getByRole('button', { name: /^Actions/ });
    const row = toggle.parentElement as HTMLElement;
    expect(within(row).getByText('3 urgent')).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'About Actions' })).toBeTruthy();
    expect(toggle.contains(screen.getByText('3 urgent'))).toBe(false);
    expect(screen.queryByTestId('own-row-Actions')).toBeNull();
    // Folding the section keeps the badge and "?" in view on the title row.
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(row).getByText('3 urgent')).toBeTruthy();
  });

  it('keeps the row to itself for a header under another title, and without shareHeader', () => {
    setMobile(true);
    render(
      <>
        <MobileSection id="cc-health" title="Health" shareHeader defaultOpenMobile>
          <PanelHeader title="Data health" />
        </MobileSection>
        <MobileSection id="cc-actions" title="Actions" defaultOpenMobile>
          <PanelHeader title="Actions" />
        </MobileSection>
      </>,
    );
    expect(screen.getByTestId('own-row-Data health')).toBeTruthy();
    expect(screen.getByTestId('own-row-Actions')).toBeTruthy();
  });

  it('shows headerExtra on the title row before the section has ever been opened', () => {
    setMobile(true);
    render(
      <MobileSection id="cc-actions" title="Actions" summary="3 open" headerExtra={<span>3 urgent</span>}>
        <div>Action rows</div>
      </MobileSection>,
    );
    const toggle = screen.getByRole('button', { name: /^Actions/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(toggle.parentElement as HTMLElement).getByText('3 urgent')).toBeTruthy();
    expect(screen.queryByText('Action rows')).toBeNull();
  });

  it('changes nothing from md up: no fold, no extras, the header draws its own row', () => {
    setMobile(false);
    render(
      <MobileSection id="cc-actions" title="Actions" shareHeader headerExtra={<span>Extra</span>}>
        <PanelHeader title="Actions" />
      </MobileSection>,
    );
    expect(screen.getByTestId('own-row-Actions')).toBeTruthy();
    expect(screen.queryByText('Extra')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions/ })).toBeNull();
  });
});
