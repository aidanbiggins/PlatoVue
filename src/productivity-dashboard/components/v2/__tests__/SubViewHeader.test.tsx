import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SubViewHeader } from '../SubViewHeader';

const helpContent = {
  description: 'What you see here',
  howItWorks: 'How it works',
  whatToLookFor: ['Signal one'],
  watchOutFor: ['Caveat one'],
};

describe('SubViewHeader', () => {
  test('help button meets the 44px touch target minimum', () => {
    render(<SubViewHeader title="Req Health" question="Stalled and zombie reqs" helpContent={helpContent} />);

    const helpButton = screen.getByRole('button', { name: 'Show help' });
    expect(helpButton.className).toContain('min-h-[44px]');
    expect(helpButton.className).toContain('min-w-[44px]');
  });

  test('renders no help button when there is no help content', () => {
    render(<SubViewHeader title="Req Health" question="Stalled and zombie reqs" />);
    expect(screen.queryByRole('button', { name: 'Show help' })).toBeNull();
  });

  test('the action row wraps inside the column and never sizes itself past it', () => {
    // shrink-0 sized the row to its widest content: on a phone a row of
    // buttons wider than the screen pushed the page sideways. jsdom has no
    // layout, so this pins the classes that hand the row a bounded box.
    render(<SubViewHeader title="Funnel report" question="Weekly funnel" actions={<button type="button">Send a link</button>} />);
    const row = screen.getByRole('button', { name: 'Send a link' }).parentElement as HTMLElement;
    expect(row.className).not.toMatch(/\bshrink-0\b/);
    for (const cls of ['flex-wrap', 'min-w-0', 'max-w-full']) expect(row.className.split(' ')).toContain(cls);
  });

  test('shows the title, the help and the actions, and no line under them', () => {
    render(<SubViewHeader title="Overview" question="Hiring results for the selected period" actions={<button type="button">Export</button>} />);
    expect(screen.getByText('Overview')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
    expect(screen.queryByText('Hiring results for the selected period')).toBeNull();
  });

  describe('the full-guide link', () => {
    const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
    const open = (header: React.ReactElement) => {
      render(<MemoryRouter><Routes><Route path="*" element={<>{header}<Where /></>} /></Routes></MemoryRouter>);
      fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
      fireEvent.click(screen.getByTestId('help-full-guide'));
      return screen.getByTestId('where').textContent;
    };

    test('opens the article of the page named by the title', () => {
      expect(open(<SubViewHeader title="Hiring managers" question="Who is waiting" helpContent={helpContent} />)).toBe('/help/page-hiring-managers');
    });

    test('opens the view\'s own article when a folded view sits under the page title (HM friction, Rebalancer)', () => {
      expect(open(<SubViewHeader title="Hiring managers" question="Time tax" helpContent={helpContent} guideArticle="page-hm-friction" />)).toBe('/help/page-hm-friction');
    });
  });
});
