import type { SourceCategoryMapping } from './sourceCategory';
import type { BlueprintSummary, BlueprintSummaryStatus } from './blueprintSummary';

type Row = Record<string, unknown>;
type SourceClassifier = (rows: Row[], mappings?: SourceCategoryMapping[]) => { candidates: Array<Row & { normalized_source_category: string }> };

const SOURCE_CATEGORIES = new Set(['Sourced', 'Applied (Job Board)', 'Applied (Career Site)', 'Referral', 'Internal', 'Agency', 'University', 'Unknown']);

function sourceMappings(value: unknown): SourceCategoryMapping[] {
  return rowsOf(rowOf(rowOf(value).enrichment).sourceCategoryMappings)
    .filter(mapping => typeof mapping.rawSource === 'string' && SOURCE_CATEGORIES.has(String(mapping.category)))
    .map(mapping => ({ rawSource: mapping.rawSource as string, category: mapping.category as SourceCategoryMapping['category'] }));
}

const rowOf = (value: unknown): Row => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const rowsOf = (value: unknown): Row[] => Array.isArray(value) ? value.map(rowOf) : [];
const textOf = (value: unknown): string | null => typeof value === 'string' ? value : null;
const stringsOf = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const scalarFields = (value: unknown, keys: string): Row => {
  const source = rowOf(value);
  return Object.fromEntries(keys.split(' ').filter(key => Object.prototype.hasOwnProperty.call(source, key)).map(key => {
    const item = source[key];
    return [key, typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item)) ? item : null];
  }));
};
const numberList = (value: unknown): number[] => Array.isArray(value) ? value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item)) : [];
const activityOf = (value: unknown): Row | null => value == null ? null : scalarFields(value, 'at label');
const optionalFields = (value: unknown, keys: string): Row | null => value == null ? null : scalarFields(value, keys);
const safeEntries = (value: unknown): Array<[string, unknown]> => Object.entries(rowOf(value)).filter(([key]) => !['__proto__', 'prototype', 'constructor'].includes(key));

export interface PublicShareScope {
  rootId: string | null;
  depth: 'own' | 'direct' | 'all';
  hiringManagerIds: string[] | null;
  filters: Record<string, string[]> | null;
}

const dimensionFields: Record<string, string> = {
  businessUnits: 'business_unit', costCenters: 'cost_center', functions: 'function', jobFamilies: 'job_family',
  levels: 'level', regions: 'location_region', locationTypes: 'location_type', recruiterIds: 'recruiter_id',
};

export function publicShareScope(value: unknown): PublicShareScope {
  const scope = rowOf(value);
  if (!['own', 'direct', 'all'].includes(String(scope.depth))) throw new Error('Invalid share scope');
  if (scope.rootId != null && typeof scope.rootId !== 'string') throw new Error('Invalid leader scope');
  const filters = rowOf(scope.filters);
  const allowed = new Set([...Object.keys(dimensionFields), 'sources']);
  for (const [key, selected] of Object.entries(filters)) {
    if (!allowed.has(key) || (selected != null && (!Array.isArray(selected) || selected.some(item => typeof item !== 'string')))) throw new Error('Unsupported share filter');
  }
  if (scope.hiringManagerIds != null && (!Array.isArray(scope.hiringManagerIds) || scope.hiringManagerIds.some(item => typeof item !== 'string'))) throw new Error('Invalid manager scope');
  return {
    rootId: textOf(scope.rootId), depth: scope.depth as PublicShareScope['depth'],
    hiringManagerIds: scope.hiringManagerIds == null ? null : stringsOf(scope.hiringManagerIds),
    filters: scope.filters == null ? null : Object.fromEntries(Object.entries(filters).map(([key, selected]) => [key, stringsOf(selected)])),
  };
}

export function matchesSharedReqFilters(value: unknown, scope: PublicShareScope): boolean {
  const req = rowOf(value);
  return Object.entries(dimensionFields).every(([key, field]) => {
    const selected = scope.filters?.[key];
    if (!selected?.length) return true;
    const actual = textOf(req[field]);
    if (key === 'recruiterIds' || key === 'locationTypes') return actual !== null && selected.includes(actual);
    return selected.includes(actual == null || actual === '' ? '__unspecified__' : actual);
  });
}

function scopedNodes(structure: Row, scope: PublicShareScope): Row[] {
  if (!scope.rootId) return [];
  const nodes = rowsOf(structure.nodes);
  if (!nodes.some(node => node.id === scope.rootId)) throw new Error('scope-empty');
  const children = new Map<string, Row[]>();
  for (const node of nodes) {
    const parent = textOf(node.parentId);
    if (!parent) continue;
    const siblings = children.get(parent) ?? [];
    siblings.push(node);
    children.set(parent, siblings);
  }
  const ids = new Set([scope.rootId]);
  const queue = scope.depth === 'own' ? [] : [...(children.get(scope.rootId) ?? [])];
  for (let index = 0; index < queue.length; index++) {
    const nodeId = textOf(queue[index].id);
    if (!nodeId || ids.has(nodeId)) continue;
    ids.add(nodeId);
    if (scope.depth === 'all') queue.push(...(children.get(nodeId) ?? []));
  }
  return nodes.filter(node => ids.has(String(node.id)));
}

