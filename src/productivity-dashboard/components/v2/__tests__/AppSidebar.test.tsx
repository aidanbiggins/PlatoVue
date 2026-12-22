import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { PAGE_FOLDS } from '../pageFolds';
import { AppSidebar, NAV_CATALOG, describeNavEntry, planSubItems } from '../AppSidebar';
import { JuiceboxStatusLine, juiceboxStatusLine } from '../outreach/JuiceboxStatusLine';
import type { OutreachSnapshot } from '../../../types/outreach';
import type { JuiceboxConnection } from '../../../services/juiceboxIntegrationService';
import { defaultNavLayout, moveNavEntry, removeNavEntry } from '../../../services/navLayout';
import { resetNavLayoutStoreForTests } from '../../../hooks/useNavLayout';
import { bindNavVia, clearNavVia, pendingNavVia, takeNavVia } from '../../../services/tabViewPayload';

let mockUser: { id: string } | null = null;
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../../../services/userPreferencesService', () => ({
  readUserPreferences: jest.fn(),
  saveNavLayout: jest.fn(),
}));
jest.mock('../../../../lib/supabase', () => ({ supabase: null }));

jest.mock('../../../../components/LogoIcon', () => ({
  LogoIcon: ({ animated }: { animated: boolean }) => <canvas data-testid="brand-mark" data-animated={String(animated)} aria-hidden="true" />,
}));

// Mock useSidebar — we'll override isMobile/setOpenMobile per test
const mockSetOpenMobile = jest.fn();
const mockToggleSidebar = jest.fn();
let mockIsMobile = false;
let mockSidebarState: 'expanded' | 'collapsed' = 'expanded';

jest.mock('../../../../components/ui/sidebar', () => {
  const react = require('react');
  return {
    useSidebar: () => ({
      state: mockSidebarState,
      toggleSidebar: mockToggleSidebar,
      isMobile: mockIsMobile,
      setOpenMobile: mockSetOpenMobile,
      openMobile: false,
    }),
    Sidebar: ({ children }: { children: React.ReactNode }) => react.createElement('div', null, children),
    SidebarContent: ({ children }: { children: React.ReactNode }) => react.createElement('div', null, children),
    SidebarGroup: ({ children }: { children: React.ReactNode }) => react.createElement('div', null, children),
    SidebarGroupContent: ({ children }: { children: React.ReactNode }) => react.createElement('div', null, children),
    SidebarGroupLabel: ({ children }: { children: React.ReactNode }) => react.createElement('div', null, children),
    SidebarGroupAction: react.forwardRef(({ children, ...props }: any, ref: any) => react.createElement('button', { ref, ...props }, children)),
    SidebarHeader: ({ children }: { children: React.ReactNode }) => react.createElement('div', null, children),
    SidebarMenu: ({ children }: { children: React.ReactNode }) => react.createElement('ul', null, children),
    SidebarMenuButton: react.forwardRef(({ children, onClick, ...props }: any, ref: any) =>
      react.createElement('button', { ref, onClick, ...props }, children)
    ),
    SidebarMenuItem: ({ children }: { children: React.ReactNode }) => react.createElement('li', null, children),
    SidebarMenuSub: ({ children }: { children: React.ReactNode }) => react.createElement('ul', null, children),
    SidebarMenuSubItem: ({ children, ...rest }: { children?: React.ReactNode } & Record<string, unknown>) => react.createElement('li', rest, children),
    SidebarMenuSubButton: react.forwardRef(({ children, onClick, ...props }: any, ref: any) =>
      react.createElement('button', { ref, onClick, ...props }, children)
    ),
    SidebarRail: () => null,
  };
});

jest.mock('../../../../components/ui/collapsible', () => {
  const react = require('react');
  return {
    Collapsible: ({ children, open }: any) =>
      react.createElement('div', { 'data-state': open ? 'open' : 'closed' }, children),
    CollapsibleContent: ({ children }: any) => react.createElement('div', null, children),
    CollapsibleTrigger: ({ children }: any) => react.createElement(react.Fragment, null, children),
  };
});

jest.mock('../../../../components/ui/dropdown-menu', () => {
  const react = require('react');
  return {
    DropdownMenu: ({ children }: any) => react.createElement('div', null, children),
    DropdownMenuContent: ({ children }: any) => react.createElement('div', null, children),
    DropdownMenuItem: ({ children, onClick }: any) => react.createElement('div', { role: 'menuitem', onClick }, children),
    DropdownMenuTrigger: ({ children }: any) => react.createElement(react.Fragment, null, children),
    DropdownMenuSeparator: () => null,
    DropdownMenuLabel: ({ children }: any) => react.createElement('div', null, children),
  };
});

jest.mock('../../../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'dark', setTheme: jest.fn() }),
}));

let mockMemberAccess: unknown = undefined;
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: {
        config: {
          featureFlags: {},
        },
      },
      memberAccess: mockMemberAccess,
    },
  }),
}));

