// Harvest v3 → v1-shape adapters (migration steps 2a + 2b; wired in step 3).
//
// Greenhouse turns Harvest v1/v2 keys off after 2026-10-31. These adapters
// read v3 and hand the backfill's EXISTING persist code the same v1-shaped
// objects it reads today: same field names, nesting, value types and string
// casing. Persist code, row ids, event ids, raw_data shapes, SQL RPCs and the
// client stay unchanged. greenhouse-backfill picks v3 per resource when
// gh_integrations.harvest_api_version[resource] = 'v3' and the org's v3
// credential loads (_shared/greenhouseV3Dispatch.ts); otherwise v1.
//
// Batch B (applications, offers, interviews, scorecards) carries its own
// mapping tables at the top of each file; activityPages.ts turns them into
// v1-shaped pages.
//
// Every fetch is a GET through _shared/greenhouseV3.ts (read-only guard,
// token cache, rate limits). Each fetch* generator yields HarvestPageResult
// pages whose nextUrl is the v3 rel="next" cursor URL: checkpoint it in
// gh_sync_state.next_url and pass it back as { nextUrl } to resume. v3
// cursors must be sent alone, so filters only go on the first request.
// In-flight v1 next_url values must be cleared when a resource switches.
//
// Delta filter: v1 `updated_after=<iso>` → v3 `updated_at=gte|<iso>`
// (pipe-delimited operator object on every list endpoint; common.ts).
//
// ============================================================================
// MAPPING: what each persist function reads, and where v3 gets it
// ============================================================================
// | Resource / v1 field read                | v3 source                                      | Note |
// |-----------------------------------------|------------------------------------------------|------|
// | USERS  (persistUsers)                   | GET /v3/users                                  |      |
// |   id, name, first_name, last_name       | same                                           |      |
// |   primary_email_address                 | primary_email                                  | rename |
// |   disabled                              | deactivated                                    | rename; `=== true` |
// |   created_at (→ ats_created_at)         | created_at                                     | parity: must be identical (bounds outcome credit) |
// |   updated_at                            | updated_at                                     |      |
// |   "[HARVEST]" service accounts          | hidden unless show_service_accounts=true       | name filter stays as a 2nd guard |
// |   delta updated_after                   | updated_at=gte|<iso>                           |      |
// | OFFICES / DEPARTMENTS (counts, lookups) | GET /v3/offices, /v3/departments               | full list, no delta |
// |   child_ids                             | rebuilt from parent_id                         | v3 dropped it |
// |   office primary_contact_user_id        | primary_in_house_contact_user_id               | rename |
// |   office location {name}                | location (string)                              | wrapped back |
// | SOURCES (loadSourceTypes)               | GET /v3/sources                                |      |
// |   id, name, type{id,name}               | same                                           | no change |
// | JOB STAGES (processJobStages)           | GET /v3/job_interview_stages                   |      |
// |   id                                    | id                                             | PARITY: must equal v1 job_stage id (gh_stage_mapping key) |
// |   name, job_id                          | same                                           |      |
// |   priority                              | sort_order                                     | rename |
// |   interviews[] {id, name}               | GET /v3/job_interviews?job_interview_stage_ids= | PARITY: id must equal v1 interviews[].id (gh_interview_steps key) |
// |   interviews[].schedulable              | scheduling_type == needs_scheduling            | case-insensitive |
// |   interviews[].estimated_minutes        | duration                                       |      |
// |   (new) active=false stages/interviews  | returned too                                   | v1 may have listed current plan only; harmless (insert-only mapping) |
// |   delta updated_after                   | updated_at=gte|<iso>                           | does adding an interview bump the stage? unknown |
// | JOB POSTS (processJobPosts)             | GET /v3/job_posts?live=true&active=true        | full each pass, as today |
// |   job_id, internal, live, first_published_at | same                                      |      |
// |   external                              | internal === false                             | v3 dropped `external` |
// | CANDIDATES (processCandidates, names)   | GET /v3/candidates?fields=id,first_name,last_name | no contact PII requested or kept |
// |   id → person key gh:<id>               | id                                             | PARITY: must equal v1 candidate id |
// |   delta updated_after                   | updated_at=gte|<iso>                           |      |
// | JOBS (persistJobs + field rules)        | GET /v3/jobs                                   |      |
// |   id, name, requisition_id, status      | same (status open/draft/closed lowercase)      |      |
// |   opened_at, closed_at, created_at      | same                                           | CHECK: v1 opened_at ratcheted forward; v3 doc says "first transitioned to open" |
// |   is_template                           | is_template (true/null)                        | persist tests === true |
// |   departments[].name                    | department_id → /v3/departments.name           | ONE department in v3 (sync read [0] only) |
// |   offices[].name                        | office_ids[] → /v3/offices.name                | order = v3 office_ids order |
// |   hiring_team.recruiters[]{id,responsible} | /v3/job_owners type=recruiter: user_id, responsible | lists sorted by owner row id |
// |   hiring_team.coordinators/sourcers     | /v3/job_owners type=coordinator/sourcer        | not read today |
// |   hiring_team.hiring_managers[].id      | /v3/job_hiring_managers.user_id                | no responsible flag: persist takes the FIRST; we list oldest assignment first. PARITY: hiring_manager_id |
// |   openings[].id, opening_id, opened_at, closed_at, application_id | /v3/openings same names | sorted by sort_order, id |
// |   openings[].status 'open'/'closed'     | open (boolean)                                 | string rebuilt |
// |   openings[].close_reason.name          | close_reason_id → /v3/close_reasons.name       |      |
// |   custom_fields{key: value}             | custom_fields{name_key: {name,type,value}}     | flattened to .value, re-keyed by slug(display name) (common.ts) |
// |   business_unit / cost_center (string or {name}) | .value (single-select label string)   | TRAP avoided: {name} on v3 is the field LABEL |
// |   currency {value|amount, unit}         | .value object                                  | normalized to {value, unit} |
// |   delta updated_after                   | updated_at=gte|<iso>                           | + fetchV3JobIdsWithChildChanges for owner/HM/opening edits |
// ============================================================================
//
// KNOWN v1/v3 DIFFERENCES that these adapters cannot settle without real data
// (check each in the shadow run before switching a resource):
//   1. Ids: v3 job_interview_stage, job_interview, user, candidate, job and
//      opening ids are assumed equal to v1's. Use idParity().
//   2. custom_fields keys: v1 keyed by a slug of the display name (observed in
//      Settings); v3 by name_key. We re-key by slug(name). Confirm on Contoso
//      that raw_data.custom_fields keys (business_unit, cost_center, mapped
//      custom:<key> rules) come out identical.
//   3. Single-select, multi-select, currency and user value shapes in v3 are
//      only documented as "object | string | number | array | boolean"; the
//      examples show a label string for single_select.
//   4. Hiring-manager order (persist takes the first): v1 order undocumented.
//   5. Job opened_at semantics (v1 ratcheted; v3 "first transitioned").
//   6. Child edits (owner, HM, opening) may not bump job.updated_at; removals
//      leave no row for any delta to find.
//   7. Inactive job stages / interviews: v3 lists them, v1 may not have.
//   8. Users: v3 hides service accounts by default; deactivated users still
//      come back.

