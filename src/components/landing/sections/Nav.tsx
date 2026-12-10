import React from 'react';
import { Link } from 'react-router-dom';
import { LogoHero } from '../../LogoHero';
import { SIGN_IN_PATH, SIGN_UP_PATH } from '../landingLabels';
import { BUTTON } from '../landingUi';

/**
 * The bar across the top of the public pages: the mark home, Sign in, and
 * the free sign-up. No section links: the page is short enough to scroll.
 */
export function Nav() {
  return (
    <header className="sticky top-[env(safe-area-inset-top,0px)] z-[100] h-16 border-b border-border bg-background/80 backdrop-blur-xl">
      <nav aria-label="Main navigation" className="lp-container flex h-16 items-center justify-between gap-2">
        <Link to="/" aria-label="PlatoVue home" className="lp-nav-logo flex min-h-[44px] shrink-0 items-center rounded-lg text-foreground no-underline">
          <LogoHero size="sm" animated={false} tone="adaptive" />
        </Link>
        <div className="flex items-center gap-1 md:gap-3">
          <Link to={SIGN_IN_PATH} className={`${BUTTON.ghost} whitespace-nowrap px-2 md:px-4`}>Sign in</Link>
          <Link to={SIGN_UP_PATH} className={`${BUTTON.primary} whitespace-nowrap px-3 md:px-4`}>Get started free</Link>
        </div>
      </nav>
    </header>
  );
}