const managerIds = (value: unknown): string[] => typeof value === 'string' ? [value] : stringsOf(value);

export function publicShareConfig(value: unknown, reqIds: Set<string>): Row {
  const config = rowOf(value);
  const result: Row = {};
  if (config.stageMapping != null) {
    const mapping = rowOf(config.stageMapping);
    result.stageMapping = {
      mappings: rowsOf(mapping.mappings).map(item => scalarFields(item, 'atsStage canonicalStage')),
      unmappedStages: [], isComplete: mapping.isComplete === true,
    };
  }
  if (config.openReqThresholds != null) result.openReqThresholds = scalarFields(config.openReqThresholds, 'movementBusinessDays stageAgeRatio');
  if (config.pipelineBenchmarks != null) {
    const benchmarks = rowOf(config.pipelineBenchmarks);
    result.pipelineBenchmarks = {
      ...scalarFields(benchmarks, 'targetTotalTTF'),
      stages: rowsOf(benchmarks.stages).map(stage => scalarFields(stage, 'stage targetDays maxDays targetPassRate minPassRate')),
    };
  }
  const stages = new Set(['LEAD', 'APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN', 'Other']);
  if (config.openReqStageVisibility != null) result.openReqStageVisibility = Object.fromEntries(safeEntries(config.openReqStageVisibility).filter(([key, setting]) => stages.has(key) && ['auto', 'show', 'hide'].includes(String(setting))));
  if (config.requisitionPurposes != null) result.requisitionPurposes = Object.fromEntries(safeEntries(config.requisitionPurposes).filter(([key, purpose]) => reqIds.has(key) && ['hiring', 'review_queue'].includes(String(purpose))));
  return result;
}

function nameMasker(masked: boolean): (value: unknown) => string | null {
  const names = new Map<string, string>();
  return value => {
    const name = textOf(value);
    if (!name || !masked) return name;
    if (!names.has(name)) names.set(name, `Person ${names.size + 1}`);
    return names.get(name)!;
  };
}

const reqFields = 'req_id req_number req_title recruiter_id hiring_manager_id status inferred_status level function job_family business_unit cost_center location_region location_city location_type opened_at closed_at first_opening_opened_at openings_count posted_external_at posted_internal_at posting_checked_at target_start_date';
// No `source`, `raw_source` or `source_type`: those are the ATS's own labels,
// tenant free text that can carry a referrer's name or address. The reader
// gets what the page computes from them — the normalized channel and the
// job-board flag — worked out here, once, where the labels are.
const candidateFields = 'req_id is_prospect current_stage current_stage_entered_at applied_at hired_at rejected_at withdrawn_at transferred_at offer_extended_at offer_accepted_at offer_rejected_at planned_start_at disposition credited_to_id';

/** A channel this function already assigned to a row on an earlier pass; null when the row still carries the ATS labels instead. */
const storedCategory = (row: Row): string | null => {
  const category = textOf(row.normalized_source_category);
  return category !== null && SOURCE_CATEGORIES.has(category) ? category : null;
};

const PROSPECTING = /prospect|recruiter|sourc/i;

/**
 * Which job board an application came through, by the rule the Leader view
 * applies to a row it holds in full (leaderViewService `boardOf`). Sourcing
 * and prospecting are not board traffic, whatever the label says.
 */
export function sourceBoardOf(value: unknown): 'linkedin' | 'indeed' | null {
  const row = rowOf(value);
  const source = `${textOf(row.raw_source) ?? ''} ${textOf(row.source) ?? ''}`;
  if (PROSPECTING.test(source) || /prospect/i.test(textOf(row.source_type) ?? '')) return null;
  if (/linkedin/i.test(source)) return 'linkedin';
  if (/indeed/i.test(source)) return 'indeed';
  return null;
}

