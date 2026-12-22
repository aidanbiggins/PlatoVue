'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { PanelTitle } from './HeadingsV2';

/**
 * The date shown under the title. It is the date this policy's *text* last
 * changed — not the date of a UI edit — so it is a single constant rather than
 * a literal buried in the markup. Keep it equal to the public /privacy page.
 * Last change: how AI keys are stored, the full third-party list, and what
 * deleting an organization removes and keeps (self-serve launch).
 */
export const PRIVACY_POLICY_UPDATED = 'December 2026';

const TLDR_ITEMS = [
  'One cookie (sidebar preference)',
  'No ad tech or session recording',
  'Cookieless visit counts on public pages only',
  'AI is opt-in and BYOK only',
  'PlatoVue never adds candidate names to AI requests, shares or downloads',
  'Row-level security on all data',
];

const SECURITY_LINES = [
  'All data transmitted over HTTPS.',
  'Database access controlled by row-level security — users only see their organization’s data.',
  'Candidate names are stored only in a separate encrypted store, apart from your recruiting data.',
  'Names are shown only to accounts an organization admin has explicitly granted, and every view of a name is recorded.',
  'Candidate names are never included in AI requests, shares, downloads or logs.',
  'An admin can also allow someone to see only a candidate\'s initials, such as "J…S", instead of the full name.',
  'The data masking toggle is a display setting for your own screen; it does not change who can see names.',
  'If an admin turns on benchmark sharing, only aggregates (a median and a count across customers) are computed from your data, shown only when at least five organizations contribute, and never names, roles or candidates.',
  'To run the service, PlatoVue staff can see aggregate metrics per organization (such as a median time to fill and the count behind it), never names, roles or candidates, and every such view is logged.',
  'The nightly benchmark job runs on Vercel, where PlatoVue is hosted: it reads your recruiting records (ids and dates, never names) for the seconds a run takes, writes only the aggregates, and stores nothing else there.',
  'If you connect PlatoVue to an AI assistant such as Claude, it receives the numbers your dashboard shows and, for people allowed to see pay, req pay bands and offer pay (base, sign-on, equity), scoped to the organizations you choose, never candidate names, and every request is logged for your admins.',
  'When an AI assistant is connected, PlatoVue keeps a prepared copy of your recruiting records (ids, dates and stages, never candidate names) inside your own database so answers come back in seconds; it is rebuilt after each sync and visible only to members of your organization.',
];

