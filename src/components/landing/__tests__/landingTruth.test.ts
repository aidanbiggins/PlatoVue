/**
 * The landing page may only show what the product really says and does.
 * (a)/(b) The example data holds together: demo/__tests__/demoDataset.test.ts.
 * (c) The example data is fictional, named from demoNames.ts, labelled once per frame.
 * (d) The page shell never pulls app code, chart libraries or another drawer;
 *     only demo/* does, and the shell reaches it only through React.lazy.
 * (e) The way in is free, self-serve sign-up; no walkthrough is offered.
 * (f) The privacy lines match the privacy policy.
 * (g) A new team can connect Greenhouse the way the page says.
 */
import * as fs from 'fs';
import * as path from 'path';
import { SIGN_IN_PATH, SIGN_UP_PATH } from '../landingLabels';
import { DEMO_COMPANY } from '../demo/demoNames';
import deny from './fixtures/denyNames.json';

const SRC = path.resolve(__dirname, '../../..');
const LANDING = path.resolve(__dirname, '..');

function landingSources(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) { if (name !== '__tests__') walk(full); continue; }
      if (/\.(tsx?|css)$/.test(name)) out.push(full);
    }
  };
  walk(LANDING);
  return out;
}
/** The new landing's own files: About and Privacy are older public pages with their own tests. */
const landingOnly = () => landingSources().filter(file => !/(AboutPage|PrivacyPage)\.tsx$|landing-animations\.css$|useScrollAnimations\.ts$/.test(file));
const DEMO = path.join(LANDING, 'demo') + path.sep;
const isDemo = (file: string) => file.startsWith(DEMO);
const rel = (file: string) => path.relative(LANDING, file);
/** Code without its comments, for checks on what a file does rather than what it says about itself. */
const code = (file: string) => fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/** landingLabels.ts holds the two ways in, and imports nothing. */
const LABELS = path.join(LANDING, 'landingLabels.ts');

describe('(c) the example data is fictional and named', () => {
  it('names one company, Tallowbrook, and nobody from a customer', () => {
    expect(DEMO_COMPANY).toBe('Tallowbrook');
    const names: string[] = deny.names;
    expect(names.map(name => name.toLowerCase())).not.toContain(DEMO_COMPANY.toLowerCase());
    for (const file of landingSources()) {
      const source = fs.readFileSync(file, 'utf8').toLowerCase();
      for (const name of names) expect(`${rel(file)} ${source.includes(name.toLowerCase()) ? 'contains' : 'clean'} ${name}`).toBe(`${rel(file)} clean ${name}`);
    }
  });

  it('shows names, never masked ids', () => {
    for (const file of landingOnly().filter(f => f !== LABELS)) expect([rel(file), /Person_/.test(fs.readFileSync(file, 'utf8'))]).toEqual([rel(file), false]);
    expect(fs.readFileSync(LABELS, 'utf8')).not.toMatch(/^\s*import\b/m);
  });

  it('labels each frame "Example data" once, in the frame, and nothing "illustrative"', () => {
    const frame = fs.readFileSync(path.join(LANDING, 'DemoFrame.tsx'), 'utf8');
    expect(frame).toContain("export const EXAMPLE_DATA = 'Example data';");
    expect(frame.match(/\{EXAMPLE_DATA\}/g)).toHaveLength(1);
    for (const file of landingOnly()) {
      const source = fs.readFileSync(file, 'utf8');
      expect([rel(file), /illustrative/i.test(source)]).toEqual([rel(file), false]);
      // The frame's chip, and the evidence drawer's eyebrow on the demos.
      const mentions = (code(file).match(/Example data/g) ?? []).length;
      const allowed = rel(file) === 'DemoFrame.tsx' ? 1 : rel(file) === path.join('demo', 'LandingDemoProvider.tsx') ? 1 : 0;
      expect([rel(file), mentions]).toEqual([rel(file), allowed]);
    }
  });
});

