/**
 * Theme Context - Manages light/dark/system theme preference
 *
 * Persists to localStorage and applies the correct class to document.documentElement
 */

import React, { createContext, useContext, useEffect, useLayoutEffect, useState, useCallback } from 'react';
import { flushSync } from 'react-dom';

export type Theme = 'light' | 'dark' | 'system';

/** Where the switch happened on screen, so the new theme can spread out from it. */
export interface ThemeOrigin { x: number; y: number }

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme, origin?: ThemeOrigin) => void;
  /** The theme shown while the visitor has stored no choice (see useSystemThemeUntilChosen). */
  setDefaultTheme: (theme: 'dark' | 'system') => void;
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { ready: Promise<void> };
};

/**
 * Change the theme as an event, not a flip: the new theme spreads from the
 * switch in a circle over about half a second (View Transitions API). A
 * browser without the API, or a user who asked for reduced motion, gets the
 * plain change.
 */
function withThemeTransition(origin: ThemeOrigin | undefined, change: () => void): void {
  const doc = document as ViewTransitionDocument;
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!doc.startViewTransition || reduce) { change(); return; }
  const x = origin?.x ?? window.innerWidth / 2;
  const y = origin?.y ?? window.innerHeight / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const transition = doc.startViewTransition(() => { flushSync(change); });
  transition.ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 620, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => { /* the change already applied; only the reveal was lost */ });
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const STORAGE_KEY = 'platovue_theme';

function getSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** The visitor's stored choice, or null when they have made none. */
function getStoredTheme(): Theme | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      return stored;
    }
  } catch (e) {
    console.error('Failed to read theme from localStorage:', e);
  }
  return null;
}

/**
 * The theme with no stored choice. Dark is the app's default. The public
 * pages (landing, About, Privacy) follow the OS until the visitor picks one:
 * index.html's boot script marks a first paint that did so with
 * data-theme-default="system", so the first render here agrees with it.
 */
function getInitialDefaultTheme(): 'dark' | 'system' {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme-default') === 'system' ? 'system' : 'dark';
}

/** The page background (--background) per theme, so the browser chrome and
 *  the iOS home-screen status bar match the app instead of a fixed navy. */
export const THEME_COLOR: Record<'light' | 'dark', string> = { light: '#ffffff', dark: '#020817' };

function applyTheme(resolvedTheme: 'light' | 'dark') {
  const root = document.documentElement;
  if (resolvedTheme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  // index.html ships a light/dark pair keyed on the OS scheme; the app's own
  // choice can differ from the OS, so both are pinned to the theme shown.
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => {
    meta.setAttribute('content', THEME_COLOR[resolvedTheme]);
  });
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [stored, setStored] = useState<Theme | null>(() => getStoredTheme());
  const [defaultTheme, setDefaultTheme] = useState<'dark' | 'system'>(() => getInitialDefaultTheme());
  const theme: Theme = stored ?? defaultTheme;
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() => (theme === 'system' ? getSystemTheme() : theme));

  // Apply theme on mount and when theme changes
  useEffect(() => {
    const resolved = theme === 'system' ? getSystemTheme() : theme;
    setResolvedTheme(resolved);
    applyTheme(resolved);
  }, [theme]);

  // Listen for system theme changes
  useEffect(() => {
    if (theme !== 'system' || typeof window.matchMedia !== 'function') return;

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      const newResolved = e.matches ? 'dark' : 'light';
      setResolvedTheme(newResolved);
      applyTheme(newResolved);
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [theme]);

  const setTheme = useCallback((newTheme: Theme, origin?: ThemeOrigin) => {
    withThemeTransition(origin, () => {
      setStored(newTheme);
      applyTheme(newTheme === 'system' ? getSystemTheme() : newTheme);
    });
    try {
      localStorage.setItem(STORAGE_KEY, newTheme);
    } catch (e) {
      console.error('Failed to save theme to localStorage:', e);
    }
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, setDefaultTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

/**
 * For the public pages (landing, About, Privacy): while the visitor has stored
 * no theme, follow the OS scheme instead of the app's dark default. Nothing is
 * written to storage, and leaving the page hands the default back to dark, so
 * the app itself still opens dark for anyone who never chose.
 */
export function useSystemThemeUntilChosen(): void {
  const setDefaultTheme = useContext(ThemeContext)?.setDefaultTheme;
  useLayoutEffect(() => {
    if (!setDefaultTheme) return undefined;
    setDefaultTheme('system');
    return () => setDefaultTheme('dark');
  }, [setDefaultTheme]);
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
