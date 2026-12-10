// Mobile navigation contract.
//
// A user on Safari reported that the only way to change screens was to swipe
// from the left edge — which Safari steals for "back". Every move between
// screens must be an explicit, visible control: a five-item bottom tab bar
// (More opens everything else) and a sub-tab strip inside Diagnose and Plan,
// under one compact app bar that names the screen.

import React from 'react';
import { render, screen, fireEvent, within, act } from '@testing-library/react';

import { MobileTopChrome, MobileTabBar, MobileSubTabStrip, MOBILE_TAB_BAR_Z, MOBILE_APP_BAR_PX } from '../MobileNavV2';
import { OVERLAY_Z } from '../../common/overlay';

const mockSetOpenMobile = jest.fn();

jest.mock('../../../../components/ui/sidebar', () => ({
  useSidebar: () => ({
    state: 'expanded',
    isMobile: true,
    openMobile: false,
    setOpenMobile: mockSetOpenMobile,
    toggleSidebar: jest.fn(),
  }),
}));

let scrollToSpy: jest.Mock;

beforeEach(() => {
  mockSetOpenMobile.mockClear();
  scrollToSpy = jest.fn();
  window.scrollTo = scrollToSpy as unknown as typeof window.scrollTo;
  // jsdom has no layout: the strip's scroller gets a spy to record where it goes.
  (Element.prototype as unknown as { scrollTo: jest.Mock }).scrollTo = jest.fn();
  (Element.prototype as unknown as { scrollIntoView: jest.Mock }).scrollIntoView = jest.fn();
  // requestAnimationFrame runs the scroll handler synchronously in these tests.
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => { cb(0); return 0; });
});

afterEach(() => {
  jest.restoreAllMocks();
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true });
});

function scrollWindowTo(y: number) {
  act(() => {
    Object.defineProperty(window, 'scrollY', { value: y, configurable: true, writable: true });
    window.dispatchEvent(new Event('scroll'));
  });
}

