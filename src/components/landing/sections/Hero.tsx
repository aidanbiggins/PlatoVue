/**
 * The first screen: that it is open source and used at your own risk (the
 * section below says what that means), the positioning line, where the data comes from, the two
 * ways in, one plain line on how to read the table, and Open req status itself,
 * loaded from the app on example data.
 * The H1 is the LCP element and paints in its final state.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { SIGN_IN_PATH, SIGN_UP_PATH } from '../landingLabels';
import { BUTTON, CHIP, CHIP_IDLE } from '../landingUi';
import { signupDoorsLine, useSignupDoors } from '../../../lib/signupDoors';
import { DemoFrame } from '../DemoFrame';

export function Hero({ Demo }: { Demo: React.LazyExoticComponent<React.ComponentType> }) {
  const doors = useSignupDoors();
  return (
    <section id="top" aria-labelledby="hero-h1" className="relative pb-8 pt-10 md:pt-20" data-hero>
      <div className="lp-container">
        <div className="mx-auto max-w-4xl text-center">
          <a href="#open-source" className="mb-4 inline-flex min-h-[44px] items-center rounded-full no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <span className={`${CHIP} ${CHIP_IDLE} px-3 py-1 text-sm`}>Open source · Use at your own risk</span>
          </a>
          <h1 id="hero-h1" className="lp-h1">
            <span className="text-muted-foreground">Your ATS holds your records.</span>{' '}
            <span>PlatoVue shows what to do next.</span>
          </h1>
          <p id="hero-sources" className="mx-auto mb-0 mt-6 max-w-2xl text-lg text-muted-foreground md:text-xl">Live sync with Greenhouse today. Import from any other ATS with a CSV or Excel export.</p>
          <div className="mt-8 flex flex-col justify-center gap-3 md:flex-row">
            <Link to={SIGN_UP_PATH} className={`${BUTTON.primary} h-12 w-full px-6 md:w-auto`}>Get started free</Link>
            <Link to={SIGN_IN_PATH} className={`${BUTTON.secondary} h-12 w-full md:w-auto`}>Sign in</Link>
          </div>
          <p className="mb-0 mt-3 text-sm text-muted-foreground" data-testid="signup-doors">{signupDoorsLine(doors)}</p>
        </div>
        <p id="open-roles-caption" className="mx-auto mb-0 mt-8 max-w-5xl text-center text-base text-muted-foreground [text-wrap:balance] md:mt-7">Each row is an open role. See how many people are at each step, the share who move on, and who has waited too long.</p>
        <div id="open-roles" className="relative mt-4 scroll-mt-24">
          <div aria-hidden="true" className="lp-hero-glow" />
          <DemoFrame title="Open req status" height={{ base: 646, md: 1512, xl: 700 }} Demo={Demo} eager testId="frame-open-reqs" bodyClassName="p-0 xl:p-6" skipTo="interviews" glow />
        </div>
      </div>
    </section>
  );
}
