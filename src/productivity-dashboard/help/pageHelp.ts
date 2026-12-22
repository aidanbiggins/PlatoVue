// The help text the pages' help drawers show, in one light module. The pages
// import it from here and the help center reads the same objects, so the
// drawer and the guide cannot disagree. No React components and no page
// files are imported here (the help center bundles this); small service
// constants are fine.
//
// Left in the page files because they hold JSX or need live data: Ask
// PlatoVue (assistantCanvasHelp.tsx), Interviewers (interviewerHelp), Sourcers
// (sourcerHelp) and Interview calendar (calendarHelp).

import type { HelpContent } from '../components/common/HelpDrawer';
import type { SubViewHelpContent } from '../components/v2/SubViewHeader';
import { DEFAULT_HYGIENE_SETTINGS } from '../types/dataHygieneTypes';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../types/pipelineTypes';
import { commandCenterHelp, overviewPageHelp, recruiterPageHelp, PRODUCTIVITY_HELP, HIRING_MANAGERS_PAGE_HELP } from './pageHelp/commandCenter';
import { BOTTLENECKS_PAGE_HELP, HM_FRICTION_PAGE_HELP, OFFERS_PAGE_HELP, QUALITY_PAGE_HELP, SOURCE_MIX_PAGE_HELP, VELOCITY_PAGE_HELP, DATA_HEALTH_PAGE_HELP } from './pageHelp/reports';
import { CAPACITY_PAGE_HELP, FORECASTING_PAGE_HELP, HIRING_BLUEPRINT_PAGE_HELP, SCENARIOS_PAGE_HELP, ON_TRACK_PAGE_HELP } from './pageHelp/plan';
import { LEADER_VIEW_HELP, PIPELINE_REVIEW_HELP, OPEN_REQ_STATUS_HELP } from './pageHelp/views';
import { characterSheetsHelp } from './pageHelp/characterSheets';

export * from './pageHelp/shared';
export * from './pageHelp/commandCenter';
export * from './pageHelp/reports';
export * from './pageHelp/plan';
export * from './pageHelp/views';
export * from './pageHelp/entities';
export * from './pageHelp/recordings';
export * from './pageHelp/admin';

/** Either shape a help drawer accepts (HelpContent, or SubViewHelpContent's description form). */
export type PageHelp = HelpContent | SubViewHelpContent;

const DEFAULT_STALLED_DAYS = DEFAULT_HYGIENE_SETTINGS.stalledThresholdDays;
const DEFAULT_TTF_TARGET_DAYS = DEFAULT_PIPELINE_BENCHMARKS.targetTotalTTF;

/**
 * Each page's help, keyed by the nav id pageMeta.ts uses. Pages whose text
 * depends on a setting are shown at the app default.
 */
export const PAGE_HELP_BY_NAV_ID: Record<string, PageHelp> = {
  'group:command-center': commandCenterHelp(DEFAULT_TTF_TARGET_DAYS),
  'tab:open-req-status': OPEN_REQ_STATUS_HELP,
  'tab:leader-view': LEADER_VIEW_HELP,
  'tab:pipeline-review': PIPELINE_REVIEW_HELP,
  'diagnose:overview': overviewPageHelp(DEFAULT_STALLED_DAYS),
  'diagnose:recruiter': recruiterPageHelp(DEFAULT_STALLED_DAYS),
  'diagnose:activity': PRODUCTIVITY_HELP,
  'diagnose:hiring-managers': HIRING_MANAGERS_PAGE_HELP,
  'diagnose:hm-friction': HM_FRICTION_PAGE_HELP,
  'diagnose:character-sheets': characterSheetsHelp,
  'diagnose:bottlenecks': BOTTLENECKS_PAGE_HELP,
  'diagnose:velocity': VELOCITY_PAGE_HELP,
  'diagnose:quality': QUALITY_PAGE_HELP,
  'diagnose:offers': OFFERS_PAGE_HELP,
  'diagnose:source-mix': SOURCE_MIX_PAGE_HELP,
  'diagnose:data-health': DATA_HEALTH_PAGE_HELP,
  'plan:hiring-blueprint': HIRING_BLUEPRINT_PAGE_HELP,
  'plan:capacity': CAPACITY_PAGE_HELP,
  'plan:forecasting': FORECASTING_PAGE_HELP,
  'plan:scenarios': SCENARIOS_PAGE_HELP,
  'plan:on-track': ON_TRACK_PAGE_HELP,
};