const defaultProps = {
  activeTab: 'command-center' as const,
  onTabChange: jest.fn(),
  onNavigateToSubTab: jest.fn(),
  activeSubTab: 'overview',
  userEmail: 'test@example.com',
  onSignOut: jest.fn(),
};

describe('AppSidebar mobile auto-close', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses the landing wordmark, with the mark drifting as it does on the landing page, and preserves home navigation', () => {
    mockIsMobile = true;
    render(<AppSidebar {...defaultProps} />);
    const home = screen.getByRole('button', { name: 'PlatoVue Command Center' });
    expect(home.textContent).toBe('PLATOVUE');
    expect(screen.getByTestId('brand-mark').getAttribute('data-animated')).toBe('true');
    expect(screen.getByText('PLATOVUE').style.color).toBe('currentColor');
    fireEvent.click(home);
    expect(defaultProps.onTabChange).toHaveBeenCalledWith('command-center');
    expect(mockSetOpenMobile).toHaveBeenCalledWith(false);
  });

  it('closes mobile sidebar after top-level nav click', () => {
    mockIsMobile = true;
    render(<AppSidebar {...defaultProps} />);

    fireEvent.click(screen.getByText('Open req status'));

    expect(defaultProps.onTabChange).toHaveBeenCalledWith('open-req-status');
    expect(mockSetOpenMobile).toHaveBeenCalledWith(false);
  });

  it('lists every page on a phone, as the rail does: the tab bar holds only the phone home\'s own screens', () => {
    mockIsMobile = true;
    render(<AppSidebar {...defaultProps} activeTab="diagnose" activeSubTab="overview" />);
    // Command Center, Ask and every section are reached from More (2026-10-31).
    expect(screen.getByText('Command Center')).toBeTruthy();
    expect(screen.getByText('Ask PlatoVue')).toBeTruthy();
    expect(screen.getByText('Overview')).toBeTruthy();
    expect(screen.getByText('Plan')).toBeTruthy();
    expect(screen.getByText('Open req status')).toBeTruthy();
    expect(screen.getByText('Leader View')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Customize navigation' })).toBeTruthy();
    // The page's own assistant is the phone app bar's lightbulb, not a row here.
    expect(screen.queryByText('Explain this page')).toBeNull();
    expect(screen.queryByTestId('staff-eyebrow')).toBeNull();
  });

  it('does not mark Command Center current while the phone home is on screen', () => {
    mockIsMobile = true;
    const { unmount } = render(<AppSidebar {...defaultProps} activeTab="command-center" phoneHome />);
    expect(screen.getByText('Command Center').closest('[aria-current="page"]')).toBeNull();
    unmount();
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    expect(screen.getByText('Command Center').closest('[aria-current="page"]')).not.toBeNull();
  });

  it('puts Hiring Blueprint first in Plan and opens it directly', () => {
    mockIsMobile = false;
    render(<AppSidebar {...defaultProps} activeTab="plan" />);
    expect(planSubItems[0].id).toBe('hiring-blueprint');
    fireEvent.click(screen.getByText('Hiring blueprint'));
    expect(defaultProps.onNavigateToSubTab).toHaveBeenCalledWith('hiring-blueprint');
  });

  it('does not close sidebar on desktop nav', () => {
    mockIsMobile = false;
    render(<AppSidebar {...defaultProps} />);

    const ccButton = screen.getByText('Command Center');
    fireEvent.click(ccButton);

    expect(defaultProps.onTabChange).toHaveBeenCalledWith('command-center');
    expect(mockSetOpenMobile).not.toHaveBeenCalled();
  });
});

