/**
 * The landing's shell: the exact positioning lines, the two ways in, one
 * "Example data" label per frame, the footer's links and the Greenhouse
 * line once. The demos are their own chunks and are stubbed here
 * (landingDemos.test.tsx renders the real ones).
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '../../../contexts/ThemeContext';
import { LandingPage } from '../LandingPage';

jest.mock('../../LogoHero', () => ({ LogoHero: () => <span>PLATOVUE</span> }));
jest.mock('../../SEO', () => ({ SEO: () => null }));
jest.mock('../demo/OpenReqsDemo', () => ({ __esModule: true, default: () => <p>open reqs demo</p> }));
jest.mock('../demo/InterviewsDemo', () => ({ __esModule: true, default: () => <p>interviews demo</p> }));
jest.mock('../demo/RolePageDemo', () => ({ __esModule: true, default: () => <p>role page demo</p> }));
jest.mock('../demo/HiresStartsDemo', () => ({ __esModule: true, default: () => <p>hires demo</p> }));
jest.mock('../demo/LeaderDemo', () => ({ __esModule: true, default: () => { throw new Error('leader demo failed'); } }));

const H1 = 'Your ATS holds your records. PlatoVue shows what to do next.';
const SOURCES = 'Live sync with Greenhouse today. Import from any other ATS with a CSV or Excel export.';
const TRADEMARK = 'Greenhouse is a trademark of its owner.';

beforeEach(() => {
  try { window.sessionStorage.clear(); window.localStorage.clear(); } catch { /* ignore */ }
  HTMLElement.prototype.scrollIntoView = jest.fn();
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }));
  window.IntersectionObserver = jest.fn().mockImplementation(callback => ({
    observe: (element: Element) => callback([{ isIntersecting: true, target: element, boundingClientRect: { top: 0 } }]),
    disconnect: jest.fn(),
    unobserve: jest.fn(),
  })) as unknown as typeof IntersectionObserver;
});

/** Stands in for the sign-in screen and says where it was opened. */
function LoginProbe() {
  const location = useLocation();
  return <h1>{`Login at ${location.pathname}${location.search}`}</h1>;
}