export function sanitizeLiveLeaderData(value: unknown, savedScope: unknown, masked: boolean, classify: SourceClassifier, publicIdentifiers = true): Row {
  const input = rowOf(value);
  const scope = publicShareScope(savedScope);
  const structure = rowOf(input.structure);
  const nodes = scopedNodes(structure, scope);
  const matches = rowOf(structure.matches);
  const managers = new Set(scope.rootId ? nodes.flatMap(node => managerIds(matches[String(node.id)])) : scope.hiringManagerIds ?? []);
  if (!managers.size) throw new Error('scope-empty');
  const requisitions = rowsOf(input.requisitions).filter(req => {
    const owners = [textOf(req.hiring_manager_id), ...managerIds(rowOf(req.raw_data).hiring_manager_ids)];
    return owners.some(owner => owner !== null && managers.has(owner)) && matchesSharedReqFilters(req, scope);
  });
  const reqIds = new Set(requisitions.map(req => String(req.req_id)));
  const sources = scope.filters?.sources ?? [];
  const mappings = sourceMappings(input.config);
  // A row fresh from the table carries the ATS labels and is classified
  // here; a row this function served before carries the channel and the
  // board flag it was given and no label to read again, so those stand.
  const inScope = rowsOf(input.candidates).filter(candidate => reqIds.has(String(candidate.req_id)));
  const classified = classify(inScope, mappings).candidates;
  const scoped: Array<Row & { normalized_source_category: string; source_board: 'linkedin' | 'indeed' | null }> = inScope.map((candidate, index) => ({
    ...candidate,
    normalized_source_category: storedCategory(candidate) ?? classified[index]?.normalized_source_category ?? 'Unknown',
    source_board: candidate.source_board === 'linkedin' || candidate.source_board === 'indeed' ? candidate.source_board : sourceBoardOf(candidate),
  }));
  // Which applications were loaded at all, as opposed to which survived the
  // channel filter. An application that was never loaded carries no channel,
  // so a source filter has no evidence on which to drop its events. Those
  // rows are Greenhouse stage history: they train the operational stage
  // baselines this page prints, and losing them moves the median wait per
  // stage and the stale counts. Only an application that WAS loaded and did
  // not match the filter takes its events with it.
  const loadedKeys = new Set(scoped.map(candidate => String(candidate.candidate_id)));
  const candidates = scoped.filter(candidate => !sources.length || sources.includes(candidate.normalized_source_category));
  const applicationKeys = new Map(candidates.map((candidate, index) => [String(candidate.candidate_id), `${String(candidate.candidate_id).startsWith('gh-app-') ? 'gh-app-' : ''}shared-${index + 1}`]));
  const name = nameMasker(masked);
  const nodeKeys = new Map(nodes.map((node, index) => [String(node.id), publicIdentifiers ? `node-${index + 1}` : String(node.id)]));
  const publicStructure = scope.rootId ? {
    schemaVersion: 2, asOf: textOf(structure.asOf), sourceName: 'Shared reporting structure',
    nodes: nodes.map(node => ({
      id: nodeKeys.get(String(node.id)), parentId: nodeKeys.get(String(node.parentId)) ?? null,
      name: name(node.name), title: textOf(node.title), kind: ['person', 'vacancy', 'unknown'].includes(String(node.kind)) ? node.kind : 'unknown',
    })),
    matches: Object.fromEntries(nodes.map(node => [nodeKeys.get(String(node.id))!, managerIds(matches[String(node.id)])])),
  } : null;
  const people = new Set<string>();
  for (const req of requisitions) {
    for (const person of [req.recruiter_id, req.hiring_manager_id, ...managerIds(rowOf(req.raw_data).hiring_manager_ids)]) if (typeof person === 'string') people.add(person);
  }
  for (const candidate of candidates) if (typeof candidate.credited_to_id === 'string') people.add(candidate.credited_to_id);
  const users = rowsOf(input.users).filter(user => people.has(String(user.user_id))).map(user => ({
    ...scalarFields(user, 'user_id role recruiter_status'), name: name(user.name),
  }));
  const events = rowsOf(input.events).filter(event => reqIds.has(String(event.req_id))
    && (!sources.length || !event.candidate_id || applicationKeys.has(String(event.candidate_id)) || !loadedKeys.has(String(event.candidate_id))))
    .map((event, index) => {
      const history = String(event.event_id).startsWith('gh-history-');
      const metadata = rowOf(event.metadata);
      return {
        ...scalarFields(event, 'req_id event_type from_stage to_stage event_at'),
        event_id: history ? `gh-history-${index + 1}` : `shared-event-${index + 1}`,
        candidate_id: applicationKeys.get(String(event.candidate_id)) ?? 'gh-app-outside',
        metadata: history ? scalarFields(metadata, 'source current entered_at exited_at')
          : event.event_type === 'FEEDBACK_SUBMITTED' ? scalarFields(metadata, 'overall_recommendation interviewer_id gh_interview_id interview_name interviewed_at')
          : event.event_type === 'OFFER_ACCEPTED' ? scalarFields(metadata, 'planned_start_at') : null,
      };
    });
  return {
    ...scalarFields(input, 'asOf windowMonths'),
    requisitions: requisitions.map(req => {
      const raw = rowOf(req.raw_data);
      return {
        ...scalarFields(req, reqFields),
        raw_data: {
          openings_observed: typeof raw.openings_observed === 'boolean' ? raw.openings_observed : null,
          hiring_manager_ids: Array.isArray(raw.hiring_manager_ids) ? stringsOf(raw.hiring_manager_ids) : null,
          // The one custom field the page reads: new position, backfill or
          // unbudgeted. The rest (cost centre, level, pay) stay behind.
          custom_fields: { additional_headcount_or_replacement: textOf(rowOf(raw.custom_fields).additional_headcount_or_replacement) },
          openings: Array.isArray(raw.openings) ? rowsOf(raw.openings).map((opening, index) => {
            const key = applicationKeys.get(`gh-app-${opening.application_id}`);
            return {
              ...scalarFields(opening, 'status opened_at close_reason'),
              id: opening.id == null ? null : `opening-${index + 1}`,
              application_id: opening.application_id == null ? null : key ? key.replace(/^gh-app-/, '') : 'outside-window',
            };
          }) : null,
        },
      };
    }),
    candidates: candidates.map(candidate => ({
      ...scalarFields(candidate, candidateFields), candidate_id: applicationKeys.get(String(candidate.candidate_id)),
      sourced_by_id: candidate.sourced_by_id ? 'recorded' : null,
      normalized_source_category: candidate.normalized_source_category, source_board: candidate.source_board,
    })),
    // No mapping echo: the workspace's raw-source table is tenant text, and
    // the channels are already on the rows.
    events, users, structure: publicStructure, config: publicShareConfig(input.config, reqIds),
    scope: { ...scope, rootId: scope.rootId ? nodeKeys.get(scope.rootId) : null },
  };
}

