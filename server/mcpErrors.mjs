// One error shape for every PlatoVue connector tool. `error` is the sentence it
// has always been; beside it, a code a client can branch on, the input at
// fault, whether the same call can work later, and one line on what to do.
// Codes are contract: add, never rename or remove (docs/connect-claude.md
// lists them, held equal by scripts/test-mcp-scoped-tools.js).

const code = (help, retryAfter = null) => Object.freeze({ help, retryAfter });

export const ERROR_CODES = Object.freeze({
  // Organization
  no_organization: code('Ask an admin to invite this account to a PlatoVue organization.'),
  organization_required: code('Call again with organization set to one of the names listed.'),
  organization_not_found: code('Call list_organizations and use a name or id from it.'),
  // Access an admin set
  page_closed: code('Ask an organization admin for the page. Do not retry.'),
  filters_locked: code('Use PlatoVue itself, or ask an organization admin. Do not retry.'),
  // Filters
  unknown_person: code('Check the spelling, or use an email or id.'),
  ambiguous_person: code('Use the person\'s email or id.'),
  hiring_manager_required: code('Add hiring_managers.'),
  unknown_department: code('Use a department or cost center exactly as PlatoVue spells it.'),
  mixed_department_kinds: code('Give departments or cost centers, one kind per call.'),
  unknown_requisition: code('Use a JR number, a Greenhouse job id or an id from get_reqs.'),
  invalid_date: code('Give start_date and end_date together, both as YYYY-MM-DD.'),
  invalid_date_range: code('Choose another range.'),
  invalid_time_phrase: code('Reword the time phrase, or pass start_date and end_date.'),
  no_org_chart: code('Call again without include_reports, or ask an admin to import an organization chart.'),
  not_in_org_chart: code('Call again without include_reports, naming each manager.'),
  // Saved views and leader links
  view_not_found: code('Call list_views and use a name from it.'),
  invalid_view_name: code('Choose another name.'),
  view_needs_filter: code('Add at least one filter.'),
  leader_link_failed: code('Narrow the filters, or create the link in PlatoVue.'),
  // Hiring plans
  unknown_function: code('Use one of the names listed.'),
  invalid_plan: code('Fix the input the message names.'),
  plan_not_filterable: code('Ask without filters, or call get_blueprint.'),
  // Wait and call again
  preparing: code('Call again in about two minutes.', 120),
  rate_limited: code('Wait, then call again. The limit counts the last hour.', 3600),
  upstream_error: code('Call again in a minute.', 60),
  // Refused for safety
  privacy_check_failed: code('Nothing was returned on purpose. Use PlatoVue itself.'),
});

/** The error fields for a code. An unknown code is a programming error, so it throws. */
export function errorBody(error_code, error, param = null) {
  const spec = ERROR_CODES[error_code];
  if (!spec) throw new Error(`Unknown connector error code: ${error_code}`);
  return {
    error,
    error_code,
    ...(param ? { error_param: param } : {}),
    retryable: spec.retryAfter !== null,
    ...(spec.retryAfter !== null ? { retry_after_seconds: spec.retryAfter } : {}),
    help: spec.help,
  };
}

/** A refusal the caller can act on, thrown from a helper and answered as is. */
export class CallerError extends Error {
  constructor(error_code, message, param = null) {
    super(message);
    this.code = error_code;
    this.param = param;
  }
}
