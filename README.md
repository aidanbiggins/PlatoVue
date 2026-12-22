# PlatoVue

*This README was written by Claude, an AI model, from the project's code and the owner's direction.*

PlatoVue is a recruiting analytics app for talent acquisition teams. It reads your applicant tracking system and answers the questions a TA leader asks every week: how many hires and offers are coming, which roles are stuck and why, which recruiters and hiring managers are overloaded, and whether the plan is on track.

**Every number opens its rows.** Click any tile, bar, cell or table line and a drawer shows the exact candidates, roles or interviews it was counted from. Nothing on a page is a number you have to take on trust.

**It reads Greenhouse directly.** Connect a Greenhouse Harvest key and PlatoVue syncs every 10 minutes: jobs, openings, applications, stage moves, interviews, scorecards and offers. No Greenhouse? Import a CSV export from any ATS (iCIMS, Lever, Workday and others are mapped) and most pages still work.

**Pages:**

| Area | Pages | What it answers |
|---|---|---|
| **Command Center** | Home | The week in one screen: hires, offers out, hiring runway, actions, health |
| **Roles** | Open req status, Interview calendar, Leader View | Every open role's pipeline and where it is stuck; every interview booked and whether it happened; a login-free page for a department head |
| **Results** | Overview, Offers, Source mix | Hires, offers and accept rate over time; which sources produce hires |
| **People** | Recruiters, Productivity, Hiring managers, Interviewers, Sourcers | Load and speed per person, compared like for like |
| **Process** | Bottlenecks, Velocity, Quality | Which stages hold candidates longest, and pass-through rates |
| **Plan** | Hiring blueprint, Capacity, Forecasting, Scenarios, On-track plan | How many candidates each role needs, who has room, and when roles will fill |
| **Ask PlatoVue** | Drawer and full page | Questions in plain words, answered from the app's own numbers (bring your own AI key) |

**Connections (optional):** Juicebox (sourcing outreach), BrightHire or Metaview (interview recordings, through their MCP servers), and a Claude connector so Claude can read your PlatoVue numbers.

> ## Free. No support. No guarantees.
>
> - PlatoVue's code is **free** to download, use and change, under the [MIT licence](LICENSE).
> - It was built by **one person for one recruiting team's own setup**. It is shared as it is.
> - There is **no support of any kind.** Issues and questions may go unanswered. Nothing will be fixed or added on request.
> - There is **no guarantee** that it works, that it keeps working, that its numbers are right, or that it is safe for any purpose.
> - **You use it at your own risk.** It stores **candidates' and employees' personal data**. It holds your ATS keys and other tools' sign-ins. With AI turned on, it sends data to the AI provider you choose. Whether you may do any of that is **yours to decide**: privacy laws (GDPR, CCPA and others), your company's policies, and the terms of your ATS and every connected tool.
> - **Do not make a hiring or employment decision from its numbers alone.** Check the rows behind a number before you act on it.
> - Running this code gives you no account on, and no rights in, any hosted PlatoVue service.
> - The licence says it in its own words: *"THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT."* Read the whole [LICENSE](LICENSE).

