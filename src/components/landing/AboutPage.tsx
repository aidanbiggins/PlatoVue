/**
 * About PlatoVue, on the landing's shell (PublicPageShell): the app's tokens
 * in both themes, glass panels, Inter headings and the gold primary button.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Gauge,
  Search,
  Sliders,
  Zap,
  ShieldCheck,
  Sparkles,
  Database,
  Eye,
} from 'lucide-react';
import { SEO } from '../SEO';
import { IconTile, PublicHeading, PublicPageShell } from './PublicPageShell';
import { BUTTON, CHIP, TONE } from './landingUi';
import { OpenSource } from './sections/OpenSource';
import { SIGN_IN_PATH, SIGN_UP_PATH } from './landingLabels';
import { signupDoorsLine, useSignupDoors } from '../../lib/signupDoors';

export function AboutPage() {
  const doors = useSignupDoors();
  return (
    <PublicPageShell>
      <SEO
        title="About PlatoVue — Recruiting Intelligence System"
        description="PlatoVue is a recruiting intelligence system. Four layers — control tower, diagnosis, planning, action — close the loop from signal to decision for modern TA teams."
        path="/about"
      />
      <div className="lp-container">
        {/* ── Hero ── */}
        <header className="max-w-3xl">
          <p className="mb-3 text-sm font-medium text-muted-foreground">About PlatoVue</p>
          <h1 className="lp-h1">
            Recruiting is not a
            <br />
            dashboard problem.
          </h1>
          <p className="lp-h2 mt-3 text-muted-foreground">It's an operating system problem.</p>
          <p className="lp-body mt-6 text-muted-foreground">PlatoVue is built for talent teams who need signal, not screenshots.</p>
        </header>

        {/* ── Manifesto ── */}
        <section aria-label="Why PlatoVue" className="glass-panel mt-14 max-w-3xl p-6 md:p-10">
          <p className="text-lg font-medium leading-relaxed text-foreground md:text-xl">
            Most hiring teams aren't failing because they lack effort.
            <br className="hidden md:block" />{' '}
            They're failing because they lack signal.
          </p>
          <p className="mt-5 text-[15px] leading-relaxed text-muted-foreground md:text-base">
            Time-to-fill becomes a scoreboard. Pipeline health gets guessed. Hiring managers
            are "reminded" instead of held to a clear process. And every week, someone
            screenshots charts into a deck and calls it strategy.
          </p>
          <p className="mt-4 text-[15px] font-semibold text-foreground md:text-base">PlatoVue was built to change that.</p>
        </section>

        {/* ── What PlatoVue is ── */}
        <section aria-labelledby="about-system" className="mt-20">
          <PublicHeading id="about-system" label="The system" title="Four layers. One intelligence system." lead="Each layer answers a different question. Together, they close the loop from signal to action." />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {SYSTEM_LAYERS.map(card => (
              <div key={card.title} className="glass-panel p-5 md:p-6">
                <IconTile icon={card.icon} />
                <h3 className="mt-4 text-base font-semibold tracking-tight text-foreground">{card.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{card.description}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── What makes it different ── */}
        <section aria-labelledby="about-principles" className="mt-20">
          <PublicHeading id="about-principles" label="Principles" title="What makes it different" />
          <div className="space-y-3">
            {PRINCIPLES.map(card => (
              <div key={card.title} className="glass-panel flex items-start gap-4 p-5 md:p-6">
                <IconTile icon={card.icon} />
                <div className="min-w-0">
                  <h3 className="text-base font-semibold tracking-tight text-foreground">{card.title}</h3>
                  <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-muted-foreground">{card.description}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ── Who it's for ── */}
        <section aria-labelledby="about-audience" className="mt-20">
          <PublicHeading id="about-audience" label="Audience" title="Who it's for" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {AUDIENCES.map(a => (
              <div key={a.role} className="glass-panel p-5">
                <h3 className="text-sm font-semibold text-foreground">{a.role}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{a.need}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── What we believe ── */}
        <section aria-labelledby="about-values" className="mt-20">
          <PublicHeading id="about-values" label="Values" title="What we believe" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {BELIEFS.map(b => (
              <div key={b.title} className="glass-panel p-6">
                <h3 className="text-base font-semibold tracking-tight text-foreground">{b.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{b.desc}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="mt-10"><OpenSource /></div>

      {/* ── Where this is going / CTA ── */}
      <section aria-labelledby="about-vision" className="lp-glow relative mt-10 overflow-hidden border-t border-border py-16 lg:py-24">
        <div className="lp-container">
          <div className="glass-panel p-6 md:p-10">
            <p className="mb-2 text-sm font-medium text-muted-foreground">Vision</p>
            <h2 id="about-vision" className="lp-h2">Where this is going</h2>
            <p className="lp-body mt-4 text-muted-foreground">The long-term vision is simple: a recruiting system that can tell you:</p>
            <ul className="m-0 mt-6 flex list-none flex-wrap gap-2 p-0">
              {VISION_ITEMS.map(item => (
                <li key={item} className={`${CHIP} ${TONE.neutral} px-3 py-1.5`}>{item}</li>
              ))}
            </ul>
            <p className="lp-body mt-6 text-muted-foreground">Not a dashboard you glance at. A system you operate from.</p>
            <p className="lp-body mt-4 text-foreground">Free and self-serve: create an account, name your team’s workspace, then connect Greenhouse or import a CSV or Excel export from any other ATS.</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link to={SIGN_UP_PATH} className={`${BUTTON.primary} w-full sm:w-auto`}>
                Get started free
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link to={SIGN_IN_PATH} className={`${BUTTON.secondary} w-full sm:w-auto`}>Sign in</Link>
              <Link to="/#open-roles" className={`${BUTTON.ghost} w-full sm:w-auto`}>See the example</Link>
            </div>
            <p className="lp-caption mt-5" data-testid="signup-doors">{signupDoorsLine(doors)}</p>
          </div>
        </div>
      </section>
    </PublicPageShell>
  );
}

/* ──────────────────── Constants ──────────────────── */

const SYSTEM_LAYERS = [
  { icon: Gauge, title: 'Control tower', description: "What's on fire? Open reqs, stalled pipelines, SLA breaches — one screen, synced from Greenhouse every 10 minutes." },
  { icon: Search, title: 'Diagnosis engine', description: "Why is it happening? Bottleneck detection, friction scoring, evidence for every delay — not guesses." },
  { icon: Sliders, title: 'Planning layer', description: 'What if we change something? Capacity modeling, on-track forecasts, scenario planning.' },
  { icon: Zap, title: 'Action system', description: 'What should we do next? Exec briefs, commitments, Leader View links that need no login — ready to share.' },
];

const PRINCIPLES = [
  { icon: ShieldCheck, title: "It doesn't guess", description: "Every number opens the rows behind it. When the data can't support a claim, PlatoVue says so." },
  { icon: Eye, title: 'It explains, then it acts', description: 'Every number links to the driver behind it. Every driver links to a next step. The gap between "here\'s what happened" and "here\'s what to do" is one click.' },
  { icon: Database, title: 'It handles dirty data on purpose', description: "Real ATS exports have missing dates, inconsistent columns, and duplicate records. PlatoVue ingests what you have, maps what it can, never invents a date, and shows you what is missing." },
  { icon: ShieldCheck, title: 'Your data stays yours', description: "Candidate names show only to people an admin has granted access, and PlatoVue never adds them to share links, downloads or the data sent to AI. AI keys are kept for the browser session or saved to your account, encrypted on PlatoVue's server. Each organization's data is isolated at the database with row-level security." },
  { icon: Sparkles, title: 'AI that reads, never writes', description: "AI summarizes, drafts, and frames decisions — but it never computes the numbers. Every fact comes from the deterministic engine first. AI just helps you communicate it." },
];

const AUDIENCES = [
  { role: 'Talent leaders', need: 'Walk into any meeting knowing which roles are on track, which are at risk, and what to do about it.' },
  { role: 'Recruiting ops', need: 'Find the stage that holds candidates, see the people behind it, and model the fix before filing a ticket.' },
  { role: 'Recruiters', need: 'See your workload, your pipeline gaps, and your next highest-leverage action — without asking anyone.' },
  { role: 'Hiring managers', need: 'One view of your open roles, clear commitments, and no more "just checking in" emails.' },
];

const BELIEFS = [
  { title: 'Truth beats polish.', desc: "If it can't be defended, it shouldn't be shown." },
  { title: 'Work should be measurable.', desc: 'Not just hires, but effort, friction, and constraints.' },
  { title: 'Systems beat heroics.', desc: 'Good recruiting is operational excellence, not hustle.' },
  { title: 'Clarity is kindness.', desc: 'The product should reduce conflict, not create it.' },
];

const VISION_ITEMS = [
  'What will happen',
  'Why it will happen',
  'What to do next',
  'How confident it is',
  'What data would make it smarter',
];

export default AboutPage;
