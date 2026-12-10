import React from 'react';
import { Link } from 'react-router-dom';
import { SIGN_IN_PATH, SIGN_UP_PATH } from '../landingLabels';
import { BUTTON } from '../landingUi';
import { signupDoorsLine, useSignupDoors } from '../../../lib/signupDoors';

export function Closing() {
  const doors = useSignupDoors();
  return (
    <section id="access" aria-labelledby="access-title" className="pb-14 pt-6 md:pb-20 md:pt-8">
      <div className="lp-container">
        <div className="glass-panel lp-glow rounded-2xl p-8 text-center md:p-12">
          <h2 id="access-title" className="m-0 text-3xl font-semibold leading-[1.1] tracking-[-0.03em] text-foreground md:text-[2.5rem]">Free. See your own data on these screens.</h2>
          <div className="mt-8 flex flex-col justify-center gap-3 md:flex-row">
            <Link to={SIGN_UP_PATH} className={`${BUTTON.primary} h-12 w-full px-6 md:w-auto`}>Get started free</Link>
            <Link to={SIGN_IN_PATH} className={`${BUTTON.secondary} h-12 w-full md:w-auto`}>Sign in</Link>
          </div>
          <p className="mb-0 mt-3 text-sm text-muted-foreground" data-testid="signup-doors">{signupDoorsLine(doors)}</p>
        </div>
      </div>
    </section>
  );
}
