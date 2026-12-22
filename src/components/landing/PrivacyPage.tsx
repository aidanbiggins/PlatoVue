/**
 * The privacy policy, on the landing's shell (PublicPageShell): the app's
 * tokens in both themes, glass panels and Inter headings.
 */
import React from 'react';
import {
  Database,
  Cookie,
  Globe,
  Bot,
  ShieldCheck,
  Trash2,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react';
import { SEO } from '../SEO';
import { IconTile, PublicPageShell } from './PublicPageShell';
import { CHIP, TONE } from './landingUi';

const TLDR_ITEMS = [
  'One cookie (sidebar preference)',
  'No ad tech or session recording',
  'Cookieless visit counts on public pages only',
  'AI is opt-in and BYOK only',
  'PlatoVue never adds candidate names to AI requests, shares or downloads',
  'Row-level security on all data',
];

/** Every outside service PlatoVue uses, apart from the AI provider you connect (listed under AI). */
const THIRD_PARTIES: Array<[string, string]> = [
  ['Supabase', 'Database, auth, and server functions. Row-level security on all tables.'],
  ['Vercel', 'Hosts the PlatoVue website, and counts visits to the public pages and the sign-in page (Vercel Web Analytics): the page, the site you came from, country and device type. No cookies, and nothing from inside the app. Vercel may log standard request data per their policy.'],
  ['Google sign-in', 'Only if you sign in with Google. Google shares your email address and basic profile (name and picture) with us.'],
  ['Google Fonts', 'Typography only. Google may log standard request data per their policy.'],
  ['Greenhouse and Juicebox', 'Only if your organization connects them. PlatoVue reads your recruiting data from them with the key you give it.'],
];

export function PrivacyPage() {
  return (
    <PublicPageShell>
      <SEO
        title="Privacy Policy — PlatoVue"
        description="PlatoVue privacy policy. One cookie, no ad tech, cookieless visit counts on public pages only, BYOK AI only, candidate names kept in a separate encrypted store and never sent to AI providers, row-level security on all data."
        path="/privacy"
      />
      <header className="lp-container">
        <div className="max-w-3xl">
          <p className="mb-3 text-sm font-medium text-muted-foreground">Privacy policy</p>
          <h1 className="lp-h1">
            Your data is yours.
            <br />
            <span className="text-muted-foreground">We keep it that way.</span>
          </h1>
          <p className="lp-caption mt-4">Last updated December 2026</p>
        </div>
      </header>

      {/* TL;DR strip */}
      <div className="lp-container mb-4 mt-12">
        <section aria-labelledby="privacy-tldr" className="glass-panel max-w-3xl p-5">
          <h2 id="privacy-tldr" className="mb-3 text-sm font-semibold tracking-wide text-foreground">TL;DR</h2>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {TLDR_ITEMS.map(item => (
              <li key={item} className={`${CHIP} ${TONE.neutral} px-3 py-1.5`}>{item}</li>
            ))}
          </ul>
        </section>
      </div>

      <div className="lp-container">
        <div className="max-w-3xl space-y-4">
          <Card
            icon={Database}
            title="What we collect"
          >
            <p className="mb-3">
              PlatoVue is a recruiting analytics tool. We store only what you
              explicitly upload or configure:
            </p>
            <dl className="space-y-3">
              <Item term="Recruiting data">
                Requisitions, candidates, and pipeline events from your CSV
                uploads or ATS sync. Stored in your organization's database
                with row-level security.
              </Item>
              <Item term="Candidate names">
                Kept apart from the rest of your data in a separate encrypted
                store. Shown only to accounts an organization admin has
                explicitly granted, and every view of a name is recorded.
                Email addresses and phone numbers are not ingested.
              </Item>
              <Item term="Account information">
                Email address and organization membership, managed through
                secure authentication.
              </Item>
              <Item term="Monday email">
                Members of an organization with its own data get an email
                every Monday with the roles that need them, their open actions
                and what changed last week; it never carries candidate names,
                and each member can turn it off from the email or in Settings.
              </Item>
              <Item term="Product analytics">
                Lightweight usage counts &mdash; which tabs you visit and how you
                got there, when you generate a brief. No candidate names, no PII, no browsing
                history.
              </Item>
            </dl>
          </Card>

          <Card
            icon={Cookie}
            title="Cookies and local storage"
          >
            <dl className="space-y-3 mb-4">
              <Item term="sidebar:state">
                A UI preference cookie that remembers whether your sidebar is
                open or closed.
              </Item>
              <Item term="Auth session">
                Your login token is stored in local storage so you stay signed
                in. Never sent to third parties.
              </Item>
              <Item term="Display preferences">
                Choices like data masking live in your browser's local storage.
                Candidate names are never written to it.
              </Item>
            </dl>
            <p className="border-t border-border/50 pt-3 text-xs text-muted-foreground">
              No advertising cookies. No fingerprinting. The one outside script
              is Vercel's cookieless visit counter, on the public pages only.
            </p>
          </Card>

          <Card
            icon={Globe}
            title="Third-party services"
          >
            <div className="grid gap-3 sm:grid-cols-2 mb-4">
              {THIRD_PARTIES.map(([name, what]) => (
                <div key={name} className="rounded-lg border border-border bg-muted/30 p-3">
                  <p className="mb-1 text-xs font-semibold text-foreground">{name}</p>
                  <p className="text-xs text-muted-foreground">{what}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              That's the complete list, apart from the AI provider you choose to
              connect (below). No ad networks, no session recording, and no
              outside analytics inside the app.
            </p>
          </Card>

          <Card
            icon={Bot}
            title="AI features (bring your own key)"
          >
            <p className="mb-3">
              The AI copilot is entirely opt-in. You provide your own API key.
            </p>
            <dl className="space-y-3">
              <Item term="Key storage">
                Kept for this browser session only, or saved to your account.
                A saved key is encrypted on PlatoVue&rsquo;s server
                (AES-256-GCM) with a key PlatoVue holds. A key an admin adds
                for the organization is shared with every member, encrypted
                the same way.
              </Item>
              <Item term="Candidate names">
                Never included in AI requests: they are not in the data the app
                sends to a model. Recruiter and hiring manager names, emails and
                phone numbers in that data are redacted when redaction is on.
                The text you type in a question is sent as typed.
              </Item>
              <Item term="Routing">
                AI requests go through a server-side proxy. No data goes directly
                from your browser to AI providers. Your key travels with each
                request to that proxy, which passes it to the provider.
              </Item>
            </dl>
          </Card>

          <Card
            icon={ShieldCheck}
            title="Data security"
          >
            <div className="space-y-2">
              {[
                'All data transmitted over HTTPS.',
                'Database access controlled by row-level security \u2014 users only see their organization\u2019s data.',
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
              ].map((line) => (
                <div key={line} className="flex items-start gap-2">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
                  <p className="text-sm text-foreground">{line}</p>
                </div>
              ))}
            </div>
          </Card>

          <Card
            icon={Trash2}
            title="Retention and deletion"
          >
            <p className="mb-3">
              Data is retained while your organization is active. Records of
              who viewed candidate names are kept for 365 days.
            </p>
            <dl className="space-y-3">
              <Item term="Deleted in your ATS">
                If your organization syncs from Greenhouse and a person is
                deleted or anonymized there, PlatoVue removes their name too.
                Their application records stay, without the name. Data you
                imported from a file does not change when you delete someone in
                your ATS.
              </Item>
              <Item term="Deleting an organization">
                An admin can delete an organization in Settings. That removes
                its requisitions, candidates, pipeline events, data snapshots,
                people, settings, invites and shared AI keys. It does not yet
                remove everything: candidate names, share links (they keep
                working until you turn them off), the Greenhouse and Juicebox
                connections and their keys, and saved history such as open-role
                status snapshots, sourcing counts and goals stay, with a record that
                the organization existed. Turn off share links before you
                delete, and remove PlatoVue&rsquo;s key in Greenhouse to stop
                its access.
              </Item>
              <Item term="Your account">
                Accounts cannot be deleted from inside PlatoVue yet. An admin
                can remove you from an organization; your account stays. A
                record of each organization you created is kept, because the
                limit of 3 per account counts it.
              </Item>
            </dl>
          </Card>

          <Card
            icon={RefreshCw}
            title="Policy changes"
          >
            <p>
              Material changes update the date at the top of this page.
              Continued use after changes constitutes acceptance.
            </p>
          </Card>
        </div>
      </div>

    </PublicPageShell>
  );
}

/* ---------- Subcomponents ---------- */

function Card({
  icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="glass-panel p-5 md:p-6">
      <div className="mb-4 flex items-center gap-3">
        <IconTile icon={icon} />
        <h2 className="text-base font-semibold tracking-tight text-foreground">{title}</h2>
      </div>
      <div className="text-sm leading-relaxed text-foreground">{children}</div>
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
      <dt className="mb-0.5 text-sm font-semibold text-foreground">{term}</dt>
      <dd className="m-0 text-sm text-muted-foreground">{children}</dd>
    </div>
  );
}
