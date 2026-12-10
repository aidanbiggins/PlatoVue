// The signed-out front door: with no stored session, / paints the landing
// page while the auth check is still running; with one, it waits behind the
// spinner and the app shell loads.
import React from 'react';
import { render, screen } from '@testing-library/react';
import App, { sessionMayExist } from '../App';

let mockAuth = { user: null, supabaseUser: null, loading: true, orgLoading: false };

jest.mock('../contexts/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => mockAuth,
}));
jest.mock('../components/landing/LandingPage', () => ({
  LandingPage: () => require('react').createElement('h1', null, 'Your ATS holds your records. PlatoVue shows what to do next.'),
}));

beforeEach(() => {
  mockAuth = { user: null, supabaseUser: null, loading: true, orgLoading: false };
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

it('shows the landing page at once when no session is stored, even while auth loads', () => {
  render(<App />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Your ATS holds your records. PlatoVue shows what to do next.');
  expect(screen.queryByText('Loading...')).toBeNull();
});

it('waits behind the spinner when a session is stored', () => {
  window.localStorage.setItem('plato-vue-auth', '{"access_token":"x"}');
  render(<App />);
  expect(screen.getByText('Loading...')).toBeTruthy();
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
});

it('reads a session arriving in the URL as one on its way', () => {
  expect(sessionMayExist()).toBe(false);
  window.history.replaceState(null, '', '/#access_token=abc&refresh_token=def');
  expect(sessionMayExist()).toBe(true);
  window.history.replaceState(null, '', '/?code=123');
  expect(sessionMayExist()).toBe(true);
});

it('shows the landing page once auth settles with no user', () => {
  mockAuth = { ...mockAuth, loading: false };
  render(<App />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Your ATS holds your records.');
});
