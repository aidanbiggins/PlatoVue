import * as fs from 'fs';
import * as path from 'path';

const sourceRoot = path.resolve(__dirname, '../../..');

// The owner dropped the "no analytics SDKs" promise on 2026-10-17 to measure
// who finds the site. What stands instead: Vercel's visit counter runs only
// through the public-page filter, and the policy says exactly that.
it('counts visits only through the public-page filter, and the policy says so', () => {
  const application = fs.readFileSync(path.join(sourceRoot, 'App.js'), 'utf8');
  const policy = fs.readFileSync(path.join(sourceRoot, 'components/landing/PrivacyPage.tsx'), 'utf8');
  const mounts = application.match(/<Analytics\b[^>]*>/g) ?? [];
  expect(mounts).toEqual(['<Analytics beforeSend={publicPageEvent} />']);
  expect(policy).toContain('Cookieless visit counts on public pages only');
  expect(policy).toContain('Vercel Web Analytics');
  expect(policy).not.toMatch(/No third-party analytics|No analytics SDKs|No third-party tracking/);
});

// One click from the landing, About and Privacy wear its shell: the app's
// tokens in the theme the visitor chose, Inter headings, the gold button.
it.each(['AboutPage.tsx', 'PrivacyPage.tsx'])('%s is drawn on the landing shell in the chosen theme', file => {
  const source = fs.readFileSync(path.join(sourceRoot, 'components/landing', file), 'utf8');
  expect(source).toContain('<PublicPageShell>');
  expect(source).not.toMatch(/\bdark\b(?! theme)|landing-page|landing-ambient|font-display|NetworkBackground/);
  expect(source).not.toMatch(/(?:bg|text|border|from|via|to)-(?:slate|white|amber|cyan|violet|emerald|rose|blue|orange)\b/);
});

// The two policy surfaces say what the candidate names store does
// (docs/candidate-names-design-2026-09-22.md D7, D10, D11, D13) and no longer
// make the blanket claims the store replaced.
it.each([
  'components/landing/PrivacyPage.tsx',
  'productivity-dashboard/components/v2/PrivacyPolicyTab.tsx',
])('%s states the candidate name rules and drops the blanket AI claim', file => {
  const source = fs.readFileSync(path.join(sourceRoot, file), 'utf8');
  expect(source).toContain('separate encrypted store');
  expect(source).toContain('organization admin');
  expect(source).toContain('every view of a name is recorded');
  expect(source).toContain('kept for 365 days');
  expect(source).toContain('sent as typed');
  expect(source).toContain('display setting');
  expect(source).not.toContain('PII is never sent to AI providers');
  expect(source).not.toContain('redacted before any data is sent');
  expect(source).not.toContain("That's it.");
  expect(source).not.toContain('masked before AI');
});

// The public page and the Settings tab are one policy: the same date, and the
// same account of key storage, outside services and deletion. Neither keeps the
// passphrase vault claim, the "complete list" without sign-in and hosting, or
// the deletion promises the product does not keep.
describe('the public policy and the Settings policy agree', () => {
  const read = (file: string) => fs.readFileSync(path.join(sourceRoot, file), 'utf8').replace(/\s+/g, ' ');
  const publicPage = () => read('components/landing/PrivacyPage.tsx');
  const settingsTab = () => read('productivity-dashboard/components/v2/PrivacyPolicyTab.tsx');

  it('carries the same date', () => {
    const shown = publicPage().match(/Last updated ([A-Z][a-z]+ \d{4})/)?.[1];
    const constant = settingsTab().match(/PRIVACY_POLICY_UPDATED = '([^']+)'/)?.[1];
    expect(shown).toBeTruthy();
    expect(shown).toBe(constant);
  });

  it.each([
    ['public page', publicPage],
    ['Settings tab', settingsTab],
  ])('%s says how keys are kept, every outside service, and what deletion keeps', (_name, source) => {
    const text = source();
    for (const phrase of [
      'Kept for this browser session only, or saved to your account',
      'with a key PlatoVue holds',
      'shared with every member',
      'Your key travels with each request',
      'Vercel', 'Google sign-in', 'Greenhouse and Juicebox',
      'removes their name too',
      'does not change when you delete someone in your ATS',
      'keep working until you turn them off',
      'Accounts cannot be deleted from inside PlatoVue yet',
    ]) expect([phrase, text.includes(phrase)]).toEqual([phrase, true]);
    for (const claim of [
      'passphrase', 'never sees your plaintext', 'Account deletion removes all associated data', 'forgotten here too',
    ]) expect([claim, text.includes(claim)]).toEqual([claim, false]);
  });

  it.each([
    ['public page', publicPage],
    ['Settings tab', settingsTab],
  ])('%s carries the benchmark sharing sentence word for word', (_name, source) => {
    const sentence = 'If an admin turns on benchmark sharing, only aggregates (a median and a count across customers) are computed from your data, shown only when at least five organizations contribute, and never names, roles or candidates.';
    expect(source().includes(sentence)).toBe(true);
  });

  it.each([
    ['public page', publicPage],
    ['Settings tab', settingsTab],
  ])('%s says what the Monday email contains, word for word', (_name, source) => {
    const sentence = 'Members of an organization with its own data get an email every Monday with the roles that need them, their open actions and what changed last week; it never carries candidate names, and each member can turn it off from the email or in Settings.';
    expect(source().includes(sentence)).toBe(true);
  });
});