function publicOpenReqRows(value: unknown): Row[] {
  return rowsOf(value).map(row => ({
    ...scalarFields(row, 'remaining capacityKnown lastMovement movementBusinessDays condition ownershipVerified'),
    req: { ...scalarFields(row.req, reqFields), raw_data: { hiring_manager_ids: stringsOf(rowOf(rowOf(row.req).raw_data).hiring_manager_ids) } },
    managerIds: stringsOf(row.managerIds), lastActivity: activityOf(row.lastActivity),
    applications: rowsOf(row.applications).map(application => scalarFields(application, 'current_stage applied_at')),
    openings: rowsOf(row.openings).map((opening, index) => ({ ...scalarFields(opening, 'state openedAt reason'), id: `opening-${index + 1}`, applicationId: null })),
    stages: rowsOf(row.stages).map(stage => scalarFields(stage, 'name canonical count knownAgeCount medianAge oldestAge')),
    signals: rowsOf(row.signals).map(signal => scalarFields(signal, 'id title detail count action excessDays')),
  }));
}

export function referencedSharePeople(openReqs: unknown, value: unknown): Record<string, string> {
  const people = rowOf(value);
  const ids = new Set<string>();
  for (const row of rowsOf(openReqs)) {
    const req = rowOf(row.req);
    for (const person of [req.recruiter_id, req.hiring_manager_id, ...stringsOf(row.managerIds), ...stringsOf(rowOf(req.raw_data).hiring_manager_ids)]) if (typeof person === 'string') ids.add(person);
  }
  return Object.fromEntries([...ids].filter(id => typeof people[id] === 'string').map(id => [id, people[id] as string]));
}

