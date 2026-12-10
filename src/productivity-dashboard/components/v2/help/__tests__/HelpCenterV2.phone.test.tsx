/**
 * Help on a phone: the app bar already says Help, so the page leads with the
 * search box. There is no tagline under the title at any width.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelpCenterV2 } from '../HelpCenterV2';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

let mockAiConfig: { apiKey: string } | null = null;
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ aiConfig: mockAiConfig, isAiEnabled: !!mockAiConfig }) }));

const renderHelp = (path = '/help') => render(<MemoryRouter initialEntries={[path]}><HelpCenterV2 /></MemoryRouter>);

beforeEach(() => { mockAiConfig = null; });

describe('Help on a phone', () => {
  it('keeps the page title for screen readers only, and leads with the search box', () => {
    renderHelp();
    const title = screen.getByRole('heading', { level: 1, name: 'Help' });
    expect(title.className).toContain('max-md:sr-only');
    expect(screen.queryByText(/^How to use PlatoVue/)).toBeNull();
    // No top margin on a phone, where the title takes no room; the same one from md up.
    const search = screen.getByRole('searchbox', { name: 'Search help' }).closest('div.max-w-2xl') as HTMLElement;
    expect(search.className).toContain('md:mt-4');
    expect(search.className.split(/\s+/)).not.toContain('mt-4');
  });

  it('adds no gutter of its own inside the shell\'s, on the index or an article', () => {
    const { container, unmount } = renderHelp();
    const index = container.firstElementChild as HTMLElement;
    expect(index.className.split(/\s+/)).toEqual(['md:px-6', 'md:py-6']);
    unmount();
    const article = renderHelp('/help/getting-started').container.firstElementChild as HTMLElement;
    expect(article.className.split(/\s+/)).toEqual(['md:px-6', 'md:py-6']);
    expect(screen.getByTestId('help-article')).toBeTruthy();
  });

  it('uses a search hint short enough for the box', () => {
    renderHelp();
    expect(screen.getByRole('searchbox', { name: 'Search help' }).getAttribute('placeholder')).toBe('Search help, e.g. held interview');
  });

  it('says AI is off under the results, not between the box and them, with no results too', () => {
    const { unmount } = renderHelp('/help?q=held%20interview');
    const results = screen.getByRole('region', { name: 'Search results' });
    const note = screen.getByText(/^AI off/);
    expect(note.textContent).toBe('AI off · Add a key to ask in your own words');
    expect(results.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('help-ask')).toBeNull();
    unmount();

    renderHelp('/help?q=zzqqxx%20nothingmatches');
    expect(screen.getByText('Try fewer words, or another word for the same thing.')).toBeTruthy();
    expect(screen.getByText(/^AI off/)).toBeTruthy();
  });

  it('keeps the Ask button above the results when there is a key', () => {
    mockAiConfig = { apiKey: 'sk-test' };
    renderHelp('/help?q=held%20interview');
    expect(screen.getByRole('button', { name: 'Ask in your own words' })).toBeTruthy();
    expect(screen.queryByText(/^AI off/)).toBeNull();
  });

  it('names an area once, over its first card, and shows a one-page card as just that page', () => {
    renderHelp();
    // Each area's eyebrow once: one for Pages, one for Settings.
    expect(screen.getAllByText('Pages')).toHaveLength(1);
    expect(screen.getAllByText('Settings')).toHaveLength(1);
    // The areas without an eyebrow are named where the area changes, so
    // "How numbers are counted" is not read as a page, nor Glossary as a setting.
    const eyebrowOf = (title: string) => {
      const card = screen.getByRole('region', { name: title });
      return card.querySelector('p.uppercase')?.textContent ?? null;
    };
    expect(eyebrowOf('Getting started')).toBeNull();
    expect(eyebrowOf('How numbers are counted')).toBe('Reference');
    expect(eyebrowOf('AI and connected apps')).toBe('Reference');
    expect(eyebrowOf('Glossary')).toBeNull();
    // The Command Center card holds one article of its own name: its heading
    // is for screen readers, and the section is still named by it.
    const heading = screen.getByRole('heading', { level: 2, name: 'Command Center' });
    expect(heading.className).toBe('sr-only');
    const card = screen.getByRole('region', { name: 'Command Center' });
    expect(within(card).getAllByRole('button')).toHaveLength(1);
    expect(within(card).getByRole('button').textContent).toContain('Command Center');
  });
});
