# Connect PlatoVue to Claude

PlatoVue has an MCP server. Once you connect it, Claude can answer questions with the same summary numbers your dashboard shows.

## What Claude can see

- Summary numbers your dashboard shows, such as time to fill, pipeline health and hires.
- Only for the organizations you tick when you approve the connection.
- Never candidate names or records.
- Every request is logged for your organization admins. The log holds who asked, which tool and when. It never holds the question or the answer.

Claude can only read. It cannot change anything in PlatoVue.

## The server address

```
https://app.platovue.com/api/mcp
```

Settings, Connected apps shows this address with a Copy button.

## Connect from claude.ai

1. Open Settings, then Connectors.
2. Choose Add custom connector.
3. Paste the server address.
4. Sign in with your PlatoVue login. On the approval page, tick the organizations to include and choose Approve.

## Connect from Claude Code

```
claude mcp add --transport http platovue https://app.platovue.com/api/mcp --callback-port 3118
```

Then type `/mcp` in Claude Code, choose `platovue`, and sign in. Port 3118 is the one PlatoVue allows for the sign-in return, so keep `--callback-port 3118`.

## Filters

Every tool takes the same filters, so Claude can answer for one manager's team, one recruiter or one department instead of the whole company.

| Parameter | What it does |
|---|---|
| `hiring_managers` | Names, emails or ids of hiring managers. |
| `include_reports` | With `hiring_managers`: also include everyone below them in the org chart. |
| `recruiters` | Names, emails or ids of recruiters. |
| `departments` | Greenhouse department or cost center. The reply says which one each value matched. |
| `req_ids` | Requisition ids, bare Greenhouse job numbers or JR numbers. |
| `start_date`, `end_date` | ISO dates. Default: the last 90 days, as the dashboard. |

Two tools use them:

- `get_funnel_weekly`: one row per week with recruiter screens, hiring manager screens, onsites, offers extended, offers accepted and starts. Beside each stage's entered count is a held count (`recruiter_screens_held`, `hm_screens_held`, `onsites_held`): the interviews the Interview Calendar calls held that week, each interview once. An interview recorded only by a scorecard (never scheduled in Greenhouse) counts as held on the day the scorecard names unless the organization turns that off in Settings, Organization. A held count is null when the data records no interview at that stage. `group_by` splits it by hiring manager or department.
- `get_reqs`: one row per requisition with hiring manager, recruiter, department, days open, last activity, candidates by stage, offers out, hires, source mix and a risk flag (stalled, zombie or pipeline gap, the same marks as Open Req Status).

A name that does not match is an error, never company-wide data. Claude is told what did not match instead of getting a number for the wrong scope.

Two organization settings (Settings, Organization, admins only) shape the answers:

- **Show people names to AI connections.** Off by default: Claude sees "Recruiter N" and "Manager N". When on, it sees recruiter and hiring manager names. Candidate names are never shared either way.
- **Timezone.** Weeks in AI answers and server reports run Monday to Sunday in this timezone (UTC until set). The dashboard itself uses your browser's clock, so set this to the zone your team reads weeks in or the boundary days will differ.

## Disconnect

Settings, Connected apps, "Your connected apps". Choose Disconnect on the app and confirm. Access ends right away; connect again any time. To change which organizations an app covers, disconnect it and connect again.

## Where admins see activity

Organization admins see the last 50 requests for the current organization under Settings, Connected apps, "Activity": when, who, tool and status.

## Operator notes

- The consent page is `/connect/approve`. Supabase's OAuth server sends people there with `?authorization_id=<uuid>`. A signed-out visitor is sent to sign-in and returned to the same address.
- On Approve the page first calls `mcp_set_client_organizations(p_client_id, p_org_ids)` (migration 112). If that fails, nothing is approved.
- The OAuth server, redirect allow-list (`https://claude.ai/api/mcp/auth_callback`, `http://localhost:3118/callback`) and the server itself are set up per the plan, sections 4 and 10.

## Phase 2 tools

- `get_offers` — one row per offer extended in the range: role, hiring manager, recruiter, offer date, status (pending, accepted, declined, closed), decision date, start date, decline reason category. No candidate identifiers. "Closed" means the company closed the application after extending; Greenhouse data carries no rescinded state.
- `get_dispositions` — counts of candidates who left in the range: rejected by the company, withdrew before an offer, or declined an offer; by stage of exit, by source and by reason category, with the share that has no reason recorded.
- `get_source_performance` — per source category, per named source (agency names) or per requisition: candidates, screens, HM screens, onsites, offers, hires and the conversion at each step, for candidates who entered the pipeline in the range. Rates are blank below ten in the denominator.
- `get_conversion` — screen to HM screen, HM screen to onsite, onsite to offer, offer to hire and onsite to hire for candidates who first entered the from-stage in the range. `in_person` is not available: the Greenhouse sync records no interview location.
- `get_blueprint` — what it would take to hire N people into a role: the date at P50, P75 or P90 of past hires like this, whether a start date holds and how likely it is, the date each step must be reached, how many people must reach each step (and per week), and where past hires came from. Takes `function` (required), `level`, `job_family`, `location_type`, `hires` (1–50), `start_by` (YYYY-MM-DD) and `confidence` (50, 75 or 90). The same engine as the Hiring Blueprint page, counted from the data date; roles with fewer than 5 measured hires use a wider group, and the answer says which. Aggregates only. Juicebox outreach and interview hours are on the page, not in the answer. Needs access to the Hiring Blueprint page; a member with fixed filters does not have it. `ask` answers a hiring-plan question ("what would it take to hire 3 senior engineers by March?") the same way.

## Phase 3 tools

- `save_view(name, filters…)`, `list_views`, `delete_view` — save a named set of filters for your account (for example `exec-team-view` = three hiring managers with `include_reports`). Pass `view` on any tool afterwards; filters given on the call win over the view's. Views belong to you, not the organization.
- `create_leader_link(view or filters, expiry_days 7|30|90)` — a login-free Leader View page for the scope, as a link. It needs at least one hiring manager in scope, shows open roles, pipeline and time to fill, and never candidate names or ids. Names are pseudonyms unless "Show people names to AI connections" is on.
- `ask` now reads filters out of the question itself: "funnel for Bastian's org last 4 weeks" becomes hiring manager Bastian with his reporting line over the last four Monday weeks. The response says what it parsed under `filter_context.parsed_from_question`. Explicit filters and a `view` win over anything parsed; an ambiguous or unknown name is left out, never guessed.