export function PrivacyPolicyTab() {
  // The page title, the "Last updated" line and the width come from the
  // Settings frame. This is the document itself, read top to bottom like one.
  return (
    <article className="glass-panel max-w-3xl p-5 md:p-8">
      <section aria-labelledby="privacy-short" className="pb-6">
        <PanelTitle id="privacy-short">In short</PanelTitle>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {TLDR_ITEMS.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm text-foreground">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </section>

      <Section id="privacy-collect" title="What we collect">
        <p className="mb-3">
          PlatoVue is a recruiting analytics tool. We store only what you
          explicitly upload or configure:
        </p>
        <dl className="space-y-3">
          <Item term="Recruiting data">
            Requisitions, candidates, and pipeline events from your CSV uploads
            or ATS sync. Stored in your organization's database with row-level
            security.
          </Item>
          <Item term="Candidate names">
            Kept apart from the rest of your data in a separate encrypted store.
            Shown only to accounts an organization admin has explicitly granted,
            and every view of a name is recorded. Email addresses and phone
            numbers are not ingested.
          </Item>
          <Item term="Account information">
            Email address and organization membership, managed through secure
            authentication.
          </Item>
          <Item term="Monday email">
            Members of an organization with its own data get an email every
            Monday with the roles that need them, their open actions and what
            changed last week; it never carries candidate names, and each
            member can turn it off from the email or in Settings.
          </Item>
          <Item term="Product analytics">
            Lightweight usage counts &mdash; which tabs you visit and how you got
            there, when you generate a brief. No candidate names, no PII, no browsing history.
          </Item>
        </dl>
      </Section>

      <Section id="privacy-cookies" title="Cookies and local storage">
        <dl className="space-y-3">
          <Item term="sidebar:state">
            A UI preference cookie that remembers whether your sidebar is open or
            closed.
          </Item>
          <Item term="Auth session">
            Your login token is stored in local storage so you stay signed in.
            Never sent to third parties.
          </Item>
          <Item term="Display preferences">
            Choices like data masking live in your browser's local storage.
            Candidate names are never written to it.
          </Item>
        </dl>
        <p className="mt-3">
          No advertising cookies. No fingerprinting. The one outside script
          is Vercel's cookieless visit counter, on the public pages only.
        </p>
      </Section>

      <Section id="privacy-third-parties" title="Third-party services">
        <dl className="space-y-3">
          <Item term="Supabase">
            Database, auth, and server functions. Row-level security on all
            tables.
          </Item>
          <Item term="Vercel">
            Hosts the PlatoVue website, and counts visits to the public pages
            and the sign-in page (Vercel Web Analytics): the page, the site you
            came from, country and device type. No cookies, and nothing from
            inside the app. Vercel may log standard request data per their
            policy.
          </Item>
          <Item term="Google sign-in">
            Only if you sign in with Google. Google shares your email address
            and basic profile (name and picture) with us.
          </Item>
          <Item term="Google Fonts">
            Typography only. Google may log standard request data per their
            policy.
          </Item>
          <Item term="Greenhouse and Juicebox">
            Only if your organization connects them. PlatoVue reads your
            recruiting data from them with the key you give it.
          </Item>
        </dl>
        <p className="mt-3">
          That's the complete list, apart from the AI provider you choose to
          connect (below). No ad networks, no session recording, and no
          outside analytics inside the app.
        </p>
      </Section>

      <Section id="privacy-ai" title="AI features (bring your own key)">
        <p className="mb-3">
          The AI copilot is entirely opt-in. You provide your own API key.
        </p>
        <dl className="space-y-3">
          <Item term="Key storage">
            Kept for this browser session only, or saved to your account. A
            saved key is encrypted on PlatoVue&rsquo;s server (AES-256-GCM) with
            a key PlatoVue holds. A key an admin adds for the organization is
            shared with every member, encrypted the same way.
          </Item>
          <Item term="Candidate names">
            Never included in AI requests: they are not in the data the app
            sends to a model. Recruiter and hiring manager names, emails and
            phone numbers in that data are redacted when redaction is on. The
            text you type in a question is sent as typed.
          </Item>
          <Item term="Routing">
            AI requests go through a server-side proxy. No data goes directly
            from your browser to AI providers. Your key travels with each
            request to that proxy, which passes it to the provider.
          </Item>
        </dl>
      </Section>

      <Section id="privacy-security" title="Data security">
        <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
          {SECURITY_LINES.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Section>

      <Section id="privacy-retention" title="Retention and deletion">
        <p className="mb-3">
          Data is retained while your organization is active. Records of who
          viewed candidate names are kept for 365 days.
        </p>
        <dl className="space-y-3">
          <Item term="Deleted in your ATS">
            If your organization syncs from Greenhouse and a person is deleted
            or anonymized there, PlatoVue removes their name too. Their
            application records stay, without the name. Data you imported from
            a file does not change when you delete someone in your ATS.
          </Item>
          <Item term="Deleting an organization">
            An admin can delete an organization in Settings. That removes its
            requisitions, candidates, pipeline events, data snapshots, people,
            settings, invites and shared AI keys. It does not yet remove
            everything: candidate names, share links (they keep working until
            you turn them off), the Greenhouse and Juicebox connections and
            their keys, and saved history such as open-role status snapshots,
            sourcing counts and goals stay, with a record that the organization
            existed. Turn off share links before you delete, and remove
            PlatoVue&rsquo;s key in Greenhouse to stop its access.
          </Item>
          <Item term="Your account">
            Accounts cannot be deleted from inside PlatoVue yet. An admin can
            remove you from an organization; your account stays. A record of
            each organization you created is kept, because the limit of 3 per
            account counts it.
          </Item>
        </dl>
      </Section>

      <Section id="privacy-changes" title="Policy changes">
        <p>
          Material changes update the date at the top of this page. Continued
          use after changes constitutes acceptance.
        </p>
      </Section>
    </article>
  );
}

/* ---------- Subcomponents ---------- */

/** One policy section: a sentence-case heading over a divider, then prose. */
function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="border-t border-border/60 py-6 last:pb-0">
      <PanelTitle id={id} className="mb-3">{title}</PanelTitle>
      <div className="text-sm leading-relaxed text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

function Item({
  term,
  children,
}: {
  term: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-sm font-medium text-foreground">{term}</dt>
      <dd className="mt-0.5 text-sm text-muted-foreground">{children}</dd>
    </div>
  );
}