export {
  V3_ID_CHUNK,
  V3_PER_PAGE,
  customFieldsToV1,
  idParity,
  updatedSinceQuery,
  v1CustomFieldKey,
  type V1ShapedPage,
  type V3CustomFieldEntry,
  type V3WalkStart,
} from './common.ts';
export { fetchV3UserPages, userToV1, type V1User, type V3User } from './users.ts';
export {
  departmentsToV1,
  fetchV3Departments,
  fetchV3Offices,
  officesToV1,
  type V1Department,
  type V1Office,
  type V3Department,
  type V3Office,
} from './orgStructure.ts';
export { fetchV3SourcePages, sourceToV1, type V1Source, type V3Source } from './sources.ts';
export {
  fetchV3JobStagePages,
  fetchV3JobStagesForJob,
  jobStageToV1,
  jobStagesToV1,
  type V1JobStage,
  type V1JobStageInterview,
  type V3JobInterview,
  type V3JobInterviewStage,
} from './jobStages.ts';
export { fetchV3LiveJobPostPages, jobPostToV1, type V1JobPost, type V3JobPost } from './jobPosts.ts';
export {
  V3_CANDIDATE_NAME_FIELDS,
  candidateNameToV1,
  fetchV3CandidateNamePages,
  type V1CandidateName,
  type V3CandidateName,
} from './candidates.ts';
export {
  JOB_CHILDREN_BY_ID_MAX,
  fetchV3JobChildren,
  fetchV3JobIdsWithChildChanges,
  fetchV3JobLookups,
  fetchV3JobPages,
  fetchV3JobPagesByIds,
  jobToV1,
  jobsToV1,
  openingToV1,
  type JobChildren,
  type JobLookups,
  type JobPageOptions,
  type V1Job,
  type V1Opening,
  type V3CloseReason,
  type V3Job,
  type V3JobHiringManager,
  type V3JobOwner,
  type V3Opening,
} from './jobs.ts';

