/**
 * The page header on a phone: the help and one ⋯ menu that holds the page's
 * occasional tools and the related pages.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SubViewHeader } from '../SubViewHeader';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
const inRouter = (header: React.ReactElement) => render(<MemoryRouter initialEntries={['/diagnose/bottlenecks']}><Routes><Route path="*" element={<>{header}<Where /></>} /></Routes></MemoryRouter>);
const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

describe('SubViewHeader on a phone', () => {
  test('related pages are in the ⋯ menu', () => {
    inRouter(<SubViewHeader title="Bottlenecks" question="Where do candidates wait" related={['diagnose:velocity', 'diagnose:quality']} />);
    expect(screen.queryByRole('navigation', { name: 'Related pages' })).toBeNull();
    const menu = openMenu();
    expect(within(menu).getByText('Related pages')).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Quality' }));
    expect(screen.getByTestId('where').textContent).toBe('/diagnose/quality');
  });

  test('page items come first and run once the menu has closed; phone actions and notice replace the wide ones', async () => {
    const onSelect = jest.fn();
    inRouter(
      <SubViewHeader
        title="Bottlenecks"
        question="Where do candidates wait"
        actions={<button type="button">Create actions</button>}
        phoneActions={null}
        notice={<p>Scope: Whole workspace</p>}
        phoneNotice={null}
        moreItems={[{ label: 'Create actions', onSelect }]}
        related={['diagnose:velocity']}
      />,
    );
    expect(screen.queryByText('Scope: Whole workspace')).toBeNull();
    const menu = openMenu();
    expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Create actions', 'Velocity']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Create actions' }));
    // Not inside the tap: once the menu has closed and focus is back on ⋯.
    expect(onSelect).not.toHaveBeenCalled();
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More for this page' }));
  });

  test('no ⋯ when there is nothing to hold', () => {
    inRouter(<SubViewHeader title="Quality" question="Where do we lose candidates late" />);
    expect(screen.queryByRole('button', { name: 'More for this page' })).toBeNull();
  });
});

describe('SubViewHeader on a phone, for a page of one thing', () => {
  const help = { description: 'One person', howItWorks: 'How', whatToLookFor: [], watchOutFor: [] };

  test('keeps the title on screen beside the ? and ⋯ when the page asks for it', () => {
    inRouter(<SubViewHeader title="A long name for one person" question="What does this person owe" helpContent={help} related={['diagnose:velocity']} titleOnPhone />);
    const title = screen.getByRole('heading', { level: 1, name: 'A long name for one person' });
    expect(title.className).not.toContain('sr-only');
    expect(title.className).toContain('max-md:text-lg');
    // One row: the title takes the room left and wraps, the ? and ⋯ stay beside it.
    const row = title.parentElement!;
    expect(row.className).toContain('max-md:flex-nowrap');
    expect(within(row).getByRole('button', { name: 'Show help' })).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'More for this page' })).toBeTruthy();
  });

  test('leaves every other page as it was: the title for screen readers only', () => {
    inRouter(<SubViewHeader title="Bottlenecks" question="Where do candidates wait" helpContent={help} />);
    const title = screen.getByRole('heading', { level: 1, name: 'Bottlenecks' });
    expect(title.className).toContain('max-md:sr-only');
    expect(title.parentElement!.className).not.toContain('max-md:flex-nowrap');
  });
});
