/**
 * PageMoreMenu items: a tool's caveat rides in the menu as a muted second
 * line that a screen reader hears as the item's description, never as part
 * of its name.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PageMoreMenu } from '../PageMoreMenu';

const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

const describedText = (element: HTMLElement) => {
  const ids = element.getAttribute('aria-describedby');
  return ids ? ids.split(' ').map(id => document.getElementById(id)?.textContent ?? '').join(' ') : null;
};

const labelledText = (element: HTMLElement) => {
  const ids = element.getAttribute('aria-labelledby');
  return ids ? ids.split(' ').map(id => document.getElementById(id)?.textContent ?? '').join(' ') : element.textContent;
};

describe('PageMoreMenu item hints', () => {
  test('a hint is a second line, read as the description while the name stays the label', () => {
    render(
      <PageMoreMenu
        items={[
          { label: 'Export CSV', hint: 'Counts only roles in your filters', onSelect: jest.fn() },
          { label: 'Copy link', onSelect: jest.fn() },
        ]}
      />,
    );
    const menu = openMenu();
    const hinted = within(menu).getByRole('menuitem', { name: 'Export CSV' });
    expect(labelledText(hinted)).toBe('Export CSV');
    expect(describedText(hinted)).toBe('Counts only roles in your filters');
    // Both lines are on screen, the hint muted.
    expect(within(hinted).getByText('Counts only roles in your filters').className).toContain('text-muted-foreground');
    expect(within(hinted).getByText('Export CSV')).toBeTruthy();
  });

  test('an item without a hint is unchanged: one line, no description', () => {
    render(<PageMoreMenu items={[{ label: 'Copy link', onSelect: jest.fn() }]} />);
    const plain = within(openMenu()).getByRole('menuitem', { name: 'Copy link' });
    expect(plain.getAttribute('aria-describedby')).toBeNull();
    expect(plain.getAttribute('aria-labelledby')).toBeNull();
    expect(plain.textContent).toBe('Copy link');
  });

  test('two hinted items never share an id', () => {
    render(
      <PageMoreMenu
        items={[
          { label: 'Export CSV', hint: 'First caveat', onSelect: jest.fn() },
          { label: 'Print', hint: 'Second caveat', onSelect: jest.fn() },
        ]}
      />,
    );
    const menu = openMenu();
    expect(describedText(within(menu).getByRole('menuitem', { name: 'Export CSV' }))).toBe('First caveat');
    expect(describedText(within(menu).getByRole('menuitem', { name: 'Print' }))).toBe('Second caveat');
  });

  test('a hinted item still runs once the menu has closed and focus is back on the ⋯ button', async () => {
    const onSelect = jest.fn();
    render(<PageMoreMenu items={[{ label: 'Export CSV', hint: 'Counts only roles in your filters', onSelect }]} />);
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Export CSV' }));
    expect(onSelect).not.toHaveBeenCalled();
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More for this page' }));
  });
});
