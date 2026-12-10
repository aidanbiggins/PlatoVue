// About and Privacy wear the landing's shell: its header with the gold Get started free,
// its footer with the theme switch, and the visitor's theme, never a forced dark.
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '../../../contexts/ThemeContext';
import { AboutPage } from '../AboutPage';
import { PrivacyPage } from '../PrivacyPage';

jest.mock('../../LogoHero', () => ({ LogoHero: () => <span>PLATOVUE</span> }));
jest.mock('../../SEO', () => ({ SEO: () => null }));

let osDark = false;
beforeEach(() => {
  osDark = false;
  window.localStorage.clear();
  document.documentElement.classList.remove('dark');
  window.scrollTo = jest.fn();
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: query.includes('prefers-color-scheme: dark') ? osDark : false,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }));
});

function show(path: '/about' | '/privacy') {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/about" element={<AboutPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/" element={<h1>Landing</h1>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

it.each(['/about', '/privacy'] as const)('%s has the landing header, one headline and the footer theme switch', path => {
  show(path);
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  const header = screen.getByRole('navigation', { name: 'Main navigation' });
  const start = within(header).getByRole('link', { name: 'Get started free' });
  expect(start.className).toContain('brand-action');
  expect(start.getAttribute('href')).toBe('/login?mode=signup');
  expect(within(header).getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
  expect(within(header).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/', '/login', '/login?mode=signup']);
  expect(screen.getByRole('group', { name: 'Theme' })).toBeTruthy();
});

it.each(['/about', '/privacy'] as const)('%s opens dark on a light OS and keeps the visitor’s choice (owner, 2026-10-08)', path => {
  show(path);
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Light' }));
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(window.localStorage.getItem('platovue_theme')).toBe('light');
});

it('the mark goes back to the landing', () => {
  show('/about');
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'PlatoVue home' }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Landing');
});