async function showLanding() {
  // The demo that fails is meant to: its boundary keeps the skeleton.
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const view = render(
    <ThemeProvider>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
  await screen.findByText('hires demo');
  await act(async () => { await Promise.resolve(); });
  error.mockRestore();
  return view;
}

it('says the positioning line and where the data comes from, exactly', async () => {
  await showLanding();
  expect(screen.getAllByRole('main')).toHaveLength(1);
  const h1 = screen.getByRole('heading', { level: 1 });
  expect(h1.textContent).toBe(H1);
  expect(screen.getByText(SOURCES).tagName).toBe('P');
});

it('sends every Get started free to sign-up and every Sign in to sign-in', async () => {
  await showLanding();
  const up = screen.getAllByRole('link', { name: 'Get started free' });
  expect(up).toHaveLength(3); // nav, hero, closing band
  up.forEach(link => expect(link.getAttribute('href')).toBe('/login?mode=signup'));
  const signIn = screen.getAllByRole('link', { name: 'Sign in' });
  expect(signIn).toHaveLength(3);
  signIn.forEach(link => expect(link.getAttribute('href')).toBe('/login'));
  expect(screen.queryByText(/walkthrough|book a demo|book a call/i)).toBeNull();
  fireEvent.click(up[1]);
  expect(screen.getByRole('heading', { name: 'Login at /login?mode=signup' })).toBeTruthy();
});

it('says how a new account is made under the hero and closing buttons', async () => {
  await showLanding();
  const lines = screen.getAllByTestId('signup-doors');
  expect(lines).toHaveLength(2);
  lines.forEach(line => expect(line.textContent).toBe('Create your account with Google.'));
});

it('shows five screens, each labelled Example data once', async () => {
  await showLanding();
  const frames = ['frame-open-reqs', 'frame-interviews', 'frame-role-page', 'frame-hires', 'frame-leaders'].map(id => screen.getByTestId(id));
  for (const frame of frames) expect(within(frame).getAllByText('Example data')).toHaveLength(1);
  expect(screen.getAllByText('Example data')).toHaveLength(5);
  expect(screen.queryByText(/illustrative/i)).toBeNull();
  expect(within(frames[0]).getByText('Open req status')).toBeTruthy();
  expect(within(frames[1]).getByText('Interview calendar')).toBeTruthy();
  expect(within(frames[2]).getByText('Role page · Senior Backend Engineer')).toBeTruthy();
  expect(within(frames[3]).getByText('Command Center')).toBeTruthy();
  expect(within(frames[4]).getByText('Leader View')).toBeTruthy();
  // The hero's screen mounts once the page has loaded; its skeleton holds the place until then.
  expect(await within(frames[0]).findByText('open reqs demo')).toBeTruthy();
});

it('sets each screen in one still pane of glass: no tilt, no moving light, the hero alone with a glow under it', async () => {
  await showLanding();
  const frames = ['frame-open-reqs', 'frame-interviews', 'frame-role-page', 'frame-hires', 'frame-leaders'].map(id => screen.getByTestId(id));
  for (const frame of frames) {
    const pane = frame.querySelector('.lp-pane')!;
    expect(pane).not.toBeNull();
    // The screen sits inside the pane whole, and nothing from the old tilt remains to mark it.
    expect(pane.querySelector('.lp-demo')).not.toBeNull();
    expect(frame.hasAttribute('data-tilt')).toBe(false);
    expect(frame.querySelector('.lp-slab, .lp-sheen, .lp-spot, .lp-cast, [data-near], [data-flat]')).toBeNull();
    expect((pane as HTMLElement).style.transform).toBe('');
  }
  expect(document.documentElement.hasAttribute('data-lp-glass')).toBe(false);
  expect(frames.map(frame => frame.querySelector('.lp-floor') !== null)).toEqual([true, false, false, false, false]);
  expect(frames[0].querySelector('.lp-floor')!.getAttribute('aria-hidden')).toBe('true');
});

it('keeps the skeleton when a demo fails, and the rest of the page stands', async () => {
  await showLanding();
  const leader = screen.getByTestId('frame-leaders');
  expect(leader.querySelector('.lp-skeleton')).not.toBeNull();
  expect(screen.getByText('hires demo')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Free. See your own data on these screens.' })).toBeTruthy();
});

it('says the three trust lines', async () => {
  await showLanding();
  for (const line of ['Tap or click a count to see the records behind it.', 'A missing date shows as N/A. We never fill one in.', 'PlatoVue never adds candidate names to AI requests, shared links, or downloads.']) {
    expect(screen.getByText(line)).toBeTruthy();
  }
});

it('links About and Privacy, no Terms, and credits Greenhouse once', async () => {
  const view = await showLanding();
  const footer = view.container.querySelector('footer') as HTMLElement;
  expect(within(footer).getByRole('link', { name: 'About' }).getAttribute('href')).toBe('/about');
  expect(within(footer).getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy');
  expect(screen.queryByRole('link', { name: /terms/i })).toBeNull();
  expect(view.container.textContent!.split(TRADEMARK).length - 1).toBe(1);
});

it('says it is open source and used at your own risk: above the headline, in its own section with the code and license, and in the footer', async () => {
  const view = await showLanding();
  expect(screen.getByRole('link', { name: 'Open source · Use at your own risk' }).getAttribute('href')).toBe('#open-source');
  const section = view.container.querySelector('#open-source') as HTMLElement;
  expect(within(section).getByRole('heading', { level: 2 }).textContent).toBe('Open source. Use it at your own risk.');
  expect(within(section).getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['No support', 'No guarantees', 'You decide what to connect']);
  const code = within(section).getByRole('link', { name: 'See the code on GitHub' });
  expect(code.getAttribute('href')).toBe('https://github.com/aidanbiggins/PlatoVue');
  expect(code.getAttribute('rel')).toBe('noopener noreferrer');
  expect(within(section).getByRole('link', { name: 'Read the MIT license' }).getAttribute('href')).toBe('https://github.com/aidanbiggins/PlatoVue/blob/main/LICENSE');
  expect(within(view.container.querySelector('footer') as HTMLElement).getByText(/no support and no guarantees/)).toBeTruthy();
});

it('has no section links in the bar across the top', async () => {
  await showLanding();
  const nav = screen.getByRole('navigation', { name: 'Main navigation' });
  const hrefs = within(nav).getAllByRole('link').map(link => link.getAttribute('href'));
  expect(hrefs).toEqual(['/', '/login', '/login?mode=signup']);
});