describe('(d) the landing shell stays separate from the app', () => {
  const HEAVY = /productivity-dashboard|recharts|chart\.js|react-chartjs|GlassDrawer|framer-motion|react-spring|gsap|lottie|@radix-ui/;
  const shell = () => landingOnly().filter(file => /\.tsx?$/.test(file) && !isDemo(file));

  it.each(shell().map(file => [rel(file), file]))('%s imports nothing heavy, statically or lazily', (_name, file) => {
    const source = fs.readFileSync(file as string, 'utf8');
    const imports = [...source.matchAll(/(?:import|from)\s*\(?\s*(?:\/\*[^*]*\*\/\s*)?['"]([^'"]+)['"]/g)].map(match => match[1]);
    // Two light exceptions: the app's chunk-retry wrapper for React.lazy (it imports only React) and the demos' shared clock.
    const LIGHT = /productivity-dashboard\/utils\/lazyWithRetry$|\/demo\/demoClock$/;
    for (const spec of imports) expect([spec, HEAVY.test(spec) && !LIGHT.test(spec)]).toEqual([spec, false]);
  });

  it('reaches the demos only through React.lazy', () => {
    for (const file of shell()) {
      const source = fs.readFileSync(file, 'utf8');
      const staticDemo = [...source.matchAll(/^\s*import[^;]*?from\s*['"]([^'"]*\/demo\/[^'"]*)['"]/gm)].map(match => match[1]).filter(spec => !/\/demo\/demoClock$/.test(spec));
      expect([rel(file), staticDemo]).toEqual([rel(file), []]);
      for (const match of source.matchAll(/import\(\s*(?:\/\*[^*]*\*\/\s*)?['"]\.\/demo\/[^'"]+['"]\s*\)/g)) {
        const line = source.slice(source.lastIndexOf('\n', match.index!) + 1, source.indexOf('\n', match.index!));
        expect([rel(file), /lazy(WithRetry)?\(|const load\w+ = \(\) =>/.test(line)]).toEqual([rel(file), true]);
      }
    }
    const page = fs.readFileSync(path.join(LANDING, 'LandingPage.tsx'), 'utf8');
    for (const demo of ['OpenReqsDemo', 'InterviewsDemo', 'RolePageDemo', 'HiresStartsDemo', 'LeaderDemo']) {
      expect(page).toMatch(new RegExp(`webpackChunkName: "landing-demo-[a-z-]+" \\*/ '\\./demo/${demo}'`));
    }
  });

  it('keeps app code inside demo/', () => {
    const app = landingOnly().filter(file => /\.tsx?$/.test(file) && /from\s*['"][^'"]*productivity-dashboard(?!\/utils\/lazyWithRetry['"])|import\(\s*['"][^'"]*productivity-dashboard/.test(code(file)));
    for (const file of app) expect([rel(file), isDemo(file)]).toEqual([rel(file), true]);
  });
});

describe('(f) the privacy lines match the privacy policy', () => {
  const landing = landingOnly().map(file => fs.readFileSync(file, 'utf8')).join('\n');
  const policy = fs.readFileSync(path.join(SRC, 'components/landing/PrivacyPage.tsx'), 'utf8');

  it('makes none of the blanket claims the policy replaced', () => {
    for (const claim of ['PII is never sent', 'redacted before', 'masked before AI', 'removed before anything is sent', 'never sent to AI providers', 'invite-only', 'Invite-only', 'No training on your data', 'plaintext key', 'encrypted in your browser', 'passphrase']) {
      expect(landing).not.toContain(claim);
    }
    // The saved key is encrypted on the server, which sees it on every AI call.
    for (const claim of ['never sees your', 'plaintext key', 'encrypted with your']) {
      expect(policy).not.toContain(claim);
    }
  });

  it('makes only the data claims the policy backs', () => {
    // The trust strip's one data line is the policy's own promise, in its words.
    const TRUST = 'PlatoVue never adds candidate names to AI requests, shared links, or downloads.';
    expect(landing).toContain(TRUST);
    expect(policy).toContain('PlatoVue never adds candidate names to AI requests, shares or downloads');
    expect(landing).not.toContain('Your data stays in your workspace.');
    // Apart from that line, the page's own words say nothing about AI, keys or tracking; the policy does.
    const shellText = landingOnly().filter(file => /\.tsx$/.test(file) && !isDemo(file)).map(file => fs.readFileSync(file, 'utf8')).join('\n').split(TRUST).join('');
    for (const topic of [/\bAI\b/, /API key/i, /analytics/i, /encrypt/i]) {
      expect([String(topic), topic.test(shellText)]).toEqual([String(topic), false]);
    }
  });

  it('loads nothing from another host', () => {
    // One address off the site: the public code, as a link nobody loads until they click it.
    expect(landing.match(/https?:\/\/[^'"`\s]*/g)).toEqual(['https://github.com/aidanbiggins/PlatoVue']);
  });
});

// PlatoVue is free and self-serve (owner, 2026-10-08): "Nobody wants to invest
// the time to do a walkthru for something that's free."
describe('(e) the way in is free sign-up', () => {
  const tsx = () => landingOnly().filter(file => /\.tsx$/.test(file)).map(file => [path.relative(LANDING, file), fs.readFileSync(file, 'utf8')] as const);

  it('offers no walkthrough, booking or contact address', () => {
    for (const [name, source] of tsx()) {
      expect([name, /walkthrough|Book a|ACCESS_CONTACT|BOOKING_OPEN|mailto:/i.test(source)]).toEqual([name, false]);
    }
  });

  it('sends every Get started free to the real sign-up, and the sign-in screen opens on it', () => {
    expect(SIGN_UP_PATH).toBe('/login?mode=signup');
    expect(SIGN_IN_PATH).toBe('/login');
    const offering = tsx().filter(([, source]) => source.includes('Get started free'));
    expect(offering.map(([name]) => name).sort()).toEqual(['sections/Closing.tsx', 'sections/Hero.tsx', 'sections/Nav.tsx'].map(name => name.replace('/', path.sep)).sort());
    for (const [name, source] of offering) {
      const ctas = [...source.matchAll(/<Link to=\{([A-Z_]+)\}[^>]*>\s*Get started free/g)].map(match => match[1]);
      expect([name, ctas.length > 0 && ctas.every(to => to === 'SIGN_UP_PATH')]).toEqual([name, true]);
      expect([name, (source.match(/Get started free/g) ?? []).length]).toEqual([name, ctas.length]);
    }
    // Login.js opens on Create account for ?mode=signup. Login.passwordFlow.test.js
    // renders /login?mode=signup and checks the heading; this only checks the
    // page reads the mode, in whichever form Login.js does it.
    const login = fs.readFileSync(path.join(SRC, 'components/Login.js'), 'utf8');
    expect(login).toMatch(/searchParams\.get\('mode'\)/);
    expect(login).toContain("'signup'");
  });

  // PlatoVue is free, full stop. The description is what search results and
  // Slack/LinkedIn previews show, so it must not hint at a paid tier later.
  it('says Free in the page description and in every share preview, never "free to start"', () => {
    const description = fs.readFileSync(path.join(LANDING, 'LandingPage.tsx'), 'utf8').match(/LANDING_DESCRIPTION = '([^']+)'/)?.[1] ?? '';
    const html = fs.readFileSync(path.resolve(SRC, '../public/index.html'), 'utf8');
    expect(description).toContain(' Free. ');
    for (const text of [description, html]) expect(text).not.toMatch(/free to start|free trial|free plan|freemium/i);
    // meta description, og:description, twitter:description and the JSON-LD description
    expect(html.split(description).length - 1).toBe(4);
  });
});

// Greenhouse retired Harvest v1 API keys for most customers on 31 Aug 2026. A
// new team connects with a Harvest v3 (OAuth) credential, which only works
// once the self-serve branch is in: migration 103 (a v3-only row) and its
// greenhouse-validate-key. Until then the page's "connect Greenhouse" is false
// for a new team, so this branch ships after self-serve, never alone; the
// last test below fails until self-serve is merged (production order:
// scripts/self-serve-release-check.js on that branch).
describe('(g) a new team can connect Greenhouse the way the page says', () => {
  const ROOT = path.resolve(SRC, '..');
  const read = (file: string) => fs.readFileSync(file, 'utf8');
  const pages = () => [...landingSources().filter(file => file.endsWith('.tsx')), path.join(ROOT, 'public/index.html')];

  it('never asks for a Harvest API key', () => {
    for (const file of pages()) {
      expect([path.basename(file), /Harvest API key/i.test(read(file))]).toEqual([path.basename(file), false]);
    }
  });

  it('says live sync with Greenhouse, as the Connect form offers it', () => {
    const hero = read(path.join(LANDING, 'sections/Hero.tsx'));
    expect(hero).toContain('Live sync with Greenhouse today. Import from any other ATS with a CSV or Excel export.');
    expect(read(path.join(SRC, 'productivity-dashboard/components/v2/GreenhouseIntegrationSettings.tsx'))).toContain('Harvest v3 (OAuth)');
  });

  it('the server takes that credential from a team with no Greenhouse connection yet (merge self-serve first)', () => {
    const gate = 'landing-v2 ships after self-serve (migration 103 and its greenhouse-validate-key): merge self-serve first';
    const migration = path.join(ROOT, 'supabase/migrations/103_gh_v3_only_connection.sql');
    const validateKey = read(path.join(ROOT, 'supabase/functions/greenhouse-validate-key/index.ts'));
    expect([gate, fs.existsSync(migration) && read(migration).includes('ALTER COLUMN encrypted_api_key DROP NOT NULL')]).toEqual([gate, true]);
    expect([gate, validateKey.includes('Connect Greenhouse with the Harvest API key first')]).toEqual([gate, false]);
  });
});
