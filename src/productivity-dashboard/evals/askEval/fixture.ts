/**
 * The Ask eval's frozen fixture: the landing's fictional example company
 * (Tallowbrook) built from its seed at one fixed moment, then turned into an
 * Ask fact pack by buildAssistantPack, the same path the MCP `ask` tool runs.
 *
 * The first-run "See it with example data" button loads this same company
 * (utils/exampleData), through the CSV import: its ids carry a session of
 * their own, a few fields the import does not keep are left out, and its
 * hires read as imported applications rather than Greenhouse ones. So a new
 * account sees the same company, but not every number here to the digit.
 * This is what Ask answers on that one fictional company, the same way
 * every time.
 *
 * Repeatable only with the clock and the timezone pinned: buildDemoRows and
 * the pack read local time. The eval's tests run in utcEnvironment.js and
 * fake the system time to EVAL_AS_OF before calling buildEvalFixture().
 */
import { buildDemoRows, DEMO_SEED, type DemoRows } from '../../../components/landing/demo/demoDataset';
import { buildAssistantPack, scopeDateRange } from '../../../shared/assistantPackJob';
import type { AskFactPack } from '../../types/askTypes';
import type { DashboardConfig, StageMapping } from '../../types/config';

/** The moment the example data and the pack are built at. */
export const EVAL_AS_OF = new Date('2026-12-16T17:00:00.000Z');
export const EVAL_ORG_ID = 'eval';
export const EVAL_ORG_NAME = 'Tallowbrook';
/** The app's default window, as the MCP builder stores it. */
export const EVAL_SCOPE = 'last_90d' as const;

export interface EvalFixture {
  rows: DemoRows;
  pack: AskFactPack;
  /** The pack's PII gate result; the builder refuses to store a pack with any. */
  violations: string[];
  /** The window the pack counts in (scopeDateRange of the scope and clock). */
  window: { start: Date; end: Date };
  /** Full candidate names in the example data, for the answer name check. */
  candidateNames: string[];
}

/** The organization's stored config for the example rows: their stage mapping, nothing else. */
export function evalStoredConfig(rows: DemoRows): Partial<DashboardConfig> {
  return { stageMapping: { mappings: rows.stageMappings as StageMapping[], unmappedStages: [], isComplete: true } };
}

/** The example rows as the server loads them (RawOrgRows). */
export function evalRawRows(rows: DemoRows) {
  return { requisitions: rows.requisitions, candidates: rows.candidates, events: rows.events, users: rows.users };
}

export function buildEvalFixture(now: Date = EVAL_AS_OF): EvalFixture {
  const rows = buildDemoRows(now, DEMO_SEED);
  const { pack, violations } = buildAssistantPack({
    raw: evalRawRows(rows),
    storedConfig: evalStoredConfig(rows),
    orgId: EVAL_ORG_ID,
    orgName: EVAL_ORG_NAME,
    scope: EVAL_SCOPE,
    now,
  });
  const range = scopeDateRange(EVAL_SCOPE, now);
  return {
    rows,
    pack,
    violations,
    window: { start: range.startDate, end: range.endDate },
    candidateNames: Array.from(new Set(rows.names.values())),
  };
}
