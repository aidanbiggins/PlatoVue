// About Page Smoke Tests - Verifies the About page component exists and exports correctly

import * as fs from 'fs';
import * as path from 'path';
import { AboutPage } from '../AboutPage';
import { SIGN_IN_PATH, SIGN_UP_PATH } from '../landingLabels';

describe('About Page Smoke Tests', () => {
  describe('Component Export', () => {
    it('should export AboutPage component', () => {
      expect(AboutPage).toBeDefined();
      expect(typeof AboutPage).toBe('function');
    });

    it('should be a valid React component (function that can be called)', () => {
      // AboutPage should be a function component
      expect(AboutPage.name).toBe('AboutPage');
    });
  });

  // The landing redesign (2026-10-07) removed claims the product does not back;
  // 'Get Started Free' came back as true once sign-up was opened (2026-10-08).
  describe('Claims', () => {
    const source = fs.readFileSync(path.join(__dirname, '../AboutPage.tsx'), 'utf8');

    it.each(['CSV-only', '10 seconds', 'confidence score', 'walkthrough', 'invite-only'])('no longer says "%s"', banned => {
      expect(source).not.toContain(banned);
    });

    // PlatoVue is free and self-serve (owner, 2026-10-08): the call to action is
    // the real sign-up, with Sign in beside it for members.
    it('sends Get started free to sign-up and Sign in to sign-in', () => {
      expect(source).toMatch(/<Link to=\{SIGN_UP_PATH\}[^>]*>\s*Get started free/);
      expect(source).toMatch(/<Link to=\{SIGN_IN_PATH\}[^>]*>Sign in<\/Link>/);
      expect(SIGN_UP_PATH).toBe('/login?mode=signup');
      expect(SIGN_IN_PATH).toBe('/login');
    });

    it('says how a new account is made, from the Auth settings', () => {
      expect(source).toContain('{signupDoorsLine(doors)}');
      expect(source).toContain('useSignupDoors()');
    });
  });
});