// ----- Batch B: activity resources -------------------------------------------
// Names that batch A already exports for a different endpoint shape are
// re-exported under a prefixed alias (V3Source, V3JobInterviewStage,
// V3JobInterview, byId, V3_PER_PAGE).
export {
  V3_IDS_PER_REQUEST,
  bump,
  dateOnly,
  fetchV3All,
  fetchV3ByIds,
  missingIds,
  paginateV3List,
  v3Gte,
  v3ListRequest,
  type V3PassStart,
} from './v3Fetch.ts';
export {
  V3_REJECTION_TYPE_NAME,
  V3_TO_V1_APPLICATION_STATUS,
  applicationToV1,
  applicationsToV1,
  fetchV3Applications,
  lastStageFromHistory,
  loadApplicationPageLookups,
  loadApplicationTaxonomies,
  loadLastStages,
  sourceTypeMapFromV3,
  type ApplicationDifference,
  type ApplicationLookups,
  type ApplicationReport,
  type V1Application,
  type V3Application,
  type V3Referrer,
  type V3RejectionReason,
  type V3Source as V3ApplicationSource,
  type V3JobInterviewStage as V3ApplicationStageDefinition,
} from './applications.ts';
export {
  V3_TO_V1_OFFER_STATUS,
  fetchV3Offers,
  fetchV3OffersForApplicationsV1,
  flattenCustomFields,
  offerToV1,
  offersToV1,
  type OfferDifference,
  type OfferReport,
  type V1Offer,
  type V3CustomFieldValue,
  type V3Offer,
} from './offers.ts';
export {
  V1_INTERVIEW_STATUSES,
  V1_RESPONSE_STATUSES,
  V3_ONLY_INTERVIEW_STATUSES,
  fetchV3Interviews,
  fetchV3InterviewsByIdV1,
  groupInterviewers,
  interviewToV1,
  interviewsToV1,
  loadInterviewPageLookups,
  type InterviewDifference,
  type InterviewLookups,
  type InterviewReport,
  type V1ScheduledInterview,
  type V3Interview,
  type V3Interviewer,
  type V3JobInterview as V3InterviewStep,
} from './interviews.ts';
export {
  RECOMMENDATION_MAPPING_APPROVED,
  V3_TO_V1_RECOMMENDATION_PENDING_APPROVAL,
  fetchV3Scorecards,
  loadScorecardPageLookups,
  scorecardStepId,
  scorecardToV1,
  scorecardsToV1,
  type ScorecardDifference,
  type ScorecardLookups,
  type ScorecardReport,
  type V1Scorecard,
  type V3InterviewKit,
  type V3Scorecard,
  type V3ScorecardAnswer,
} from './scorecards.ts';
export {
  fetchV3ApplicationPagesV1,
  fetchV3InterviewPagesV1,
  interviewStatusSightings,
  type InterviewStatusSighting,
  fetchV3OfferPagesV1,
  fetchV3ScorecardPagesV1,
  newInterviewLookups,
  newScorecardLookups,
  startV3ApplicationPass,
  type ApplicationPass,
  type V1OfferPage,
} from './activityPages.ts';
