/**
 * @jest-environment <rootDir>/src/testing/utcJsdomEnvironment.js
 *
 * The example data gives a first visit something to act on: run through the
 * chain the app runs, at least one open role needs attention by the Open
 * Req rules, and each of the first three the phone's Today lists ("Roles
 * needing attention") says why.
 *
 * One company, Tallowbrook (buildDemoRows with DEMO_SEED, the clock fixed),
 * loaded both ways the app loads it:
 * - The first-run button's way: buildExampleDataCsv, the files the button
 *   hands the import, then the CSV parser, the stage and status mappings
 *   the import suggests, the enrichment pipeline.
 * - The landing's way: its rows loaded as the app loads stored rows
 *   (transformRawData), then the same enrichment. The Ask eval reads these.
 *
 * Then, as the app does: the data capabilities, the Open Req build (the
 * build the worker runs) and buildPhoneBrief over the whole workspace.
 * The file runs in UTC (the environment above sets the process timezone;
 * withTimezone cannot inside Jest), so the day and weekday counts, and the
 * snapshot, are the same on every machine.
 *
 * The snapshot holds each run's first three role ids and their signal ids,
 * so a change to the rules or to the example data shows up in review. If
 * the example data stops showing a role that needs attention, fix the data,
 * never the rule.
 */
import { buildExampleDataCsv } from '../exampleData';
import { importCsvData } from '../../services/csvParser';
import { autoSuggestMappings, createStageMappingConfig, extractAllStages } from '../../services/stageNormalization';
import { autoSuggestStatusMappings, createStatusMappingConfig, extractAllStatusValues } from '../../services/statusNormalization';
import { buildImportedConfig } from '../../services/importConfig';
import { runEnrichmentPipeline } from '../../services/enrichment';
import { measureDataCapabilities, type DataCapabilities } from '../../services/dataCapabilities';
import { buildOpenReqStatus } from '../../services/openReqBuild';
import { buildPhoneBrief, type PhoneRole } from '../../services/phoneBriefService';
import { transformRawData } from '../../services/rowTransform';
import { isEventGenerationNeeded } from '../../services/eventGeneration';
import { attentionRoles } from '../../components/v2/phone/PhoneScreens';
import { DEFAULT_CONFIG, type DashboardConfig } from '../../types/config';
import type { Candidate, Event, Requisition, User } from '../../types/entities';
import { buildDemoRows, DEMO_SEED } from '../../../components/landing/demo/demoDataset';
import { demoConfig } from '../../../components/landing/demo/demoModel';

/** The phone's Today shows this many roles needing attention. */
const TOP = 3;
/** A Wednesday afternoon, on the half hour (the landing's clock rounds to it). */
const AS_OF = '2026-12-16T15:30:00Z';

interface Store {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
}

interface FirstVisit {
  /** Whether the app would add synthesized events to these rows (it does when there are fewer events than applications). */
  synthesizes: boolean;
  capabilities: DataCapabilities;
  flagged: number;
  top: PhoneRole[];
}

/** From loaded rows to the phone's first screen, as the app gets there. */
function firstVisit(store: Store, config: DashboardConfig, cutoff: Date): FirstVisit {
  const enriched = runEnrichmentPipeline({ requisitions: store.requisitions, candidates: store.candidates, events: store.events, users: store.users });
  const capabilities = measureDataCapabilities(store.events, config.stageMapping);
  const build = buildOpenReqStatus({ requisitions: enriched.requisitions, candidates: enriched.candidates, events: store.events }, config, cutoff);
  // The whole workspace with no master filter set: useEntityBrief's 'all' scope keeps every row.
  const brief = buildPhoneBrief({ rows: build.inventory, evidenceFor: build.pipelineEvidence, config, requisitions: enriched.requisitions, users: enriched.users, owedScorecards: null });
  const attention = attentionRoles(brief.roles);
  return { synthesizes: isEventGenerationNeeded(store.candidates.length, store.events.length), capabilities, flagged: attention.length, top: attention.slice(0, TOP) };
}

/** Runs `fn` with the clock at AS_OF. */
function pinned<T>(fn: () => T): T {
  jest.useFakeTimers('modern');
  jest.setSystemTime(new Date(AS_OF));
  try {
    return fn();
  } finally {
    jest.useRealTimers();
  }
}

/**
 * The first-run button's data, imported as the button imports it. With
 * `reload`, the next visit: the same rows read back under the default
 * config, since the import's suggested mappings are not saved with the
 * organization (useDataLifecycle dispatches them and nothing more).
 */