export function sanitizeLeaderSharePayload(value: unknown): Row {
  const input = rowOf(value);
  if (input.kind !== 'leader-view' || input.version !== 1 || !input.pack || typeof input.pack !== 'object') throw new Error('Unsupported leader share');
  const pack = rowOf(input.pack);
  const masked = input.namesMasked === true;
  const name = nameMasker(masked);
  const scope = rowOf(pack.scope);
  const leaderName = name(scope.leaderName);
  const label = leaderName ? `${leaderName} · ${scope.depth === 'all' ? 'full reporting chain' : scope.depth === 'direct' ? 'own + direct reports' : 'own roles'}` : textOf(scope.label);
  const roleBase = (value: unknown) => {
    const role = rowOf(value);
    return { ...scalarFields(role, 'reqId reqNumber title team'), hiringManagerName: name(role.hiringManagerName), recruiterName: name(role.recruiterName) };
  };
  const roles = rowsOf(pack.roles).map(role => ({
    ...roleBase(role), ...scalarFields(role, 'hiringManagerId recruiterId status headcount headcountRecorded statusDetail furthest recentHires lastHiredAt acceptedAwaitingStart daysOpen remaining active nextAction'),
    posted: scalarFields(role.posted, 'careers careersSince linkedin indeed'),
    feederOf: role.feederOf == null ? null : scalarFields(role.feederOf, 'reqId reqNumber'),
    feederReqIds: stringsOf(role.feederReqIds), pipeline: numberList(role.pipeline),
    ...(Array.isArray(role.pipelineWait) ? { pipelineWait: role.pipelineWait.map(numberList) } : {}),
    lastActivity: activityOf(role.lastActivity), candidateIds: [],
  }));
  const roleIds = new Set(roles.map(role => String((role as Row).reqId)));
  const orgTree = rowOf(pack.orgTree);
  const nodes = rowsOf(orgTree.nodes);
  const nodeKeys = new Map(nodes.map((node, index) => [String(node.id), `node-${index + 1}`]));
  const openReqs = publicOpenReqRows(input.openReqs).filter(row => roleIds.has(String(rowOf(row.req).req_id)));
  const sanitizedPack = {
    ...scalarFields(pack, 'generatedAt asOf unverifiedRoles'),
    scope: { ...scalarFields(scope, 'leaderTitle depth people matchedManagers structureAsOf'), leaderName, label },
    summary: scalarFields(pack.summary, 'openRoles remaining remainingKnown needsAttention paused feeders feederParents postedCareers active hires offersPending pendingStarts timeToFillMedian timeToFillSample daysOpenMedian daysOpenMeasured'),
    windows: scalarFields(pack.windows, 'hiresDays ttfDays hiresStart ttfStart'), roles,
    teams: rowsOf(pack.teams).map(team => ({
      ...scalarFields(team, 'team openRoles remaining needsAttention active late hires feeders hiringManagers'), pipeline: numberList(team.pipeline),
      recruiters: rowsOf(team.recruiters).map(person => ({ ...scalarFields(person, 'id openRoles'), name: name(person.name) })),
      reqIds: stringsOf(team.reqIds), candidateIds: [], hireIds: [],
    })),
    recruiters: rowsOf(pack.recruiters).map(person => ({ ...scalarFields(person, 'id openRoles'), name: name(person.name), teams: stringsOf(person.teams), reqIds: stringsOf(person.reqIds) })),
    // Time in stage travels as counts only; the applications behind them never do.
    pipeline: rowsOf(pack.pipeline).map(stage => ({ ...scalarFields(stage, 'label count'), candidateIds: [], ...(Array.isArray(stage.wait) ? { wait: numberList(stage.wait), waitIds: [] } : {}) })),
    orgTree: {
      rootId: nodeKeys.get(String(orgTree.rootId)) ?? null,
      nodes: nodes.map(node => ({
        ...scalarFields(node, 'title children openRoles feeders needsAttention remaining active hires'),
        id: nodeKeys.get(String(node.id)), parentId: nodeKeys.get(String(node.parentId)) ?? null,
        name: name(node.name), reqIds: stringsOf(node.reqIds), hireIds: [],
      })),
    },
    momentum: rowsOf(pack.momentum).map(week => ({ ...scalarFields(week, 'weekStart hires offersOut'), hireIds: [], offerIds: [] })),
    fills: rowsOf(pack.fills).map(fill => ({ ...roleBase(fill), ...scalarFields(fill, 'hiredAt timeToFillDays') })),
    offersOut: rowsOf(pack.offersOut).map(offer => ({ ...roleBase(offer), ...scalarFields(offer, 'extendedAt daysWaiting') })),
    // Role-level only: the role and its start date, never the person starting. Absent on a pack made before it existed.
    ...(Array.isArray(pack.pendingStarts) ? { pendingStarts: rowsOf(pack.pendingStarts).map(start => ({ ...roleBase(start), ...scalarFields(start, 'startsOn') })) } : {}),
    openReqRows: [],
    pipelineView: Object.fromEntries(safeEntries(pack.pipelineView).filter(([key]) => roleIds.has(key)).map(([key, value]) => {
      const view = rowOf(value);
      return [key, {
        ...scalarFields(view, 'unmapped'), health: scalarFields(view.health, 'tone label detail'),
        stages: rowsOf(view.stages).map(stage => ({
          ...scalarFields(stage, 'key label current everLabel stale scheduled tone yieldLabel'),
          ptr: stage.ptr == null ? null : scalarFields(stage.ptr, 'label expected tone comparison destination'),
        })),
      }];
    })),
    pipelineStages: rowsOf(pack.pipelineStages).map(stage => scalarFields(stage, 'key label')),
    ids: {
      openReqIds: stringsOf(rowOf(pack.ids).openReqIds), attentionReqIds: stringsOf(rowOf(pack.ids).attentionReqIds), pausedReqIds: stringsOf(rowOf(pack.ids).pausedReqIds),
      activeCandidateIds: [], hireIds: [], offerPendingIds: [], ttfHireIds: [], pendingStartIds: [],
    },
  };
  return {
    version: 1, kind: 'leader-view', orgName: textOf(input.orgName), scopeLabel: label, namesMasked: masked,
    mode: input.mode === 'live' ? 'live' : 'snapshot',
    scope: input.mode === 'live' ? publicShareScope(input.scope) : null,
    pack: sanitizedPack, openReqs,
    people: Object.fromEntries(Object.entries(referencedSharePeople(openReqs, input.people)).map(([key, value]) => [key, name(value)])),
  };
}

/**
 * The weekly hiring update as the login-free page renders it: the report's
 * numbers, its week labels and the app's own narrative sentences; role
 * titles and req numbers; hiring manager and recruiter names, pseudonymised
 * when the sender had privacy mode on. Hires get positional keys (the same
 * hire keeps one key in the flat list and inside its group) and a null ATS
 * id; no name of the hire and nothing else on a stored row passes.
 *
 * Juicebox outreach passes only as the report showed it, a line of team
 * totals for last week (state 'ok', and recruiterScoped false: under a
 * Recruiters filter the line is that person's own count, which the app
 * shows and a link never carries), with the line itself. No person, no
 * email and no note on why a line is missing ever passes; a link made
 * before outreach existed is served exactly as before.
 */
