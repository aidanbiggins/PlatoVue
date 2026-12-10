// The browser chrome (and the iOS home-screen status bar) follows the theme
// the app shows, not the OS scheme alone: index.html ships a light/dark pair
// of theme-color metas and ThemeContext pins both to the theme in use.

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider, useTheme, useSystemThemeUntilChosen, THEME_COLOR } from '../ThemeContext';

function Switch() {
  const { theme, setTheme } = useTheme();
  return <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme}</button>;
}

const themeColors = () =>
  Array.from(document.querySelectorAll('meta[name="theme-color"]')).map(meta => meta.getAttribute('content'));

beforeEach(() => {
  document.head.innerHTML =
    '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">' +
    '<meta name="theme-color" content="#020817" media="(prefers-color-scheme: dark)">';
  window.localStorage.clear();
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }));
});

it('pins every theme-color meta to the stored theme, whatever the OS scheme', () => {
  window.localStorage.setItem('platovue_theme', 'dark');
  render(<ThemeProvider><Switch /></ThemeProvider>);
  expect(themeColors()).toEqual([THEME_COLOR.dark, THEME_COLOR.dark]);
});

it('follows a theme switch', () => {
  window.localStorage.setItem('platovue_theme', 'dark');
  render(<ThemeProvider><Switch /></ThemeProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'dark' }));
  expect(themeColors()).toEqual([THEME_COLOR.light, THEME_COLOR.light]);
  expect(document.documentElement.classList.contains('dark')).toBe(false);
});

it('matches the page background tokens', () => {
  // --background: 0 0% 100% (light) and 222.2 84% 4.9% (dark) in index.css.
  expect(THEME_COLOR).toEqual({ light: '#ffffff', dark: '#020817' });
});

// Dark is the app's default; the public pages follow the OS until a choice is stored.
describe('with no stored choice', () => {
  const osPrefers = (scheme: 'light' | 'dark') => {
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-color-scheme: dark') ? scheme === 'dark' : false,
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }));
  };
  function PublicPage() {
    useSystemThemeUntilChosen();
    return <Switch />;
  }
  beforeEach(() => document.documentElement.classList.remove('dark'));
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme-default');
    document.documentElement.classList.remove('dark');
  });

  it('the app opens dark on a light OS', () => {
    osPrefers('light');
    render(<ThemeProvider><Switch /></ThemeProvider>);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('a public page follows a light OS, writes nothing, and hands dark back on leaving', () => {
    osPrefers('light');
    const view = render(<ThemeProvider><PublicPage /></ThemeProvider>);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(screen.getByRole('button').textContent).toBe('system');
    expect(window.localStorage.getItem('platovue_theme')).toBeNull();
    view.rerender(<ThemeProvider><Switch /></ThemeProvider>);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('a public page stays dark on a dark OS', () => {
    osPrefers('dark');
    render(<ThemeProvider><PublicPage /></ThemeProvider>);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('a stored choice wins on a public page', () => {
    osPrefers('light');
    window.localStorage.setItem('platovue_theme', 'dark');
    render(<ThemeProvider><PublicPage /></ThemeProvider>);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('agrees with a first paint the boot script resolved from the OS', () => {
    osPrefers('light');
    document.documentElement.setAttribute('data-theme-default', 'system');
    render(<ThemeProvider><Switch /></ThemeProvider>);
    expect(screen.getByRole('button').textContent).toBe('system');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});

// The boot script in index.html paints the first frame; it must agree with the rules above.
describe('index.html boot script', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = require('fs') as typeof import('fs');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const path = require('path') as typeof import('path');
  const html = fs.readFileSync(path.resolve(__dirname, '../../../public/index.html'), 'utf8');
  const source = html.split('<script>').find(chunk => chunk.includes('platovue_theme'))!.split('</script>')[0];
  const boot = (pathname: string, os: 'light' | 'dark', storage: Record<string, string> = {}) => {
    document.documentElement.className = '';
    document.documentElement.removeAttribute('data-theme-default');
    window.localStorage.clear();
    Object.entries(storage).forEach(([key, value]) => window.localStorage.setItem(key, value));
    window.history.pushState({}, '', pathname);
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({ matches: query.includes('dark') && os === 'dark', media: query }));
    // eslint-disable-next-line no-new-func
    new Function(source)();
    return { dark: document.documentElement.classList.contains('dark'), system: document.documentElement.getAttribute('data-theme-default') === 'system' };
  };
  afterAll(() => { window.history.pushState({}, '', '/'); document.documentElement.removeAttribute('data-theme-default'); });

  it('a first visit paints dark on any OS, the public pages included (owner, 2026-10-08)', () => {
    expect(boot('/', 'light')).toEqual({ dark: true, system: false });
    expect(boot('/about', 'light')).toEqual({ dark: true, system: false });
    expect(boot('/privacy', 'light')).toEqual({ dark: true, system: false });
    expect(boot('/', 'dark')).toEqual({ dark: true, system: false });
  });

  it('a stored "system" choice follows the OS', () => {
    expect(boot('/', 'light', { platovue_theme: 'system' })).toEqual({ dark: false, system: false });
    expect(boot('/about', 'dark', { platovue_theme: 'system' })).toEqual({ dark: true, system: false });
  });

  it('the app keeps dark: "/" with a session to restore, and every other path', () => {
    expect(boot('/', 'light', { 'plato-vue-auth': '{}' })).toEqual({ dark: true, system: false });
    expect(boot('/login', 'light')).toEqual({ dark: true, system: false });
  });

  it('a stored choice wins everywhere', () => {
    expect(boot('/', 'light', { platovue_theme: 'dark' })).toEqual({ dark: true, system: false });
    expect(boot('/', 'dark', { platovue_theme: 'light' })).toEqual({ dark: false, system: false });
  });
});
