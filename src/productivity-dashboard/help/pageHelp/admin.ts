// Staff pages: the sentences behind the super-admin Organizations page's
// First visit view. One wording, one place: the panel "?" and the page's help
// drawer read them from here. The rules are migration 135
// (admin_first_visit_funnel).

import type { PanelHelp } from '../panelHelp';

/** The First visit table's "?" and its part of the Organizations page help. */
export const FIRST_VISIT_FUNNEL_HELP: PanelHelp = {
  lead: 'Each organization created in the last 90 days, and what its people did on their first visits.',
  points: [
    'Each number counts recorded events. Open a number to see them.',
    'Came back: later calendar days within 7 days of creation with a session, in the organization\'s timezone.',
    'First run is not counted for an organization with Greenhouse; its screen can show before the connection check answers.',
    'Sync ready: whole minutes from the first Greenhouse connect to the first sync ready.',
  ],
  details: [
    'Left out: test organizations, organizations PlatoVue staff created, and anything staff did in an organization. Organizations with example data stay in.',
    'Only fixed codes are shown with each event, never free text.',
    'Counts, not rates: small counts make rates misleading.',
  ],
};