const HIRING_UPDATE_OUTREACH_FIELDS = 'state weekOf contacted priorWeeksCompared priorAvgContacted changePct repliedSoFar positiveSoFar stillInSequences agentAuto agentAutoPct firstWeekSynced mayBeIncomplete recruiterScoped';

export function sanitizeHiringUpdateSharePayload(value: unknown): Row {
  const input = rowOf(value);
  if (input.kind !== 'hiring-update' || input.version !== 1 || !input.pack || typeof input.pack !== 'object') throw new Error('Unsupported hiring update share');
  const pack = rowOf(input.pack);
  const outreach = rowOf(pack.outreach);
  const outreachShown = outreach.state === 'ok' && outreach.recruiterScoped === false;
  const masked = input.namesMasked === true;
  const name = nameMasker(masked);
  const keys = new Map<string, string>();
  const hire = (value: unknown): Row => {
    const row = rowOf(value);
    const stored = String(row.candidateId);
    if (!keys.has(stored)) keys.set(stored, `row-${keys.size + 1}`);
    return {
      ...scalarFields(row, 'reqId reqNumber reqTitle kind hiredAt'),
      candidateId: keys.get(stored), atsCandidateId: null, hiringManagerName: name(row.hiringManagerName), recruiterName: name(row.recruiterName),
    };
  };
  const hires = rowOf(pack.hires);
  const rolesFilled = rowOf(pack.rolesFilled);
  return {
    version: 1, kind: 'hiring-update', orgName: textOf(input.orgName), scopeLabel: textOf(input.scopeLabel), namesMasked: masked,
    pack: {
      ...scalarFields(pack, 'generatedAt'),
      window: scalarFields(pack.window, 'asOf lastWeekStart lastWeekEnd thisWeekStart lastWeekLabel'),
      hires: {
        ...scalarFields(hires, 'lastWeek thisWeekToDate historyNote'),
        monthly: rowsOf(hires.monthly).map(point => scalarFields(point, 'month label hires')),
        weekly: rowsOf(hires.weekly).map(point => scalarFields(point, 'weekStart label hires isRecord')),
        lastClosedMonth: optionalFields(hires.lastClosedMonth, 'month label name hires priorMonth priorMonthName priorMonthHires priorMonthsCompared isTwelveMonthHigh consecutiveRecordMonths'),
        sinceAnchor: optionalFields(hires.sinceAnchor, 'anchorMonth anchorName throughMonth throughName months hires'),
        recordWeek: optionalFields(hires.recordWeek, 'weekStart label hires weeksCompared'),
      },
      activity: scalarFields(pack.activity, 'recruiterScreens teamScreens interviews recruiterScreensEntered teamScreensEntered interviewsEntered applicationsReceived'),
      rolesFilled: {
        ...scalarFields(rolesFilled, 'total'),
        rows: rowsOf(rolesFilled.rows).map(hire),
        groups: rowsOf(rolesFilled.groups).map(group => ({ ...scalarFields(group, 'kind label count'), rows: rowsOf(group.rows).map(hire) })),
      },
      offers: scalarFields(pack.offers, 'liveNow weeksCompared maxPriorWeeks maxPriorWeekStart isHighestInWindow unplaceableOffers'),
      pipelinePushes: rowsOf(pack.pipelinePushes).map(push => scalarFields(push, 'title activeCandidates recruiterScreens teamScreens offersExtended')),
      narrative: scalarFields(pack.narrative, `month sinceAnchor recordWeek week activity offers${outreachShown ? ' outreach' : ''}`),
      ...(outreachShown ? { outreach: { ...scalarFields(pack.outreach, HIRING_UPDATE_OUTREACH_FIELDS), note: null } } : {}),
    },
  };
}

/**
 * What a login-free reader gets for a stored share of any kind: the payload
 * reduced to what that kind's public page renders, and a title derived from
 * it rather than the stored one. The insert policy accepts any JSON from any
 * member, so the row is untrusted whatever the client wrote. A kind with no
 * public page throws, and the share function answers 404 as for a bad token.
 */
/** The weekly counts a pipeline review may carry (pipelineReviewService's columns). */
const PIPELINE_REVIEW_METRICS = ['applicants', 'screensEntered', 'screens', 'hmScreensEntered', 'hmScreens', 'panelsEntered', 'panels', 'offers', 'hires', 'offerDeclines', 'withdrawals'];

/**
 * The pipeline review: one Leader-view payload per group (sanitized exactly
 * as a Leader link is) plus that group's weekly funnel counts. Numbers,
 * week dates, role titles and the leaders' names; never a candidate.
 *
 * Version 1 counted stage entries in the screen, HM screen and onsite
 * columns; version 2 counts interviews held (null in a column whose stage
 * the data records no interview at). The version passes through so each link
 * keeps its meaning.
 */