Read [Known issues](#known-issues) before you start.

Contents:

1. [How it counts](#how-it-counts)
2. [Where data comes from](#where-data-comes-from)
3. [Security](#security)
4. [Running it yourself](#running-it-yourself)
5. [Make it yours](#make-it-yours)
6. [Tested on real data](#tested-on-real-data)
7. [Known issues](#known-issues)
8. [Licence, third-party notices and trademarks](#licence-third-party-notices-and-trademarks)

---

## How it counts

A few rules hold everywhere, because a recruiting number is only useful if it means the same thing on every page.

- **No invented dates.** A date the ATS does not have stays empty. A missing date shows "–", never a guess or a zero.
- **Days are calendar days.** A role opened Oct 30 is 2 days old on Nov 1, at any hour.
- **A hire is the ATS's hire.** In Greenhouse that is "Mark as hired" on the offer. A start date comes from the offer's start date.
- **Outcomes have the right words.** A company **rejects** a candidate. A candidate **withdraws** before an offer, or **declines** an offer.
- **An interview counts as held only when the ATS shows it happened**: a completed interview, a submitted scorecard or a recorded call. A booking alone is not a held interview.
- **Every number carries the ids it counted**, so the drawer it opens always adds up to the number.

The full set of rules for contributors and AI agents is in [CLAUDE.md](CLAUDE.md).

---

## Where data comes from

| Source | How | What you need |
|---|---|---|
| **Greenhouse** | Harvest API (v3), synced every 10 minutes by a scheduled job, plus webhooks | A Greenhouse Harvest API key with read access |
| **CSV import** | Upload an export from any ATS; columns are mapped and stages normalized | A CSV with at least candidates and stages |
| **Example data** | Built in; try every page without connecting anything | Nothing |
| **Juicebox** | Its MCP server, signed in with OAuth | A Juicebox account |
| **BrightHire / Metaview** | Their MCP servers, signed in with OAuth. Stores call facts only: time, length, stage, role, interviewers. Never transcripts or candidate names | An admin account in the tool. BrightHire must allowlist your callback address first (see [Known issues](#known-issues)) |
| **AI** | Bring your own key (OpenAI, Anthropic and others), kept in memory or in an encrypted vault | Your own API key |

---

## Security

- **Every row belongs to one organization.** All tables use Postgres row-level security, scoped by `organization_id`. A member reads only their organization's data.
- **ATS and tool secrets stay on the server.** Greenhouse keys and OAuth tokens are encrypted and read only by Edge Functions with the service role. The browser never sees them.
- **AI keys.** Your AI key is kept in memory for the session, or in a vault encrypted in your browser (PBKDF2 and AES-GCM) with a passphrase that is never stored. Lose the passphrase and the key is gone.
- **Candidate names are optional.** Names are shown only to members given that permission, and are stored encrypted.
- **What goes to an AI provider.** The assistant works mostly from a precomputed summary of counts and ids, but it has **not** been proven to strip every personal detail before a request leaves. With AI on, assume some candidate and employee data reaches the provider you chose.
- **Shared links.** Leader View and report links are read-only snapshots with an expiry date.
- **Outside review.** The code was reviewed many times by AI agents (Claude and OpenAI Codex). **It has not had an independent security audit by a person.** Have one done before you put real candidate data in it.

---

## Running it yourself

**Free, no support, no guarantees: you install and use this at your own risk.**

What you need:

- **Node.js** 20 or later and npm.
- **A Supabase project** (Postgres, Auth, Edge Functions, `pg_cron` and Vault). The free tier is enough to try it; real data needs a paid plan.
- **A host for the web app.** It is a Create React App build; Vercel is what it was built on (`vercel.json` and the functions in `api/`), but any static host works for the app itself.
- **Optional:** a Resend account for emails, and accounts in the tools you connect.

The short version:

```bash
npm install
cp .env.example .env.local      # set REACT_APP_SUPABASE_URL and REACT_APP_SUPABASE_ANON_KEY
npm start                       # the app on http://localhost:3000, with example data
```

To run it for real you also apply every file in `supabase/migrations/` in order, starting with `000_baseline.sql`. Apply them one file at a time, for example `for f in supabase/migrations/*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f" || break; done`, because `087` drops indexes `CONCURRENTLY`, which cannot run inside a transaction. Leave out `supabase/migrations_dev_only/`. Then deploy the Edge Functions in `supabase/functions/` with `--no-verify-jwt` (each one checks its caller itself), set their secrets (`supabase secrets set …`; the names are in each function's `Deno.env.get` calls), and create the Vault secrets the scheduled jobs read (each migration that schedules a job says which, in its header). **The code points at platovue.com in a number of places** (sign-in return addresses, email links, CORS origins, OAuth callbacks). Search for `platovue.com` and change each one to your own address. Also replace the placeholders `YOUR_PROJECT_REF` (your Supabase project, in `vercel.json`) and `YOUR_BING_SITE_VERIFICATION_TOKEN` (in `public/index.html`; delete that tag if you do not use Bing).

The checks the owner runs before every change:

```bash
npm test -- --watchAll=false   # about 13,000 Jest tests
npm run typecheck
npm run build
npm run qa:all                 # tests, typecheck, build, lint and the UI audits
```

---

## Make it yours

This whole project was vibe coded: an AI coding agent wrote nearly every line, directed by one person describing what they wanted and checking it on real data. So the way to make it yours is the way it was made. It was built for one team, yours is different, and nobody here will change it for you. Hand the code to a coding agent (Claude Code, Codex or similar) and let it walk you through. Paste this:

```text
This is PlatoVue: a recruiting analytics app (React + TypeScript on Supabase) that reads Greenhouse or a CSV export
and shows hiring, pipeline, people and planning pages. Its code is at <this repository's address>.
I want to run it for my own team and adapt it. If you do not have the code yet, get it from that address first
and tell me where you put it.

Assume I know nothing about Supabase, Edge Functions or deploying a web app. Walk me through everything, one step
at a time. Ask me one question at a time, wait for my answer, and never assume I already have something set up.
When a step needs me to click or type somewhere, tell me exactly where and what, and wait until I say it is done.

Read README.md and CLAUDE.md first. CLAUDE.md holds the rules the app counts by; keep them.

Start by finding out what I have, and help me get whatever is missing:
- Node.js and npm on my computer. Check for me.
- A Supabase project. Explain the free and paid plans from Supabase's own pages. Do not guess.
- My ATS: Greenhouse (I will need a Harvest API key; tell me which permissions, from Greenhouse's own docs) or
  another ATS (then a CSV export; tell me which columns matter).
- Where I want the app to live (a web address), and whether I use Vercel or another host.

Then:
1. Run the app locally with its example data, so we know it works as it comes. Show it to me.
2. Set up my Supabase project: apply the files in supabase/migrations in order, one at a time with psql, starting with
   000_baseline.sql (not migrations_dev_only). Deploy the functions with
   --no-verify-jwt, set their secrets and the Vault secrets the scheduled jobs need. Replace every platovue.com
   address and every YOUR_PROJECT_REF placeholder in the code with mine, and show me the list before you change them.
3. Connect my data, then check a few numbers with me against my ATS before I trust any page.
4. Only then ask what I want changed. Make one change at a time. After each one, run the tests, the typecheck
   and the build, and show me the result before going on.

Rules for the whole job:
- Do not weaken what protects people's data: row-level security, the encryption of keys and tokens, the
  permission to see candidate names, what is sent to AI providers. If a change touches those, stop and explain it
  to me first.
- Never put a service-role key or any secret in a REACT_APP_ variable or in the browser.
- Keep my company's data, names and keys out of anything I might publish, including commits and screenshots.
- If you are not sure what Supabase, Greenhouse or another tool requires, look it up on their own pages and tell
  me where you read it.
```

The same rule applies to whatever the agent builds for you: no support, no guarantees.

---

## Tested on real data

PlatoVue was used every day on a live Greenhouse account. These were checked against Greenhouse on that account:

- The Greenhouse sync (Harvest v3), every 10 minutes.
- Hires, offers out, accept rate and start dates.
- Open roles, their pipelines and time in stage.
- Interviews booked and held, and scorecards.
- Recruiter, hiring manager, interviewer and sourcer pages.
- Leader View shared links.

Nothing else is claimed here. CSV imports from ATSs other than Greenhouse were tested on sample files only. The BrightHire and Metaview connections have never completed a real sign-in (see below). Everything else was tested by the automated tests, on example data, or not at all.

---

## Known issues

**Free, no support, no guarantees.** Nothing below will necessarily be fixed.

- **BrightHire will not connect until it approves your address.** BrightHire lets a hosted web app register only after its support team allowlists that app's exact callback address (`https://<your-project>.supabase.co/functions/v1/interview-recordings-integration/callback`). Until then, Connect says so.
- **Metaview has never been tested** against a real account. Its numbers stay on the Settings page until a real sync is checked.
- **One test passes only in US timezones.** A weekly count in the Leader View tests fails in timezones east of UTC, such as Tokyo or Auckland.
- **A shared Leader View's "Week of" label** can show the day before for a viewer west of the person who shared it.
- **Edge Functions refuse every browser until you set `ALLOWED_ORIGINS`** (a Supabase secret listing your app's address). This is on purpose; it looks like a broken app until you set it.
- **Changes from October 9 to November 14, 2026 were not part of the last full code review.**
- **The chance-to-fill estimates run high.** On the account it was built on, roles shown as likely to fill were filled from those same candidates less often than the estimate said. The pipeline drawer shows past estimates beside what happened, once enough past roles have an outcome. Treat a green pipeline as a hint, not a reason to stop sourcing.
- **The code is large** (about 2,500 files and 137 database migrations) and was written for one team's habits. Expect to read and change it.

---

## Licence, third-party notices and trademarks

PlatoVue's own code is under the **MIT licence**: see [LICENSE](LICENSE). It is provided "as is", without warranty of any kind. Third-party notices are in [NOTICE.md](NOTICE.md).

**Trademarks.** Greenhouse, iCIMS, Lever, Workday, BrightHire, Metaview, Juicebox, Claude, OpenAI, Supabase and Vercel are trademarks of their owners. Their names and logos are used here only to say what PlatoVue works with; this project is not made, endorsed or supported by any of them.
