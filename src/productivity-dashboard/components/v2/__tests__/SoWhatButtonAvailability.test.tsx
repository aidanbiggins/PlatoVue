/**
 * The page assistant's ways in.
 *
 * From md up: the sidebar row "Explain this page" under "Ask PlatoVue". It
 * keeps its place on every page (dimmed, with the reason, where the page has
 * nothing to explain), opens the page's drawer, and is not on the /ask canvas.
 * On a phone, where the sidebar is not on screen, the app bar carries the same
 * control as an icon. Nothing floats over the page and nothing sits in the
 * filter row.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AssistantButton, NO_ASSISTANT_ROUTES, SoWhatButton, routeHasAssistant } from '../SoWhatButton';
import { ROUTE_CONFIG } from '../../../routes';
import { ExplainThisPageItem } from '../ExplainThisPageItem';
import { useAssistant, useOptionalAssistant } from '../../../hooks/useSoWhat';

jest.mock('../../../hooks/useSoWhat', () => ({ useAssistant: jest.fn(), useOptionalAssistant: jest.fn() }));
jest.mock('../../../../components/ui/sidebar', () => ({
  SidebarMenuItem: ({ children }: { children: React.ReactNode }) => <li>{children}</li>,
  SidebarMenuButton: ({ children, tooltip: _tooltip, isActive: _isActive, ...rest }: Record<string, unknown> & { children: React.ReactNode }) => <button type="button" {...rest}>{children}</button>,
}));

function mockAssistant(overrides: Record<string, unknown> = {}) {
  const value = { open: jest.fn(), panelState: 'closed', hasScope: true, ...overrides } as unknown as ReturnType<typeof useAssistant>;
  jest.mocked(useAssistant).mockReturnValue(value);
  jest.mocked(useOptionalAssistant).mockReturnValue(value);
  return value;
}

function setWidth(width: number) {
  (window as unknown as { innerWidth: number }).innerWidth = width;
  window.matchMedia = jest.fn().mockImplementation((query: string) => {
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    return { matches: max ? width <= Number(max[1]) : false, media: query, addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn() };
  }) as unknown as typeof window.matchMedia;
}

function at(path: string) {
  window.history.pushState({}, '', path);
}

describe('the sidebar row', () => {
  afterEach(() => at('/'));

  it('opens the drawer about the page on screen', () => {
    const { open } = mockAssistant();
    at('/command-center');
    render(<ul><ExplainThisPageItem pageName="Command Center" /></ul>);
    const row = screen.getByTestId('explain-this-page');
    expect(row.textContent).toBe('Explain this page');
    expect(row.getAttribute('aria-description')).toBe('What Command Center is showing, and what to do about it');
    fireEvent.click(row);
    expect(open).toHaveBeenCalledWith('quick-take');
  });

  it('keeps its place, dimmed with the reason, on a page with nothing to explain', () => {
    mockAssistant({ hasScope: false });
    at('/settings');
    render(<ul><ExplainThisPageItem pageName="Settings" /></ul>);
    const row = screen.getByTestId('explain-this-page') as HTMLButtonElement;
    expect(row.disabled).toBe(true);
    expect(row.getAttribute('title')).toBe('This page has nothing to explain yet');
  });

  it('is not on the /ask canvas, which is the assistant', () => {
    mockAssistant();
    at('/ask');
    render(<ul><ExplainThisPageItem /></ul>);
    expect(screen.queryByTestId('explain-this-page')).toBeNull();
  });

  it('renders nothing where no assistant is mounted', () => {
    jest.mocked(useOptionalAssistant).mockReturnValue(null);
    at('/command-center');
    render(<ul><ExplainThisPageItem /></ul>);
    expect(screen.queryByTestId('explain-this-page')).toBeNull();
  });
});

describe('the phone app bar control', () => {
  const renderAt = (path: string, element: React.ReactElement) => render(<MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>);

  it('shows on a phone, named like the sidebar row, and opens the drawer', () => {
    setWidth(390);
    const { open } = mockAssistant();
    renderAt('/command-center', <AssistantButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Explain this page' }));
    expect(open).toHaveBeenCalledWith('quick-take');
  });

  it('is not shown from md up: the sidebar row is the way in there', () => {
    for (const width of [768, 1024, 1440]) {
      setWidth(width);
      mockAssistant();
      const { unmount } = renderAt('/command-center', <AssistantButton />);
      expect(screen.queryByRole('button')).toBeNull();
      unmount();
    }
  });

  it('stays as a disabled icon with the reason while a page that explains itself has nothing yet', () => {
    setWidth(390);
    mockAssistant({ hasScope: false });
    renderAt('/diagnose/overview', <AssistantButton />);
    const button = screen.getByRole('button', { name: 'Explain this page (not available for this page)' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('title')).toBe('Explain this page (not available for this page)');
  });

  it('leaves an empty slot of its own size on a page that never has anything to explain, whatever the assistant holds', () => {
    setWidth(390);
    mockAssistant();
    const { unmount } = renderAt('/command-center', <AssistantButton />);
    const buttonClasses = screen.getByRole('button', { name: 'Explain this page' }).className.split(' ').filter(c => c !== 'gap-2');
    unmount();
    for (const path of ['/settings/sla', '/open-req-status', '/open-req-status/req-1', '/plan/forecast', '/diagnose/interview-calendar', '/help/getting-started']) {
      const view = renderAt(path, <AssistantButton />);
      expect(screen.queryByRole('button')).toBeNull();
      const slot = screen.getByTestId('explain-this-page-slot');
      expect(slot.getAttribute('aria-hidden')).toBe('true');
      expect(slot.className.split(' ').filter(c => c !== 'invisible').sort()).toEqual([...buttonClasses].sort());
      expect(slot.className.split(' ')).toContain('invisible');
      view.unmount();
    }
  });

  it('is not shown from md up on those pages either', () => {
    setWidth(1024);
    mockAssistant();
    renderAt('/settings/sla', <AssistantButton />);
    expect(screen.queryByTestId('explain-this-page-slot')).toBeNull();
  });

  it('is not on the /ask canvas, and not when the layout hides it', () => {
    setWidth(390);
    mockAssistant();
    renderAt('/ask', <AssistantButton />);
    expect(screen.queryByRole('button')).toBeNull();
    renderAt('/command-center', <AssistantButton hidden />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('explain-this-page-slot')).toBeNull();
  });

  it('keeps the old export name so the layout keeps compiling', () => {
    expect(SoWhatButton).toBe(AssistantButton);
  });
});

describe('the pages that never have anything to explain', () => {
  // The routes whose pages call useAssistantRegister (Command Center, the
  // report pages that build a pack, Capacity, On-track), and /ask, where the
  // control hides itself. Every other route must be on the fixed list.
  const EXPLAINED = [
    '/', '/command-center', '/ops', '/ask',
    '/diagnose/overview', '/diagnose/recruiter', '/diagnose/activity', '/diagnose/hiring-managers', '/diagnose/bottlenecks',
    '/diagnose/quality', '/diagnose/offers', '/diagnose/sources', '/diagnose/velocity', '/diagnose/interviewers',
    '/diagnose/sourcers', '/diagnose/data-health',
    '/plan/capacity', '/plan/on-track',
  ];

  it('classifies every route in the app, so a new page is a decision', () => {
    for (const { path } of ROUTE_CONFIG) {
      expect([path, routeHasAssistant(path)]).toEqual([path, EXPLAINED.includes(path)]);
    }
  });

  it('is the fixed list the shell reports', () => {
    expect(NO_ASSISTANT_ROUTES).toEqual([
      '/candidates', '/open-req-status', '/leader', '/pipeline-review', '/benchmarks', '/organizations', '/help', '/settings',
      '/diagnose/interview-calendar', '/diagnose/character-sheets', '/plan/hiring-blueprint', '/plan/forecast', '/plan/scenarios',
    ]);
  });

  it('covers the addresses under a route and judges an old address by where it leads', () => {
    expect(routeHasAssistant('/open-req-status/req-1')).toBe(false);
    expect(routeHasAssistant('/help/')).toBe(false);
    expect(routeHasAssistant('/diagnose/recruiter/rec-1')).toBe(true);
    expect(routeHasAssistant('/forecasting')).toBe(false);
    expect(routeHasAssistant('/plan/forecasting')).toBe(false);
    expect(routeHasAssistant('/settings/data-health')).toBe(true);
    // A prefix only at a path boundary: Forecast is not Forecasting's parent by spelling.
    expect(routeHasAssistant('/plan/forecastle')).toBe(true);
  });

  it('leaves one hiring manager\'s page out, and keeps the Hiring managers page it sits under', () => {
    expect(routeHasAssistant('/diagnose/hiring-managers/gh-hm-1')).toBe(false);
    expect(routeHasAssistant('/diagnose/hiring-managers/gh-hm-1/')).toBe(false);
    expect(routeHasAssistant('/diagnose/hiring-managers')).toBe(true);
    expect(routeHasAssistant('/diagnose/hiring-managers/')).toBe(true);
  });

  it('leaves an empty slot on one hiring manager\'s page on a phone', () => {
    setWidth(390);
    mockAssistant();
    render(<MemoryRouter initialEntries={['/diagnose/hiring-managers/gh-hm-1']}><AssistantButton /></MemoryRouter>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTestId('explain-this-page-slot')).toBeTruthy();
  });
});