export function sanitizePipelineReviewSharePayload(value: unknown): Row {
  const input = rowOf(value);
  if (input.kind !== 'pipeline-review' || (input.version !== 1 && input.version !== 2)) throw new Error('Unsupported pipeline review share');
  const masked = input.namesMasked === true;
  const name = nameMasker(masked);
  const orgName = textOf(input.orgName);
  const groups = rowsOf(input.groups).slice(0, 12).map(group => {
    const leader = sanitizeLeaderSharePayload({ version: 1, kind: 'leader-view', orgName, namesMasked: masked, mode: 'snapshot', pack: group.pack, openReqs: group.openReqs, people: group.people });
    return {
      label: textOf(group.label) ?? 'Group',
      leaders: rowsOf(group.leaders).map(person => ({ name: name(person.name), title: textOf(person.title) })),
      missingLeaders: typeof group.missingLeaders === 'number' ? group.missingLeaders : 0,
      titleTerms: stringsOf(group.titleTerms).slice(0, 20),
      pack: leader.pack, openReqs: leader.openReqs, people: leader.people,
      weeks: rowsOf(group.weeks).map(week => scalarFields(week, `weekStart partial ${PIPELINE_REVIEW_METRICS.join(' ')}`)),
      // Role titles the numbers cover, with their hiring manager (the pack
      // already carries both role by role; masked like every other name).
      roles: rowsOf(group.roles).slice(0, 500).map(role => ({
        title: textOf(role.title) ?? '',
        count: typeof role.count === 'number' ? role.count : 0,
        hiringManager: textOf(role.hiringManager) ? name(role.hiringManager) : null,
      })),
    };
  });
  return {
    version: input.version, kind: 'pipeline-review', orgName, namesMasked: masked, asOf: textOf(input.asOf),
    columns: stringsOf(input.columns).filter(key => PIPELINE_REVIEW_METRICS.includes(key)),
    detail: input.detail !== false,
    // Where the org's Greenhouse lives (app2.greenhouse.io), so a role's link opens the right tenant.
    greenhouseHost: /^app\d*\.greenhouse\.io$/.test(String(input.greenhouseHost ?? '')) ? input.greenhouseHost : null,
    scopeLabel: groups.map(group => group.label).join(' · '), groups,
  };
}

// ── Hiring Blueprint (kind 'blueprint'): aggregates only, field by field.
/** The only channel names a blueprint carries: the fixed categories, never the ATS's own source text (which can hold a person's name or email). */
export const BLUEPRINT_SOURCE_CATEGORIES = ['Sourced', 'Applied (Job Board)', 'Applied (Career Site)', 'Referral', 'Internal', 'Agency', 'University', 'Unknown'] as const;
export const blueprintSourceLabel = (value: unknown): string => (BLUEPRINT_SOURCE_CATEGORIES as readonly unknown[]).includes(value) ? value as string : 'Unknown';
const bpRows = (value: unknown, max: number): Row[] => Array.isArray(value) ? value.slice(0, max).map(rowOf) : [];
const bpText = (value: unknown, max = 200): string | null => typeof value === 'string' ? value.slice(0, max) : null;
const bpNum = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const bpCount = (value: unknown): number => { const n = bpNum(value); return n === null ? 0 : Math.max(0, Math.round(n)); };
const bpDay = (value: unknown): string | null => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
const bpShare = (value: unknown): number | null => { const n = bpNum(value); return n === null || n < 0 || n > 1 ? null : n; };