describe('MobileTopChrome', () => {
  it('names the current screen in one compact bar with no hamburger', () => {
    render(<MobileTopChrome title="HM friction" resetKey="/a" />);
    expect(screen.getByText('HM friction')).toBeTruthy();
    // More in the tab bar is the one way into the rest of the app.
    expect(screen.queryByRole('button', { name: /navigation menu/i })).toBeNull();
  });

  it('carries the filter summary on the right', () => {
    render(<MobileTopChrome title="Overview" resetKey="/a" trailing={<button type="button">90d</button>} />);
    expect(screen.getByRole('button', { name: '90d' })).toBeTruthy();
  });

  it('offers Find a page from a search icon in the bar when the shell has a finder', () => {
    const onOpenFinder = jest.fn();
    const { rerender } = render(<MobileTopChrome title="Overview" resetKey="/a" />);
    expect(screen.queryByRole('button', { name: 'Find a page, role or person' })).toBeNull();
    rerender(<MobileTopChrome title="Overview" resetKey="/a" onOpenFinder={onOpenFinder} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a page, role or person' }));
    expect(onOpenFinder).toHaveBeenCalledTimes(1);
  });

  it('keeps the bar a fixed pixel height so large text cannot grow it', () => {
    const { container } = render(<MobileTopChrome title="Overview" resetKey="/a" />);
    const row = container.querySelector('header > div') as HTMLElement;
    expect(row.style.height).toBe(`${MOBILE_APP_BAR_PX}px`);
  });

  it('slides the app bar away on scroll down, keeps the strip, and returns on scroll up', () => {
    const { container } = render(
      <MobileTopChrome title="Overview" resetKey="/a">
        <nav aria-label="Report sections">strip</nav>
      </MobileTopChrome>,
    );
    const chrome = container.querySelector('[data-mobile-chrome="top"]') as HTMLElement;
    expect(chrome.style.transform).toBe('');

    scrollWindowTo(300);
    expect(chrome.style.transform).toBe(`translateY(-${MOBILE_APP_BAR_PX}px)`);
    // The strip lives inside the same sticky block, so it stays on screen.
    expect(within(chrome).getByRole('navigation', { name: 'Report sections' })).toBeTruthy();

    scrollWindowTo(200);
    expect(chrome.style.transform).toBe('');
  });

  it('ignores a scroll too small to mean a change of direction', () => {
    const { container } = render(<MobileTopChrome title="Overview" resetKey="/a" />);
    const chrome = container.querySelector('[data-mobile-chrome="top"]') as HTMLElement;
    scrollWindowTo(300);
    scrollWindowTo(296);
    expect(chrome.style.transform).not.toBe('');
  });

  it('stays put where auto-hide is off (Ask keeps its own pinned input)', () => {
    const { container } = render(<MobileTopChrome title="Ask PlatoVue" resetKey="/ask" autoHide={false} />);
    scrollWindowTo(400);
    expect((container.querySelector('[data-mobile-chrome="top"]') as HTMLElement).style.transform).toBe('');
  });

  it('comes back when a new screen opens or focus enters it', () => {
    const { container, rerender } = render(<MobileTopChrome title="Overview" resetKey="/a" trailing={<button type="button">90d</button>} />);
    const chrome = container.querySelector('[data-mobile-chrome="top"]') as HTMLElement;
    scrollWindowTo(400);
    expect(chrome.style.transform).not.toBe('');
    rerender(<MobileTopChrome title="Quality" resetKey="/b" trailing={<button type="button">90d</button>} />);
    expect(chrome.style.transform).toBe('');

    scrollWindowTo(800);
    expect(chrome.style.transform).not.toBe('');
    act(() => { screen.getByRole('button', { name: '90d' }).focus(); });
    expect(chrome.style.transform).toBe('');
  });

  it('holds the screen\'s own controls before the filter summary (the page\'s Ask)', () => {
    render(
      <MobileTopChrome
        title="Command Center"
        resetKey="/a"
        trailing={<><button type="button">Ask PlatoVue</button><button type="button">90d</button></>}
      />,
    );
    const buttons = screen.getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'));
    expect(buttons).toEqual(['Ask PlatoVue', '90d']);
  });
});

describe('MobileTabBar', () => {
  it('is a labelled nav landmark with the phone home\'s four screens and More', () => {
    render(<MobileTabBar activeTab="today" onTabChange={jest.fn()} />);

    const nav = screen.getByRole('navigation', { name: /primary/i });
    expect(within(nav).getAllByRole('button')).toHaveLength(5);
    ['Today', 'Candidates', 'People', 'Roles', 'More'].forEach((label) => {
      expect(within(nav).getByText(label)).toBeTruthy();
    });
  });

  it('lets a label shrink inside its fifth of the bar instead of pushing More off-screen', () => {
    render(<MobileTabBar activeTab="today" onTabChange={jest.fn()} />);
    const nav = screen.getByRole('navigation', { name: /primary/i });
    for (const li of Array.from(nav.querySelectorAll('li'))) expect(li.className).toContain('min-w-0');
    expect(within(nav).getByText('Candidates').className).toContain('truncate');
  });

  it('marks the active tab as the current page', () => {
    render(<MobileTabBar activeTab="people" onTabChange={jest.fn()} />);

    const nav = screen.getByRole('navigation', { name: /primary/i });
    const current = within(nav).getAllByRole('button').filter(
      (b) => b.getAttribute('aria-current') === 'page'
    );
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain('People');
    expect(current[0].className).toContain('brand-navigation-active');
  });

  it('lights More on a page reached through its sheet', () => {
    render(<MobileTabBar activeTab="more" onTabChange={jest.fn()} />);
    const nav = screen.getByRole('navigation', { name: /primary/i });
    const more = within(nav).getAllByRole('button').find(b => b.textContent?.includes('More'))!;
    expect(more.className).toContain('brand-navigation-active');
    // It is a menu, not a page, so it does not claim aria-current.
    expect(more.getAttribute('aria-current')).toBeNull();
    expect(more.getAttribute('aria-haspopup')).toBe('dialog');
    const lit = within(nav).getAllByRole('button').filter(b => b.className.includes('brand-navigation-active'));
    expect(lit).toHaveLength(1);
  });

  it('navigates on a real tab and opens the sheet on More', () => {
    const onTabChange = jest.fn();
    render(<MobileTabBar activeTab="today" onTabChange={onTabChange} />);

    fireEvent.click(screen.getByText('Roles'));
    expect(onTabChange).toHaveBeenCalledWith('roles');

    fireEvent.click(screen.getByText('More'));
    expect(mockSetOpenMobile).toHaveBeenCalledWith(true);
  });

  it('scrolls to the top when the current tab is tapped again, without navigating', () => {
    const onTabChange = jest.fn();
    render(<MobileTabBar activeTab="candidates" onTabChange={onTabChange} />);
    fireEvent.click(screen.getByText('Candidates'));
    expect(onTabChange).not.toHaveBeenCalled();
    expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  });

  it('hands a re-tap to the layout when it asks', () => {
    const onTabChange = jest.fn();
    const onReselect = jest.fn();
    render(<MobileTabBar activeTab="roles" onTabChange={onTabChange} onReselect={onReselect} />);
    fireEvent.click(screen.getByText('Roles'));
    expect(onReselect).toHaveBeenCalledWith('roles');
    expect(onTabChange).not.toHaveBeenCalled();
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('lights nothing on a page that was not found', () => {
    render(<MobileTabBar activeTab={null} onTabChange={jest.fn()} />);
    const nav = screen.getByRole('navigation', { name: /primary/i });
    expect(within(nav).getAllByRole('button').filter(b => b.className.includes('brand-navigation-active'))).toHaveLength(0);
  });

  it('goes icons-only on a short (landscape) screen, each icon still named, and slides away on scroll down', () => {
    const matchMedia = jest.fn((query: string) => ({
      matches: query === '(max-height: 500px)',
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }));
    (window as unknown as { matchMedia: unknown }).matchMedia = matchMedia;
    try {
      render(<MobileTabBar activeTab="today" onTabChange={jest.fn()} />);
      const nav = screen.getByRole('navigation', { name: /primary/i });
      expect(within(nav).queryByText('Candidates')).toBeNull();
      expect(within(nav).getByRole('button', { name: 'Candidates' })).toBeTruthy();
      expect(within(nav).getByRole('button', { name: 'More' })).toBeTruthy();
      scrollWindowTo(400);
      expect(nav.style.transform).toContain('translateY');
      scrollWindowTo(300);
      expect(nav.style.transform).toBe('');
    } finally {
      delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    }
  });

  it('keeps its labels and stays put on a tall screen', () => {
    render(<MobileTabBar activeTab="today" onTabChange={jest.fn()} />);
    const nav = screen.getByRole('navigation', { name: /primary/i });
    scrollWindowTo(400);
    expect(nav.style.transform).toBe('');
    expect(within(nav).getByText('Candidates')).toBeTruthy();
  });

  it('sits under every overlay so a drawer covers it', () => {
    expect(MOBILE_TAB_BAR_Z).toBeLessThan(OVERLAY_Z.backdrop);
    expect(MOBILE_TAB_BAR_Z).toBeLessThan(OVERLAY_Z.panel);
  });

  it('clears the home-indicator area', () => {
    render(<MobileTabBar activeTab="more" onTabChange={jest.fn()} />);
    const nav = screen.getByRole('navigation', { name: /primary/i });
    expect(nav.className).toContain('pb-[env(safe-area-inset-bottom)]');
  });

  it('reserves its height as scroll padding so a focused control is never under it', () => {
    const offset = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(57);
    const { unmount } = render(<MobileTabBar activeTab="more" onTabChange={jest.fn()} />);
    expect(document.documentElement.style.scrollPaddingBottom).toBe('65px');
    unmount();
    expect(document.documentElement.style.scrollPaddingBottom).toBe('');
    offset.mockRestore();
  });
});

describe('MobileSubTabStrip', () => {
  const items = [
    { id: 'overview', label: 'Overview' },
    { id: 'recruiter', label: 'Recruiter' },
    { id: 'hm-friction', label: 'HM Friction' },
  ];

  it('shows every sub-tab and reports which one is current', () => {
    render(
      <MobileSubTabStrip
        ariaLabel="Diagnose sections"
        items={items}
        activeId="recruiter"
        onSelect={jest.fn()}
      />
    );

    const nav = screen.getByRole('navigation', { name: /diagnose sections/i });
    expect(within(nav).getAllByRole('button')).toHaveLength(3);
    expect(within(nav).getByRole('button', { name: 'Recruiter' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('centres the current sub-tab by scrolling the strip only, never the page', () => {
    render(
      <MobileSubTabStrip
        ariaLabel="Diagnose sections"
        items={items}
        activeId="hm-friction"
        onSelect={jest.fn()}
      />
    );

    // scrollIntoView also scrolled the window (a report opened at y=67, under
    // the bars) and moved the browser's Tab start past the skip link.
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(Element.prototype.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: expect.any(Number) }));
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('selects a sub-tab without opening the menu', () => {
    const onSelect = jest.fn();
    render(
      <MobileSubTabStrip
        ariaLabel="Diagnose sections"
        items={items}
        activeId="overview"
        onSelect={onSelect}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'HM Friction' }));
    expect(onSelect).toHaveBeenCalledWith('hm-friction');
    expect(mockSetOpenMobile).not.toHaveBeenCalled();
  });

  it('lists every page with its question in a sheet from the list button, the current one marked', () => {
    const onSelect = jest.fn();
    const described = items.map(item => ({ ...item, description: `What ${item.label} answers` }));
    render(
      <MobileSubTabStrip ariaLabel="Report sections" items={described} activeId="recruiter" onSelect={onSelect} pickerTitle="Reports" />
    );
    // Each pill carries its question as a tooltip.
    expect(screen.getByRole('button', { name: 'Overview' }).getAttribute('title')).toBe('What Overview answers');
    const open = screen.getByTestId('sub-tab-picker');
    expect(open.textContent).toBe('All 3 reports');
    expect(screen.getByText('All 3')).toBeTruthy();
    expect(open.className).toContain('min-h-[44px]');
    fireEvent.click(open);
    const sheet = screen.getByRole('list', { name: 'Reports' });
    expect(within(sheet).getAllByRole('button')).toHaveLength(3);
    expect(within(sheet).getByText('What HM Friction answers')).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: /Recruiter/ }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(sheet).getByRole('button', { name: /HM Friction/ }));
    expect(onSelect).toHaveBeenCalledWith('hm-friction');
  });

  it('names the sidebar sections in the sheet, above their first page only, with a rule before a page in no section', () => {
    const grouped = [
      { id: 'interview-calendar', label: 'Interview calendar', group: 'Roles' },
      { id: 'overview', label: 'Overview', group: 'Results' },
      { id: 'offers', label: 'Offers', group: 'Results' },
      { id: 'recruiter', label: 'Recruiter', group: 'People' },
      { id: 'data-health', label: 'Data health' },
    ];
    render(<MobileSubTabStrip ariaLabel="Report sections" items={grouped} activeId="overview" onSelect={jest.fn()} pickerTitle="Reports" />);
    fireEvent.click(screen.getByTestId('sub-tab-picker'));
    expect(screen.getAllByTestId('sub-tab-group').map(h => h.textContent)).toEqual(['Roles', 'Results', 'People']);
    const sheet = screen.getByRole('list', { name: 'Reports' });
    expect(within(sheet).getAllByRole('button')).toHaveLength(5);
    expect(within(sheet).getByRole('button', { name: /Data health/ }).closest('li')?.className).toContain('border-t-2');
  });

  it("puts a page's short state beside its name in the sheet, never on the pill", () => {
    const settings = [
      { id: 'greenhouse-integration', label: 'Greenhouse', group: 'Connections', status: 'Connected' },
      { id: 'juicebox-integration', label: 'Juicebox', group: 'Connections', status: 'Not connected' },
      { id: 'ai-settings', label: 'AI assistance', group: 'Connections' },
    ];
    render(<MobileSubTabStrip ariaLabel="Settings sections" items={settings} activeId="ai-settings" onSelect={jest.fn()} pickerTitle="Settings" />);
    expect(screen.getByRole('button', { name: 'Greenhouse' }).textContent).toBe('Greenhouse');
    fireEvent.click(screen.getByTestId('sub-tab-picker'));
    const sheet = screen.getByRole('list', { name: 'Settings' });
    expect(within(sheet).getByRole('button', { name: /Greenhouse/ }).textContent).toBe('Greenhouse · Connected');
    expect(within(sheet).getByRole('button', { name: /Juicebox/ }).textContent).toBe('Juicebox · Not connected');
    expect(within(sheet).getByRole('button', { name: /AI assistance/ }).textContent).toBe('AI assistance');
    expect(within(sheet).getByText('· Connected').className).toContain('text-muted-foreground');
  });

  it('has no list button without a picker title', () => {
    render(<MobileSubTabStrip ariaLabel="Diagnose sections" items={items} activeId="overview" onSelect={jest.fn()} />);
    expect(screen.queryByTestId('sub-tab-picker')).toBeNull();
  });

  it('renders nothing when a bucket has no sub-tabs', () => {
    const { container } = render(
      <MobileSubTabStrip ariaLabel="Plan sections" items={[]} activeId="" onSelect={jest.fn()} />
    );
    expect(container.innerHTML).toBe('');
  });
});
