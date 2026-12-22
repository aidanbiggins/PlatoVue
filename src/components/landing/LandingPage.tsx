/**
 * platovue.com: "Your ATS holds your records. PlatoVue shows what to do
 * next." The page is the product itself: each frame is a real screen from
 * the app, rendered on example data (demo/), so the landing looks exactly
 * like what a team gets.
 *
 * The shell (nav, hero text, the two ways in, frame skeletons, trust strip,
 * closing band, footer) ships in the main bundle and imports nothing from
 * the app. Each demo is its own chunk: the hero's mounts once the page has
 * loaded (its skeleton holds the place), the rest as the visitor nears them.
 */
import React, { useEffect, useState } from 'react';
import { lazyWithRetry } from '../../productivity-dashboard/utils/lazyWithRetry';
import { SEO } from '../SEO';
import { Nav } from './sections/Nav';
import { Hero } from './sections/Hero';
import { Moment } from './sections/Moment';
import { TrustStrip } from './sections/TrustStrip';
import { OpenSource } from './sections/OpenSource';
import { Closing } from './sections/Closing';
import { Footer } from './sections/Footer';
import { DemoTodayContext, halfHourOf } from './demo/demoClock';
import './landing.css';

// Each demo is its own chunk; a tab left open across a deploy reloads once
// for the new chunk names instead of keeping a skeleton (lazyWithRetry).
const OpenReqsDemo = lazyWithRetry(() => import(/* webpackChunkName: "landing-demo-open-reqs" */ './demo/OpenReqsDemo'), 'landing-demo-open-reqs');
const InterviewsDemo = lazyWithRetry(() => import(/* webpackChunkName: "landing-demo-interviews" */ './demo/InterviewsDemo'), 'landing-demo-interviews');
const RolePageDemo = lazyWithRetry(() => import(/* webpackChunkName: "landing-demo-role-page" */ './demo/RolePageDemo'), 'landing-demo-role-page');
const HiresStartsDemo = lazyWithRetry(() => import(/* webpackChunkName: "landing-demo-hires" */ './demo/HiresStartsDemo'), 'landing-demo-hires');
const LeaderDemo = lazyWithRetry(() => import(/* webpackChunkName: "landing-demo-leader" */ './demo/LeaderDemo'), 'landing-demo-leader');

/**
 * The moment the page opened: every demo reads it, so frames that load as the
 * visitor scrolls show one moment. A tab brought back half an hour or more
 * later moves to the new moment (the past stays as it was; only today moves).
 */
function usePageClock(): Date {
  const [opened, setOpened] = useState(() => new Date());
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      const now = new Date();
      setOpened(previous => (halfHourOf(now) !== halfHourOf(previous) ? now : previous));
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);
  return opened;
}

export const LANDING_TITLE = 'PlatoVue · Your ATS holds your records. PlatoVue shows what to do next.';
export const LANDING_DESCRIPTION = 'See every open role, interview, and hire, and what to do next. Free. Open source. Syncs with Greenhouse every 10 minutes. Imports CSV or Excel files from any other ATS.';

export function LandingPage() {
  const clock = usePageClock();

  // A link that arrives with a section (/#interviews) lands on it: the frames
  // keep their height while they load, so the section is already in place.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.replace(/^#/, ''));
    if (!id || !/^[a-z-]+$/.test(id)) return;
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, []);

  return (
    <DemoTodayContext.Provider value={clock}>
    <div className="lp">
      <SEO title={LANDING_TITLE} description={LANDING_DESCRIPTION} path="/" />
      <a href="#main" className="lp-skip" onClick={event => { event.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <Nav />
      <main id="main" tabIndex={-1} className="outline-none">
        <Hero Demo={OpenReqsDemo} />
        <Moment
          id="interviews"
          title="See every interview and the feedback still owed."
          body="One calendar shows a week of interviews by step. It flags late feedback (scorecards) and cancelled interviews. It flags an interviewer who said no to an invite. It flags a panel where no one has run that interview often."
          frame="Interview calendar"
          height={{ base: 824, md: 1361, xl: 1170 }}
          Demo={InterviewsDemo}
          skipTo="role-page"
        />
        <Moment
          id="role-page"
          title="Each role gets a page that shows where it stands."
          body="It shows how many people are at each step and the share who move on. It lists every interview, and the start date once someone accepts an offer."
          frame="Role page · Senior Backend Engineer"
          height={{ base: 1851, md: 1646, xl: 1594 }}
          Demo={RolePageDemo}
          skipTo="hires"
        />
        <Moment
          id="hires"
          title="Know who accepted and when they start."
          body="One chart shows hires by week, month, quarter, or year. A list shows who accepted an offer and the day they start."
          frame="Command Center"
          height={{ base: 821, md: 1020 }}
          Demo={HiresStartsDemo}
          skipTo="leaders"
        />
        <Moment
          id="leaders"
          title="Give leaders hiring status in one link."
          body="One link shows open roles, active applications, hires, and how long roles take to fill. No account needed. No candidate names."
          frame="Leader View"
          height={{ base: 1090, md: 921, xl: 660 }}
          Demo={LeaderDemo}
          skipTo="access"
        />
        <TrustStrip />
        <OpenSource />
        <Closing />
      </main>
      <Footer />
    </div>
    </DemoTodayContext.Provider>
  );
}

export default LandingPage;
