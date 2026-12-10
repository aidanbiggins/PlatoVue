/**
 * Back on a page of one thing steps back in the history, named after the page
 * that opened it, so the opener comes back as it was (its own Back included):
 * two pages that open each other never send Back forward and around. A fresh
 * tab has no history: Back goes to the named opener, else the fallback.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { entityBackTarget, hasInAppHistory } from '../entityBack';
import { EntityBack } from '../EntityPageShell';

const FALLBACK = { label: 'Back to Hiring managers', to: '/diagnose/hiring-managers' };
const RECRUITER = '/diagnose/recruiter/rec-1?range=90';
const HM = '/diagnose/hiring-managers/gh-hm-8';
const ROLE = '/open-req-status/gh-job-1';

let here: { path: string; state: unknown } | null = null;
function Probe() {
  const location = useLocation();
  here = { path: `${location.pathname}${location.search}`, state: location.state };
  return null;
}

beforeEach(() => { here = null; });

describe('entityBackTarget', () => {
  it('steps back when there is a history, named after the opener when it said so', () => {
    expect(entityBackTarget({ from: HM, fromLabel: 'Hank Manager' }, 'k2', FALLBACK)).toEqual({ label: 'Back to Hank Manager', to: -1 });
    expect(entityBackTarget(null, 'k2', FALLBACK)).toEqual({ label: 'Back', to: -1 });
    expect(entityBackTarget({ from: HM }, 'k2', FALLBACK)).toEqual({ label: 'Back', to: -1 });
  });

  it('on a fresh tab goes to the named opener, else the fallback', () => {
    expect(entityBackTarget({ from: HM, fromLabel: 'Hank Manager' }, 'default', FALLBACK)).toEqual({ label: 'Back to Hank Manager', to: HM });
    expect(entityBackTarget(undefined, 'default', FALLBACK)).toEqual(FALLBACK);
  });
});

describe('EntityBack', () => {
  it('walks back through the pages that opened each other, each with its own Back, never forward', () => {
    // Recruiter → hiring manager page → role page, each opener named in the state.
    render(
      <MemoryRouter
        initialEntries={[
          RECRUITER,
          { pathname: HM, state: { from: RECRUITER, fromLabel: 'Recruiter' } },
          { pathname: ROLE, state: { from: HM, fromLabel: 'Hank Manager' } },
        ]}
        initialIndex={2}
      >
        <Routes><Route path="*" element={<><EntityBack fallback={FALLBACK} /><Probe /></>} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back to Hank Manager' }));
    // The hiring manager page as it was opened: its own Back still names the recruiter page.
    expect(here).toEqual({ path: HM, state: { from: RECRUITER, fromLabel: 'Recruiter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back to Recruiter' }));
    expect(here?.path).toBe(RECRUITER);
  });

  it('on a fresh tab opens the named opener', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: ROLE, state: { from: HM, fromLabel: 'Hank Manager' } }]}>
        <Routes><Route path="*" element={<><EntityBack fallback={FALLBACK} /><Probe /></>} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back to Hank Manager' }));
    expect(here?.path).toBe(HM);
  });
});

describe('hasInAppHistory', () => {
  afterEach(() => window.history.replaceState(null, ''));
  it("reads the browser router's entry index: a replace on a tab's first page never counts as a history", () => {
    window.history.replaceState({ usr: null, key: 'r3k', idx: 0 }, '');
    expect(hasInAppHistory('r3k')).toBe(false);
    expect(entityBackTarget({ from: HM, fromLabel: 'Hank Manager' }, 'r3k', FALLBACK)).toEqual({ label: 'Back to Hank Manager', to: HM });
    window.history.replaceState({ usr: null, key: 'r3k', idx: 2 }, '');
    expect(hasInAppHistory('r3k')).toBe(true);
  });
  it('falls back to the location key outside a browser router', () => {
    expect(hasInAppHistory('default')).toBe(false);
    expect(hasInAppHistory('k2')).toBe(true);
  });
});
