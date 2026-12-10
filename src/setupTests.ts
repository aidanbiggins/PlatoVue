// Jest setup (CRA loads src/setupTests automatically). Mirrors the app entry:
// weeks run Monday to Sunday, so a test computes weeks the way the app does.
import './weekStart';

// The type check does not load Jest's types; this file only needs jest.mock.
declare const jest: { mock: (name: string, factory: () => unknown, options?: { virtual?: boolean }) => void };

// Jest 27 cannot resolve package "exports" sub-paths such as
// @vercel/analytics/react; tests never send page views anyway.
jest.mock('@vercel/analytics/react', () => ({ Analytics: () => null }), { virtual: true });