function buttonFirstVisit({ reload = false }: { reload?: boolean } = {}): FirstVisit {
  return pinned(() => {
    // What CSVUpload's "See it with example data" builds on the visitor's clock, with a fixed session.
    const sample = buildExampleDataCsv(new Date(), 'proof1');
    const result = importCsvData(sample.requisitions, sample.candidates, sample.events, sample.users, DEFAULT_CONFIG.columnMapping);
    const stages = extractAllStages(result.candidates.data, result.events.data);
    const statuses = extractAllStatusValues(result.requisitions.data);
    const config = buildImportedConfig(
      DEFAULT_CONFIG,
      createStageMappingConfig(autoSuggestMappings(stages), stages),
      createStatusMappingConfig(autoSuggestStatusMappings(statuses), statuses),
      [],
    );
    const store = { requisitions: result.requisitions.data, candidates: result.candidates.data, events: result.events.data, users: result.users.data };
    return firstVisit(store, reload ? DEFAULT_CONFIG : config, new Date());
  });
}

/** The landing's Tallowbrook rows, loaded as the app loads stored rows. */
function tallowbrookFirstVisit(): FirstVisit {
  return pinned(() => {
    const rows = buildDemoRows(new Date(AS_OF), DEMO_SEED);
    return firstVisit(transformRawData(rows.requisitions, rows.candidates, rows.events, rows.users), demoConfig(rows), rows.now);
  });
}

const summary = (visit: FirstVisit) => ({
  flagged: visit.flagged,
  top: visit.top.map(role => ({ reqId: role.row.req.req_id, signals: role.row.signals.map(signal => signal.id) })),
});

/** The signals that make a role 'Needs attention' (openReqStatusService, openReqDiagnostics). */
const isAttentionSignal = (id: string) => id === 'no-movement' || id.startsWith('stage-aging:');

function expectAnswer(visit: FirstVisit) {
  // The rows as loaded are the rows the pages read: no events are added after the load.
  expect(visit.synthesizes).toBe(false);
  expect(visit.capabilities).toEqual({ interviews: true, stageHistory: true });
  expect(visit.flagged).toBeGreaterThanOrEqual(1);
  expect(visit.top.length).toBe(Math.min(TOP, visit.flagged));
  for (const role of visit.top) {
    // The why is a signal that put the role on the list, not a data gap
    // every imported role carries ("Openings still open are not recorded").
    const why = role.row.signals.filter(signal => isAttentionSignal(signal.id) && signal.title.trim().length > 0);
    expect([role.row.req.req_id, why.length > 0]).toEqual([role.row.req.req_id, true]);
  }
}

it('runs in UTC whatever the machine\'s timezone', () => {
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('UTC');
});

describe('the first-run button\'s example data gives a first visit an answer', () => {
  it(`at ${AS_OF}`, () => {
    const visit = buttonFirstVisit();
    expectAnswer(visit);
    expect(summary(visit)).toMatchSnapshot();
  });

  it('still has an answer on the next visit, when the stages are read with no saved mapping', () => {
    const reload = buttonFirstVisit({ reload: true });
    expectAnswer(reload);
    expect(summary(reload)).toEqual(summary(buttonFirstVisit()));
  });

  it('is the same company every load at the same clock', () => {
    expect(summary(buttonFirstVisit())).toEqual(summary(buttonFirstVisit()));
  });
});

describe('the landing\'s Tallowbrook data gives a first visit an answer', () => {
  it(`at ${AS_OF} with DEMO_SEED`, () => {
    const visit = tallowbrookFirstVisit();
    expectAnswer(visit);
    expect(summary(visit)).toMatchSnapshot();
  });
});

it('flags the landing\'s roles on the button\'s load of the same company too', () => {
  // Each load has ids of its own, so roles are compared by their req number.
  // The button's load can flag more: its hires are imported applications,
  // whose stage moves count toward the stage norms, where the landing's
  // Greenhouse-shaped hires (gh-app-) are left to the sync.
  const numbers = (visit: FirstVisit) => visit.top.map(role => role.row.req.req_number);
  const button = numbers(buttonFirstVisit());
  const landing = numbers(tallowbrookFirstVisit());
  expect(landing.length).toBeGreaterThan(0);
  expect(landing.filter(number => !button.includes(number))).toEqual([]);
});