describe('AppSidebar data freshness label', () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
  const stats = (dataThrough: Date | null) => ({ candidateCount: 10, reqCount: 2, dataThrough });

  it('keeps the counts and the freshness line as a tooltip on the collapsed rail', () => {
    mockSidebarState = 'collapsed';
    try {
      const onNavigateToDataImport = jest.fn();
      render(<AppSidebar {...defaultProps} dataStats={stats(daysAgo(45))} onNavigateToDataImport={onNavigateToDataImport} />);
      expect(screen.queryByTestId('data-stats')).toBeNull();
      const icon = screen.getByTestId('data-stats-collapsed');
      expect(icon.className).toContain('min-h-[44px]');
      expect(icon.className).toContain('text-warning');
      expect(icon.getAttribute('title')).toMatch(/^2 reqs · 10 candidates · Data through .+ · refresh recommended$/);
      fireEvent.click(icon);
      expect(onNavigateToDataImport).toHaveBeenCalledTimes(1);
    } finally {
      mockSidebarState = 'expanded';
    }
  });

  it('reports the latest activity date, not the load time', () => {
    render(<AppSidebar {...defaultProps} dataStats={stats(daysAgo(0))} />);
    expect(screen.getByText(/Data through today/)).toBeTruthy();
    expect(screen.queryByText(/refresh recommended/)).toBeNull();
  });

  it('flags data as stale when the last activity is older than a week', () => {
    render(<AppSidebar {...defaultProps} dataStats={stats(daysAgo(45))} />);
    const label = screen.getByText(/Data through/);
    expect(label.textContent).toMatch(/refresh recommended/);
    expect(label.textContent).not.toMatch(/today/);
  });

  it('shows unknown when no activity timestamp exists', () => {
    render(<AppSidebar {...defaultProps} dataStats={stats(null)} />);
    expect(screen.getByText(/Data through unknown/)).toBeTruthy();
  });

  it('says when the data is the example set, and the line opens the import', () => {
    const onNavigateToDataImport = jest.fn();
    render(<AppSidebar {...defaultProps} dataStats={{ ...stats(daysAgo(0)), isExample: true }} onNavigateToDataImport={onNavigateToDataImport} />);
    expect(screen.getByTestId('data-stats-example').textContent).toBe('Example data · use your own');
    fireEvent.click(screen.getByTestId('data-stats'));
    expect(onNavigateToDataImport).toHaveBeenCalledTimes(1);
  });

  it('does not call real data example data', () => {
    render(<AppSidebar {...defaultProps} dataStats={stats(daysAgo(0))} />);
    expect(screen.queryByTestId('data-stats-example')).toBeNull();
  });
});

describe('AppSidebar footer', () => {
  beforeEach(() => { jest.clearAllMocks(); mockIsMobile = false; });

  it('names Settings, and the account by its email and organization, and lists no settings in the nav', () => {
    render(
      <AppSidebar
        {...defaultProps}
        activeTab="command-center"
        isOrgAdmin
        hasBYOK
        isAiEnabled
        aiProvider="openai"
        userEmail="ana.lopez@co.test"
        organizations={[{ id: 'org-1', name: 'Contoso', role: 'admin' }]}
        currentOrganizationId="org-1"
      />,
    );
    const settings = screen.getByRole('button', { name: 'Settings' });
    expect(settings.textContent).toContain('Settings');
    fireEvent.click(settings);
    expect(defaultProps.onTabChange).toHaveBeenCalledWith('settings');
    const account = screen.getByRole('button', { name: 'Account: ana.lopez@co.test' });
    expect(account.textContent).toContain('AL');
    expect(account.textContent).toContain('ana.lopez@co.test');
    expect(account.textContent).toContain('Contoso');
    for (const item of ['Import', 'SLA Settings', 'AI Settings', 'Organization', 'Data Masking']) {
      expect(screen.queryByText(item)).toBeNull();
    }
  });

  it('marks Settings as current on the settings page', () => {
    render(<AppSidebar {...defaultProps} activeTab="settings" hasBYOK isAiEnabled={false} />);
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
  });

  it('names the theme and the AI switch with their state in the account menu', () => {
    const onAiToggle = jest.fn();
    render(<AppSidebar {...defaultProps} activeTab="command-center" hasBYOK isAiEnabled aiProvider="openai" userEmail="ana@co.test" onAiToggle={onAiToggle} />);
    const ai = screen.getByRole('menuitem', { name: /AI answers/ });
    expect(ai.textContent).toContain('On · openai');
    fireEvent.click(ai);
    expect(onAiToggle).toHaveBeenCalled();
    expect(screen.getByRole('menuitem', { name: /Theme/ }).textContent).toMatch(/Dark|Light/);
    expect(screen.getByRole('menuitem', { name: /Sign out/ })).toBeTruthy();
  });
});

