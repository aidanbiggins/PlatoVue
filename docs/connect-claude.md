# Connect PlatoVue to Claude

PlatoVue has an MCP server. Once you connect it, Claude can answer questions with the same summary numbers your dashboard shows.

## What Claude can see

- Summary numbers your dashboard shows, such as time to fill, pipeline health and hires.
- Only for the organizations you tick when you approve the connection.
- Never candidate names or records.
- Every request is logged for your organization admins. The log holds who asked, which tool and when. It never holds the question or the answer.

Claude mostly reads. Three tools write, and only these things:

- `save_view` and `delete_view` save and remove your own named sets of filters. They are stored on your account, change nothing anyone else sees, and change no data.
- `create_leader_link` makes a login-free Leader View link for a scope. Anyone with the link can open it until it expires (7, 30 or 90 days). It never shows candidate names or ids.

Nothing else in PlatoVue or Greenhouse can be changed through Claude.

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

Fourteen tools take the same filters, so Claude can answer for one manager's team, one recruiter or one department instead of the whole company: `get_overview`, `get_pipeline`, `get_people`, `get_actions`, `get_outreach`, `ask`, `get_funnel_weekly`, `get_reqs`, `get_offers`, `get_dispositions`, `get_source_performance`, `get_conversion`, `save_view` and `create_leader_link`.

| Parameter | What it does |
|---|---|
| `hiring_managers` | Names, emails or ids of hiring managers. |
| `include_reports` | With `hiring_managers`: also include everyone below them in the org chart. |
| `recruiters` | Names, emails or ids of recruiters. |
| `departments` | Greenhouse department or cost center. The reply says which one each value matched. |
| `req_ids` | Requisition ids, bare Greenhouse job numbers or JR numbers. |
| `period` | `last_90d` (default) or `last_365d`, when no dates are given. Not on `get_reqs`, `get_funnel_weekly` or `create_leader_link`. |
| `start_date`, `end_date` | Calendar dates as YYYY-MM-DD, in the organization timezone. Give both or neither. Default: the last 90 days, as the dashboard. |

Two of them in detail:

- `get_funnel_weekly`: one row per week with recruiter screens, hiring manager screens, onsites, offers extended, offers accepted and starts. Beside each stage's entered count is a held count (`recruiter_screens_held`, `hm_screens_held`, `onsites_held`): the interviews the Interview Calendar calls held that week, each interview once. An interview recorded only by a scorecard (never scheduled in Greenhouse) counts as held on the day the scorecard names unless the organization turns that off in Settings, Organization. A held count is null when the data records no interview at that stage. `group_by` splits it by hiring manager or department. Choose the weeks with `weeks` (counted back from today, default 6) or with `start_date` and `end_date` (the Monday weeks that cover the range, counted back from `end_date`, at most 52), not both. `window` in the reply says which weeks were counted.
- `get_reqs`: one row per requisition with hiring manager, recruiter, department, days open, last activity, candidates by stage, offers out, hires, source mix and a risk flag (stalled, zombie or pipeline gap, the same marks as Open Req Status). It shows requisitions as they stand now: dates do not change the rows, and the reply says so under `notes`.

A name that does not match is an error, never company-wide data. Claude is told what did not match instead of getting a number for the wrong scope.

Two organization settings (Settings, Organization, admins only) shape the answers:

- **Show people names to AI connections.** Off by default: Claude sees "Recruiter N" and "Manager N". When on, it sees recruiter and hiring manager names. Candidate names are never shared either way.
- **Timezone.** Weeks in AI answers and server reports run Monday to Sunday in this timezone (UTC until set). The dashboard itself uses your browser's clock, so set this to the zone your team reads weeks in or the boundary days will differ.

## Errors

Every refusal has the same fields: `error` (a sentence), `error_code`, `error_param` (the input at fault, when there is one), `retryable`, `retry_after_seconds` (when retryable, the longest you should need to wait) and `help`. New codes may be added; none is renamed or removed. An input of the wrong type is turned away by the protocol before it reaches a tool, so that message has no code.

| `error_code` | What happened |
|---|---|
| `no_organization` | The account belongs to no PlatoVue organization. |
| `organization_required` | The account has several organizations and the call named none. |
| `organization_not_found` | The connection does not cover that organization. |
| `page_closed` | An admin closed the page this answer comes from. |
| `filters_locked` | An admin fixed filters the connector cannot apply here. |
| `unknown_person` | No hiring manager or recruiter matched. |
| `ambiguous_person` | The name matches more than one person. |
| `hiring_manager_required` | The call needs a hiring manager. |
| `unknown_department` | No department or cost center matched. |
| `mixed_department_kinds` | Departments and cost centers were given together. |
| `unknown_requisition` | No requisition matched. |
| `invalid_date` | A date is missing its pair or is not a real YYYY-MM-DD date. |
| `invalid_date_range` | The range is backwards, too long, after the data, or given beside `weeks`. |
| `invalid_time_phrase` | `ask` could not read the time phrase in the question. |
| `no_org_chart` | No organization chart is published. |
| `not_in_org_chart` | The manager is not in the organization chart. |
| `view_not_found` | No saved view has that name. |
| `invalid_view_name` | The view name is not allowed. |
| `view_needs_filter` | A view was saved with no filter. |
| `leader_link_failed` | The leader page could not be built for that scope. |
| `unknown_function` | `get_blueprint` found no such function. |
| `invalid_plan` | Another plan input is wrong, or there are no past hires to plan from. |
| `plan_not_filterable` | A hiring-plan question was asked with filters. |
| `preparing` | The data is being built. |
| `rate_limited` | Over the hourly limit. |
| `upstream_error` | PlatoVue could not read its data just now. |
| `privacy_check_failed` | The answer failed the privacy check and was held back. |

The 17 read tools are marked read-only, so a client can run them without asking. `save_view`, `delete_view` and `create_leader_link` are marked as writes.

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

- `save_view(name, filters…)`, `list_views`, `delete_view` — save a named set of filters for your account (for example `team-west` = three hiring managers with `include_reports`). A name matches in any case: saving `Team-West` replaces `team-west`, and deleting a view that is already gone is not an error (the reply says `existed: false`). Pass `view` on any tool afterwards; filters given on the call win over the view's. Views belong to you, not the organization.
- `create_leader_link(view or filters, expiry_days 7|30|90)` — a login-free Leader View page for the scope, as a link. It needs at least one hiring manager in scope, shows open roles, pipeline and time to fill, and never candidate names or ids. Names are pseudonyms unless "Show people names to AI connections" is on.
- `ask` now reads filters out of the question itself: "funnel for Avery's org last 4 weeks" becomes hiring manager Avery with their reporting line over the last four Monday weeks. The response says what it parsed under `filter_context.parsed_from_question`. Explicit filters and a `view` win over anything parsed; an ambiguous or unknown name is left out, never guessed.