/** Rebuild a summary from untrusted JSON, field by field. Throws on anything that is not a blueprint. */
export function sanitizeBlueprintSummary(value: unknown): BlueprintSummary {
  const input = rowOf(value);
  if (input.kind !== 'blueprint' || input.version !== 1) throw new Error('Unsupported blueprint share');
  const role = rowOf(input.role);
  const fn = bpText(role.function, 120);
  const asOf = bpDay(input.asOf);
  const timing = rowOf(input.timing);
  const timingDate = bpDay(timing.date);
  if (!fn || !asOf || !timingDate) throw new Error('Unsupported blueprint share');
  const confidence = input.confidence === 50 || input.confidence === 90 ? input.confidence : 75;
  const status: BlueprintSummaryStatus = input.status === 'on-track' || input.status === 'at-risk' ? input.status : 'unknown';
  const cohort = rowOf(input.cohort);
  const outreach = input.outreach ? rowOf(input.outreach) : null;
  const manager = input.manager ? rowOf(input.manager) : null;
  const accuracy = input.accuracy ? rowOf(input.accuracy) : null;
  const who = (value: unknown): 'recruiter' | 'interviewers' => value === 'recruiter' ? 'recruiter' : 'interviewers';
  return {
    kind: 'blueprint',
    version: 1,
    asOf,
    role: { function: fn, level: bpText(role.level, 120), jobFamily: bpText(role.jobFamily, 120), locationType: bpText(role.locationType, 120), office: bpText(role.office, 120), title: bpText(role.title, 120) },
    hires: Math.max(1, bpCount(input.hires)),
    confidence,
    target: bpDay(input.target),
    status,
    headline: bpText(input.headline, 400) ?? '',
    cohort: { tier: bpText(cohort.tier, 40) ?? 'global', description: bpText(cohort.description) ?? '', hires: bpCount(cohort.hires) },
    timing: {
      p25: bpCount(timing.p25), p50: bpCount(timing.p50), p75: bpCount(timing.p75),
      p90: bpNum(timing.p90) === null ? null : bpCount(timing.p90),
      days: bpCount(timing.days), date: timingDate,
    },
    likelihood: bpShare(input.likelihood),
    latestKickoff: bpDay(input.latestKickoff),
    daysLate: bpNum(input.daysLate) === null ? null : bpCount(input.daysLate),
    milestones: bpRows(input.milestones, 8).map(m => ({
      step: bpText(m.step, 20) ?? '', label: bpText(m.label, 60) ?? '', date: bpDay(m.date),
      gapDays: bpNum(m.gapDays) === null ? null : bpCount(m.gapDays), gapN: bpCount(m.gapN), gapFrom: bpText(m.gapFrom), edited: m.edited === true,
    })),
    funnel: bpRows(input.funnel, 8).map(f => ({
      key: bpText(f.key, 20) ?? '', label: bpText(f.label, 60) ?? '',
      mustEnter: bpNum(f.mustEnter) === null ? null : bpCount(f.mustEnter),
      perWeek: bpNum(f.perWeek) === null ? null : bpCount(f.perWeek),
      completeBy: bpDay(f.completeBy), rate: bpShare(f.rate), rateN: bpCount(f.rateN), rateFrom: bpText(f.rateFrom), edited: f.edited === true,
    })),
    sources: bpRows(input.sources, 12).map(s => ({
      source: blueprintSourceLabel(s.source), share: bpShare(s.share) ?? 0, pastHires: bpCount(s.pastHires),
      hireRate: bpShare(s.hireRate), candidatesNeeded: bpNum(s.candidatesNeeded) === null ? null : bpCount(s.candidatesNeeded),
    })),
    outreach: outreach && bpNum(outreach.contactsNeeded) !== null ? {
      contactsNeeded: bpCount(outreach.contactsNeeded), perWeek: bpNum(outreach.perWeek) === null ? null : bpCount(outreach.perWeek),
      addsPerContact: bpNum(outreach.addsPerContact) ?? 0, weeks: bpCount(outreach.weeks),
    } : null,
    load: bpRows(input.load, 6).map(l => ({
      step: bpText(l.step, 20) ?? '', label: bpText(l.label, 60) ?? '',
      hoursPerCandidate: bpNum(l.hoursPerCandidate), totalHours: bpNum(l.totalHours), hoursPerWeek: bpNum(l.hoursPerWeek), who: who(l.who),
    })),
    manager: manager ? {
      hires: bpCount(manager.hires), medianFillDays: bpNum(manager.medianFillDays) === null ? null : bpCount(manager.medianFillDays),
      feedbackHours: bpNum(manager.feedbackHours), decisionHours: bpNum(manager.decisionHours),
    } : null,
    accuracy: accuracy && bpCount(accuracy.n) > 0 ? { held: bpCount(accuracy.held), n: bpCount(accuracy.n), rangeHeld: bpCount(accuracy.rangeHeld) } : null,
    edited: input.edited === true,
  };
}

export function sanitizeSharePayload(kind: unknown, value: unknown): { title: string; payload: Row } {
  if (kind === 'pipeline-review') {
    const payload = sanitizePipelineReviewSharePayload(value);
    return { title: `Funnel report — ${payload.scopeLabel}`, payload };
  }
  if (kind === 'leader-view') {
    const payload = sanitizeLeaderSharePayload(value);
    const leaderName = textOf(rowOf(rowOf(payload.pack).scope).leaderName);
    // The live scope drives the function's own reads and never leaves it.
    return { title: leaderName ? `Leader view — ${leaderName}` : 'Leader view', payload: { ...payload, scope: null } };
  }
  if (kind === 'hiring-update') {
    const payload = sanitizeHiringUpdateSharePayload(value);
    const week = textOf(rowOf(rowOf(payload.pack).window).lastWeekLabel);
    return { title: week ? `Weekly hiring update — week of ${week}` : 'Weekly hiring update', payload };
  }
  if (kind === 'blueprint') {
    const payload = sanitizeBlueprintSummary(value);
    const role = [payload.hires > 1 ? `${payload.hires} ×` : null, payload.role.function, payload.role.level].filter(Boolean).join(' ');
    return { title: `Hiring blueprint — ${role}`, payload: payload as unknown as Row };
  }
  throw new Error('Unsupported share kind');
}