describe('AppSidebar navigation groups', () => {
  beforeEach(() => { jest.clearAllMocks(); mockIsMobile = false; });

  it('lists the reports under their sections and opens them from there', () => {
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    expect(screen.queryByText('Diagnose')).toBeNull();
    fireEvent.click(screen.getByText('Bottlenecks'));
    expect(defaultProps.onNavigateToSubTab).toHaveBeenCalledWith('bottlenecks');
  });

  it('marks Plan as beta', () => {
    render(<AppSidebar {...defaultProps} activeTab="plan" />);
    expect(screen.getByText('Beta')).toBeTruthy();
  });

  it('draws Command Center and Ask on their own, then Roles, Results, People, Process and Plan with their pages in the approved order', () => {
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    const sectionNames = ['Roles', 'Results', 'People', 'Process', 'Plan'];
    const pages = Object.values(NAV_CATALOG.groups).flat().map(id => describeNavEntry(id).label);
    const names = screen.getAllByRole('button').map(b => b.textContent?.replace('Beta', '').trim()).filter(t => !!t && (t === 'Command Center' || t === 'Ask PlatoVue' || sectionNames.includes(t) || pages.includes(t)));
    expect(names).toEqual([
      'Command Center', 'Ask PlatoVue',
      'Roles', 'Open req status', 'Interview calendar', 'Leader View',
      'Results', 'Overview', 'Offers', 'Source mix',
      'People', 'Recruiter', 'Hiring managers', 'Interviewers', 'Sourcers',
      'Process', 'Bottlenecks',
      'Plan', 'Hiring blueprint', 'Capacity', 'Forecasting', 'Scenarios',
    ]);
    // HM friction is a view inside its page, not a row; the Rebalancer is gone.
    expect(screen.queryByRole('button', { name: 'HM friction' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rebalancer' })).toBeNull();
    // No cluster rules or labels any more: the sections are the grouping.
    expect(document.querySelectorAll('[data-cluster]')).toHaveLength(0);
    // Command Center is a plain row, not a section: it opens the home page.
    fireEvent.click(screen.getByRole('button', { name: /^Command Center/ }));
    expect(defaultProps.onTabChange).toHaveBeenCalledWith('command-center');
  });

  it('puts Data health by Settings and Help, lit on its own page', () => {
    const { rerender } = render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    const footer = screen.getByTestId('sidebar-data-health');
    expect(footer.textContent).toBe('Data health');
    expect(footer.getAttribute('aria-current')).toBeNull();
    expect(footer.closest('ul')).toBeNull();
    fireEvent.click(footer);
    expect(defaultProps.onNavigateToSubTab).toHaveBeenCalledWith('data-health');
    rerender(<AppSidebar {...defaultProps} activeTab="diagnose" activeSubTab="data-health" />);
    expect(screen.getByTestId('sidebar-data-health').getAttribute('aria-current')).toBe('page');
  });

  it('lights Hiring managers for the HM friction view, and Capacity', () => {
    const { rerender } = render(<AppSidebar {...defaultProps} activeTab="diagnose" activeSubTab="hiring-managers" />);
    expect(screen.getByRole('button', { name: 'Hiring managers' }).getAttribute('aria-current')).toBe('page');
    rerender(<AppSidebar {...defaultProps} activeTab="plan" activeSubTab="capacity" />);
    expect(screen.getByRole('button', { name: 'Capacity' }).getAttribute('aria-current')).toBe('page');
  });

  it('folds and unfolds a section by its name without opening a page, since a section has no page of its own', () => {
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    fireEvent.click(screen.getByRole('button', { name: /^People/ }));
    expect(defaultProps.onTabChange).not.toHaveBeenCalled();
    expect(defaultProps.onNavigateToSubTab).not.toHaveBeenCalled();
  });

  it('gives every row the question its page answers, as its tooltip', () => {
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    expect(screen.getByRole('button', { name: 'Hiring managers' }).getAttribute('title')).toBe('Who is waiting on which hiring manager?');
    expect(screen.getByRole('button', { name: 'Hiring managers' }).getAttribute('title')).toBe('Who is waiting on which hiring manager?');
    expect(screen.getByRole('button', { name: 'Open req status' }).getAttribute('title')).toBe('Which role needs what next?');
    expect(screen.getByRole('button', { name: 'Open req status' }).getAttribute('aria-description')).toBe('Which role needs what next?');
  });

  it('folds the other section when a page in another section is active', () => {
    const { rerender } = render(<AppSidebar {...defaultProps} activeTab="diagnose" activeSubTab="overview" />);
    expect(screen.getByText('Results').closest('[data-state]')?.getAttribute('data-state')).toBe('open');
    expect(screen.getByText('People').closest('[data-state]')?.getAttribute('data-state')).toBe('closed');
    rerender(<AppSidebar {...defaultProps} activeTab="plan" activeSubTab="forecasting" />);
    // Plan's pages are open; the section that held the last page is folded away.
    expect(screen.getByText('Plan').closest('[data-state]')?.getAttribute('data-state')).toBe('open');
    expect(screen.getByText('Results').closest('[data-state]')?.getAttribute('data-state')).toBe('closed');
  });

  it('offers Find a page at the top of the rail when the shell gives it a finder', () => {
    const onOpenFinder = jest.fn();
    render(<AppSidebar {...defaultProps} onOpenFinder={onOpenFinder} />);
    const row = screen.getByTestId('find-a-page');
    expect(row.className).toContain('min-h-[44px]');
    expect(row.textContent).toContain('Find…');
    expect(row.textContent).toContain('⌘K');
    fireEvent.click(row);
    expect(onOpenFinder).toHaveBeenCalledTimes(1);
  });
});

describe('AppSidebar shell behaviour', () => {
  it('scrolls the current page row into view when the page changes', () => {
    const original = Element.prototype.scrollIntoView;
    const scrolled = jest.fn();
    Element.prototype.scrollIntoView = function (this: Element, ...args: unknown[]) { scrolled(this, ...args); } as typeof Element.prototype.scrollIntoView;
    try {
      const { rerender } = render(<AppSidebar {...defaultProps} activeTab="command-center" activeSubTab="overview" />);
      scrolled.mockClear();
      rerender(<AppSidebar {...defaultProps} activeTab="plan" activeSubTab="forecasting" />);
      const row = screen.getByRole('button', { name: 'Forecasting' });
      expect(row.getAttribute('aria-current')).toBe('page');
      expect(scrolled).toHaveBeenCalledWith(row, { block: 'nearest' });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('folds Find a page to a 44 px icon with its name and shortcut on the collapsed rail', () => {
    mockSidebarState = 'collapsed';
    try {
      render(<AppSidebar {...defaultProps} onOpenFinder={jest.fn()} />);
      const row = screen.getByTestId('find-a-page');
      expect(row.className).toContain('min-h-[44px]');
      expect(row.getAttribute('title')).toBe('Find (⌘K)');
      expect(row.textContent).not.toContain('Find…');
    } finally {
      mockSidebarState = 'expanded';
    }
  });

  it('leaves the question to the rail tooltip when folded, so hover shows one tooltip', () => {
    mockSidebarState = 'collapsed';
    try {
      render(<AppSidebar {...defaultProps} activeTab="command-center" />);
      const ask = screen.getByRole('button', { name: 'Ask PlatoVue' });
      expect(ask.getAttribute('title')).toBeNull();
      expect(ask.getAttribute('aria-description')).toBe('Ask a question about your data');
    } finally {
      mockSidebarState = 'expanded';
    }
  });
});

describe('AppSidebar folded to the icon rail (ia-04)', () => {
  beforeEach(() => { jest.clearAllMocks(); mockIsMobile = false; mockSidebarState = 'collapsed'; });
  afterEach(() => { mockSidebarState = 'expanded'; });

  it('opens a section into a flyout of its pages instead of leaving the report', () => {
    const onTabChange = jest.fn();
    const onNavigateToSubTab = jest.fn();
    render(<AppSidebar {...defaultProps} activeTab="diagnose" activeSubTab="overview" onTabChange={onTabChange} onNavigateToSubTab={onNavigateToSubTab} />);
    fireEvent.click(screen.getByRole('button', { name: 'Results: show its pages' }));
    expect(onTabChange).not.toHaveBeenCalled();
    const flyout = screen.getByRole('dialog', { name: 'Results pages' });
    // Every page of the section, Overview marked as the page on screen. A section has no page of its own.
    const rows = within(flyout).getAllByRole('button').map(b => b.textContent);
    expect(rows).toEqual(['Overview', 'Offers', 'Source mix']);
    expect(within(flyout).getByRole('button', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(flyout).getByRole('button', { name: 'Offers' }));
    expect(onNavigateToSubTab).toHaveBeenCalledWith('offers');
    expect(screen.queryByRole('dialog', { name: 'Results pages' })).toBeNull();
  });

  it('keeps Command Center and Ask as plain rows on the rail, and Plan lists its pages only', () => {
    const onTabChange = jest.fn();
    render(<AppSidebar {...defaultProps} onTabChange={onTabChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Command Center' }));
    expect(onTabChange).toHaveBeenCalledWith('command-center');
    expect(screen.queryByRole('button', { name: 'Command Center: show its pages' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Plan: show its pages' }));
    const plan = within(screen.getByRole('dialog', { name: 'Plan (beta) pages' })).getAllByRole('button').map(b => b.textContent);
    expect(plan[0]).toBe('Hiring blueprint');
    expect(plan).toContain('Capacity');
    expect(plan).not.toContain('Rebalancer');
    fireEvent.click(screen.getByRole('button', { name: 'People: show its pages' }));
    const people = within(screen.getByRole('dialog', { name: 'People pages' })).getAllByRole('button').map(b => b.textContent);
    expect(people).toContain('Hiring managers');
    expect(people).not.toContain('HM friction');
  });
});

describe('AppSidebar arranged by the person', () => {
  const prefs = require('../../../services/userPreferencesService');
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsMobile = false;
    mockUser = { id: 'u-1' };
    localStorage.clear();
    resetNavLayoutStoreForTests();
    prefs.readUserPreferences.mockResolvedValue({ ok: true, prefs: { ai_enabled: true } });
    prefs.saveNavLayout.mockResolvedValue({ saved: true, rev: 1 });
  });
  afterEach(() => { mockUser = null; });

  const saved = (layout: unknown) => localStorage.setItem('platovue_nav:u-1', JSON.stringify({ layout, rev: 1, dirty: false }));
  const labels = () => screen.getAllByRole('button').map(b => b.textContent?.trim()).filter(Boolean);

  it('draws no cluster labels or rules, rearranged or not: the sections are the grouping', () => {
    saved(moveNavEntry(defaultNavLayout(NAV_CATALOG), 'diagnose:offers', 'group:people', 0));
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    expect(screen.queryByText('Funnel')).toBeNull();
    expect(document.querySelectorAll('[data-cluster]')).toHaveLength(0);
  });

  it('draws the sections and pages in the saved order, a page moved out to the top level included', async () => {
    let layout = defaultNavLayout(NAV_CATALOG);
    layout = moveNavEntry(layout, 'tab:ask-platovue', 'top', 0);
    layout = moveNavEntry(layout, 'diagnose:interview-calendar', 'top', 1);
    layout = moveNavEntry(layout, 'plan:capacity', 'group:results', 0);
    saved(layout);
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    const order = labels();
    expect(order.indexOf('Ask PlatoVue')).toBeLessThan(order.indexOf('Interview calendar'));
    expect(order.indexOf('Interview calendar')).toBeLessThan(order.indexOf('Command Center'));
    expect(order.indexOf('Command Center')).toBeLessThan(order.indexOf('Capacity'));
    expect(order.indexOf('Capacity')).toBeLessThan(order.indexOf('Overview'));
    // A page keeps opening its own page wherever it sits.
    fireEvent.click(screen.getByText('Capacity'));
    expect(defaultProps.onNavigateToSubTab).toHaveBeenCalledWith('capacity');
  });

  it('keeps a page moved to the top level, or into a section, reachable from the phone sheet', () => {
    mockIsMobile = true;
    try {
      let layout = defaultNavLayout(NAV_CATALOG);
      layout = moveNavEntry(layout, 'diagnose:offers', 'top', 0);
      layout = moveNavEntry(layout, 'tab:leader-view', 'group:plan', 0);
      saved(layout);
      render(<AppSidebar {...defaultProps} activeTab="open-req-status" />);
      fireEvent.click(screen.getByText('Offers'));
      expect(defaultProps.onNavigateToSubTab).toHaveBeenCalledWith('offers');
      expect(mockSetOpenMobile).toHaveBeenCalledWith(false);
      // Leader View sits in the Plan section, which the phone sheet does not draw.
      fireEvent.click(screen.getByText('Leader View'));
      expect(defaultProps.onTabChange).toHaveBeenCalledWith('leader-view');
    } finally {
      mockIsMobile = false;
    }
  });

  it('each fold is one sidebar row and its views are no longer rows of their own', () => {
    const rows = Object.values(NAV_CATALOG.groups).flat();
    for (const [page, fold] of Object.entries(PAGE_FOLDS)) {
      expect(rows).toContain(page);
      expect(fold.views[0].navId).toBe(page);
      for (const view of fold.views.slice(1)) expect(rows).not.toContain(view.navId);
    }
  });

  it('names each view as the sidebar named the page it was', () => {
    for (const fold of Object.values(PAGE_FOLDS)) {
      for (const view of fold.views) expect(view.label).toBe(describeNavEntry(view.navId).label);
    }
  });

  it('shows a folded page while any of its views is granted, and opens the first granted view', () => {
    mockMemberAccess = { pages: ['diagnose:velocity', 'diagnose:activity'], lockedFilters: null, hideOfferPay: false };
    try {
      render(<AppSidebar {...defaultProps} activeTab="command-center" />);
      // Each row reads as the view it opens for this member.
      expect(screen.queryByText('Bottlenecks')).toBeNull();
      fireEvent.click(screen.getByText('Velocity'));
      expect(defaultProps.onNavigateToSubTab).toHaveBeenCalledWith('velocity');
      fireEvent.click(screen.getByText('Productivity'));
      expect(defaultProps.onNavigateToSubTab).toHaveBeenCalledWith('activity');
      expect(screen.queryByText('Hiring managers')).toBeNull();
    } finally {
      mockMemberAccess = undefined;
    }
  });

  it('tucks removed pages under Removed, where they still open', () => {
    saved(removeNavEntry(removeNavEntry(defaultNavLayout(NAV_CATALOG), 'diagnose:offers'), 'tab:leader-view'));
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    const removed = screen.getByText('Removed').closest('li') as HTMLElement;
    expect(within(removed).getByText('2')).toBeTruthy();
    expect(within(removed).getByText('Offers')).toBeTruthy();
    expect(within(removed).getByText('Leader View')).toBeTruthy();
    expect(screen.getAllByText('Offers')).toHaveLength(1);
    fireEvent.click(within(removed).getByText('Leader View'));
    expect(defaultProps.onTabChange).toHaveBeenCalledWith('leader-view');
  });

  it('marks a row click as reached from the sidebar, and a Removed row as from its fold', () => {
    saved(removeNavEntry(defaultNavLayout(NAV_CATALOG), 'tab:leader-view'));
    render(<AppSidebar {...defaultProps} activeTab="plan" />);
    fireEvent.click(screen.getByText('Hiring blueprint'));
    expect(pendingNavVia()).toEqual({ via: 'sidebar', path: null });
    // The shell's navigation call gives the marker its path; the next page view takes it.
    bindNavVia('/plan/hiring-blueprint');
    expect(takeNavVia('/plan/hiring-blueprint')).toBe('sidebar');
    const removed = screen.getByText('Removed').closest('li') as HTMLElement;
    fireEvent.click(within(removed).getByText('Leader View'));
    expect(pendingNavVia()).toEqual({ via: 'sidebar_fold', path: null });
    clearNavVia();
  });

  it('customizes in place: remove, put back, reset, done, each change kept and saved', async () => {
    jest.useFakeTimers();
    try {
      render(<AppSidebar {...defaultProps} activeTab="command-center" />);
      // The icon by the group label and the labelled row at the foot of the list both open the editor.
      expect(screen.getAllByRole('button', { name: 'Customize navigation' })).toHaveLength(2);
      fireEvent.click(screen.getByTestId('customize-navigation-row'));
      const editor = await screen.findByTestId('nav-customizer');
      expect(within(editor).getByRole('button', { name: 'Reset to default' }).hasAttribute('disabled')).toBe(true);
      fireEvent.click(within(editor).getByRole('button', { name: 'Remove Offers from the navigation' }));
      const removedList = within(editor).getByRole('list', { name: 'Removed' });
      expect(within(removedList).getByText('Offers')).toBeTruthy();
      expect(JSON.parse(localStorage.getItem('platovue_nav:u-1') as string).layout.removed).toEqual(['diagnose:offers']);
      jest.advanceTimersByTime(700);
      expect(prefs.saveNavLayout).toHaveBeenCalledWith(expect.objectContaining({ removed: ['diagnose:offers'] }), 0);
      fireEvent.click(within(editor).getByRole('button', { name: 'Put Offers back' }));
      expect(within(editor).getByText('Nothing removed.')).toBeTruthy();
      fireEvent.click(within(editor).getByRole('button', { name: 'Remove the Plan section and its pages from the navigation' }));
      fireEvent.click(within(editor).getByRole('button', { name: 'Reset to default' }));
      fireEvent.click(within(editor).getByRole('button', { name: 'Reset' }));
      expect(within(editor).getByText('Nothing removed.')).toBeTruthy();
      fireEvent.click(within(editor).getByRole('button', { name: 'Done' }));
      expect(screen.queryByTestId('nav-customizer')).toBeNull();
      expect(screen.getByText('Plan')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('moves a row with the keyboard: Space picks it up, arrows step it (out of its section too), Escape puts it back', async () => {
    render(<AppSidebar {...defaultProps} activeTab="command-center" />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Customize navigation' })[0]);
    const editor = await screen.findByTestId('nav-customizer');
    const stored = () => JSON.parse(localStorage.getItem('platovue_nav:u-1') ?? 'null')?.layout ?? null;
    const handle = () => within(editor).getByRole('button', { name: 'Move Recruiter' });
    fireEvent.keyDown(handle(), { key: ' ' });
    expect(handle().getAttribute('aria-pressed')).toBe('true');
    // Recruiter opens People: one step up takes it out of the section, above it.
    fireEvent.keyDown(handle(), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(handle());
    expect(stored()).toBeNull();
    fireEvent.keyDown(handle(), { key: ' ' });
    expect(stored().top[stored().top.indexOf('group:people') - 1]).toBe('diagnose:recruiter');
    // Escape puts a lifted row back where it was.
    const offers = () => within(editor).getByRole('button', { name: 'Move Offers' });
    fireEvent.keyDown(offers(), { key: 'Enter' });
    fireEvent.keyDown(offers(), { key: 'ArrowDown' });
    fireEvent.keyDown(offers(), { key: 'Escape' });
    expect(offers().getAttribute('aria-pressed')).toBe('false');
    expect(stored().groups['group:results']).toContain('diagnose:offers');
    expect(stored().top).not.toContain('diagnose:offers');
  });
});

describe('AppSidebar Juicebox line', () => {
  const NOW = new Date('2026-09-30T15:00:00');
  const SYNCED_AT = '2026-09-30T13:00:00Z';
  const snapshot = (connection: Partial<JuiceboxConnection>, extra: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
    orgId: 'org-1', available: true,
    connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null, reauth_due_at: '2026-10-25T12:00:00Z', ...connection },
    connectionError: null, rows: [], weeks: [], rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...extra,
  });
  const REAUTH = juiceboxStatusLine(snapshot({ status: 'reauth_required' }, { weeks: [{ week_start: '2026-09-14', synced_at: SYNCED_AT, truncated: false }] }), NOW);
  const DUE_SOON = juiceboxStatusLine(snapshot({ reauth_due_at: '2026-10-02T12:00:00' }), NOW);

  beforeEach(() => { jest.clearAllMocks(); mockIsMobile = false; });

  it('reads the states that need an admin, and nothing else', () => {
    expect(REAUTH).toMatchObject({ kind: 'reauth_required', title: 'Juicebox needs a fresh sign-in', detail: 'Outreach stops at the week of Sep 14' });
    expect(DUE_SOON).toMatchObject({ kind: 'reauth_due', title: 'Juicebox sign-in due Oct 2' });
    expect(juiceboxStatusLine(snapshot({ status: 'no_analytics' }), NOW)).toMatchObject({ kind: 'no_analytics' });
    expect(juiceboxStatusLine(snapshot({ last_synced_at: null, last_sync_started_at: '2026-09-30T14:58:00' }), NOW)).toMatchObject({ kind: 'first_sync' });
    // Healthy, not connected, or not available: nothing to say.
    expect(juiceboxStatusLine(snapshot({}), NOW)).toBeNull();
    expect(juiceboxStatusLine(snapshot({ connected: false }), NOW)).toBeNull();
    expect(juiceboxStatusLine({ ...snapshot({}), available: false }, NOW)).toBeNull();
  });

  it('is hidden for members', () => {
    render(<AppSidebar {...defaultProps} isOrgAdmin={false} juiceboxStatus={REAUTH} onOpenJuicebox={jest.fn()} />);
    expect(screen.queryByText('Juicebox needs a fresh sign-in')).toBeNull();
  });

  it('is hidden when there is nothing to do', () => {
    render(<AppSidebar {...defaultProps} isOrgAdmin juiceboxStatus={null} onOpenJuicebox={jest.fn()} />);
    expect(screen.queryByRole('button', { name: /Juicebox/ })).toBeNull();
  });

  it.each([
    ['a sign-in is needed', REAUTH, 'Juicebox needs a fresh sign-in. Outreach stops at the week of Sep 14. Open Juicebox settings'],
    ['a sign-in falls due soon', DUE_SOON, 'Juicebox sign-in due Oct 2. Sign in again to keep outreach syncing. Open Juicebox settings'],
  ])('shows for admins when %s, naming the state and where it goes', (_label, status, name) => {
    mockIsMobile = true;
    const onOpenJuicebox = jest.fn();
    render(<AppSidebar {...defaultProps} isOrgAdmin juiceboxStatus={status} onOpenJuicebox={onOpenJuicebox} />);
    const line = screen.getByRole('button', { name });
    expect(line.className).toContain('min-h-[44px]');
    expect(line.className).toContain('border-t border-sidebar-border');
    fireEvent.click(line);
    expect(onOpenJuicebox).toHaveBeenCalledTimes(1);
    expect(mockSetOpenMobile).toHaveBeenCalledWith(false);
  });

  it('shows a dot with the same name on the collapsed rail', () => {
    render(<JuiceboxStatusLine status={REAUTH!} collapsed onOpen={jest.fn()} />);
    const dot = screen.getByRole('button', { name: 'Juicebox needs a fresh sign-in. Outreach stops at the week of Sep 14. Open Juicebox settings' });
    expect(dot.getAttribute('title')).toBe(dot.getAttribute('aria-label'));
    expect(dot.textContent).toBe('');
    expect(dot.className).toContain('min-h-[44px]');
  });
});

describe('AppSidebar top-level names', () => {
  it('reads Open req status, Leader View and Ask PlatoVue in full ink like the sections', () => {
    mockIsMobile = false;
    render(<AppSidebar {...defaultProps} />);
    for (const name of ['Open req status', 'Leader View', 'Ask PlatoVue']) {
      expect(screen.getByText(name).className).not.toContain('text-muted-foreground');
    }
  });
});

describe('AppSidebar Benchmarks entry', () => {
  it('is shown to a super admin and opens the benchmarks tab', () => {
    const onTabChange = jest.fn();
    render(<AppSidebar {...defaultProps} onTabChange={onTabChange} isSuperAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Benchmarks' }));
    expect(onTabChange).toHaveBeenCalledWith('benchmarks');
  });

  it('sits with Organizations under a PlatoVue staff eyebrow, on desktop and in the phone sheet', () => {
    mockIsMobile = false;
    const { unmount } = render(<AppSidebar {...defaultProps} isSuperAdmin />);
    expect(screen.getByTestId('staff-eyebrow').textContent).toBe('PlatoVue staff');
    unmount();
    mockIsMobile = true;
    render(<AppSidebar {...defaultProps} isSuperAdmin />);
    expect(screen.getByTestId('staff-eyebrow').textContent).toBe('PlatoVue staff');
    mockIsMobile = false;
  });

  it('is not shown to anyone else', () => {
    render(<AppSidebar {...defaultProps} isOrgAdmin />);
    expect(screen.queryByRole('button', { name: 'Benchmarks' })).toBeNull();
  });
});

describe('AppSidebar Organizations entry', () => {
  it('is shown to a super admin and opens the organizations tab', () => {
    const onTabChange = jest.fn();
    render(<AppSidebar {...defaultProps} onTabChange={onTabChange} isSuperAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Organizations' }));
    expect(onTabChange).toHaveBeenCalledWith('organizations');
  });

  it('is not shown to anyone else', () => {
    render(<AppSidebar {...defaultProps} isOrgAdmin />);
    expect(screen.queryByRole('button', { name: 'Organizations' })).toBeNull();
  });
});
