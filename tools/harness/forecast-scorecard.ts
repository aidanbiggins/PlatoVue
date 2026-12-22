// Bundled by scripts/forecast-scorecard.mjs (lib.mjs#importTs). The Open Req
// odds scorecard: replay past days, score them, fit the correction, and print
// aggregates only (buildOddsScorecard returns no id and no name).
import '../../src/weekStart';
import { readFileSync, writeFileSync } from 'fs';
import { prepareOrgRows } from '../../src/shared/prepareOrgRows';
import { orgTimezone, withTimezone } from '../../src/shared/calendarDays';
import { buildDemoRows, DEMO_SEED } from '../../src/components/landing/demo/demoDataset';
import { EVAL_AS_OF, evalRawRows, evalStoredConfig } from '../../src/productivity-dashboard/evals/askEval/fixture';
import { buildOddsScorecard, type OddsBoxSummary, type OddsScorecard } from '../../src/productivity-dashboard/services/openReqOddsScorecard';
import type { OddsTrackRecordOptions } from '../../src/productivity-dashboard/services/openReqOddsTrackRecord';

const USAGE = `usage: forecast-scorecard [--demo | --fixture <rows.json>] [--every-weeks N] [--max-days N] [--budget-ms N|inf] [--json <out.json>]
  (no source flag) reads HARNESS_DUMP, the dump tools/harness/contoso.sh provides`;

function parse(argv: string[]) {
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`unexpected argument ${arg}\n${USAGE}`);
    const key = arg.slice(2);
    if (key === 'demo' || key === 'help') { flags[key] = true; continue; }
    if (!['fixture', 'every-weeks', 'max-days', 'budget-ms', 'json'].includes(key)) throw new Error(`unknown flag --${key}\n${USAGE}`);
    const value = argv[++i];
    if (value === undefined) throw new Error(`--${key} needs a value\n${USAGE}`);
    flags[key] = value;
  }
  const number = (key: string, whole: boolean) => {
    const value = flags[key];
    if (value === undefined) return undefined;
    if (value === 'inf' && !whole) return Infinity;
    const parsed = Number(value);
    // A count of weeks or days is a whole number from 1: 0 weeks would replay one day over and over.
    if (whole ? !Number.isInteger(parsed) || parsed < 1 : !Number.isFinite(parsed) || parsed < 0) throw new Error(`--${key} must be ${whole ? 'a whole number from 1' : 'a number or inf'}\n${USAGE}`);
    return parsed;
  };
  const options: OddsTrackRecordOptions = {};
  const everyWeeks = number('every-weeks', true); if (everyWeeks !== undefined) options.everyWeeks = everyWeeks;
  const maxDays = number('max-days', true); if (maxDays !== undefined) options.maxDays = maxDays;
  const budgetMs = number('budget-ms', false); if (budgetMs !== undefined) options.budgetMs = budgetMs;
  return { flags, options };
}

interface Source { label: string; timezone: string; card: () => OddsScorecard; counts: () => Record<string, number> }

function sourceFrom(flags: Record<string, string | true>, options: OddsTrackRecordOptions): Source {
  if (flags.demo) {
    // The example company at the Ask eval's pinned moment, on UTC dates.
    let counts: Record<string, number> = {};
    return {
      label: 'example company (Tallowbrook), pinned', timezone: 'UTC', counts: () => counts,
      card: () => {
        const demo = buildDemoRows(EVAL_AS_OF, DEMO_SEED);
        const rows = prepareOrgRows(evalRawRows(demo), evalStoredConfig(demo));
        counts = { requisitions: rows.requisitions.length, candidates: rows.candidates.length, events: rows.events.length };
        return buildOddsScorecard(rows, rows.config, EVAL_AS_OF, options);
      },
    };
  }
  if (typeof flags.fixture === 'string') {
    // The synthetic perf fixture: raw rows, scored the day after its last event.
    const raw = JSON.parse(readFileSync(flags.fixture, 'utf8'));
    const last = (raw.events as { event_at: string }[]).reduce((latest, e) => { const t = Date.parse(e.event_at); return Number.isFinite(t) && t > latest ? t : latest; }, -Infinity);
    const now = new Date(last + 86_400_000);
    let counts: Record<string, number> = {};
    return {
      label: 'synthetic perf fixture', timezone: 'UTC', counts: () => counts,
      card: () => {
        const rows = prepareOrgRows({ requisitions: raw.requisitions, candidates: raw.candidates, events: raw.events, users: raw.users ?? [] }, null);
        counts = { requisitions: rows.requisitions.length, candidates: rows.candidates.length, events: rows.events.length };
        return buildOddsScorecard(rows, rows.config, now, options);
      },
    };
  }
  const file = process.env.HARNESS_DUMP;
  if (!file) throw new Error(`no rows: pass --demo, --fixture <file>, or run under tools/harness/contoso.sh\n${USAGE}`);
  const dump = JSON.parse(readFileSync(file, 'utf8'));
  let counts: Record<string, number> = {};
  return {
    label: 'organization dump', timezone: orgTimezone(dump.config), counts: () => counts,
    card: () => {
      const rows = prepareOrgRows(dump.raw, dump.config);
      counts = { requisitions: rows.requisitions.length, candidates: rows.candidates.length, events: rows.events.length };
      return buildOddsScorecard(rows, rows.config, new Date(dump.loadedAt), options);
    },
  };
}

const pct = (value: number | null | undefined) => (value === null || value === undefined ? '–' : `${(value * 100).toFixed(1)}%`);
const num = (value: number | null | undefined, digits = 3) => (value === null || value === undefined ? '–' : value.toFixed(digits));
const pad = (text: string, width: number) => text.padEnd(width);

function boxLines(title: string, box: OddsBoxSummary): string[] {
  return [
    `${title}`,
    `  recorded days ${box.recordedDays} · resolved sample (earliest day each) ${box.n} · unresolved ${box.unresolved} (${box.unresolvedDays} days)`,
    `  filled ${box.filled} · base rate ${pct(box.base)}`,
    `  Brier raw ${num(box.brier)} · Brier flat base ${num(box.brierBase)}`,
    `  AUC ${num(box.auc)} (sample) · ${num(box.aucEveryDay)} (every resolved day, n ${box.everyDay})`,
    '  reliability by odds band:   said    happened   n',
    ...box.bands.map(band => `    ${pad(band.band, 24)}${pad(pct(band.said), 8)}${pad(pct(band.happened), 11)}${band.n}`),
    '  by colour shown:            said    happened   n',
    ...box.tones.map(tone => `    ${pad(tone.tone, 24)}${pad(pct(tone.said), 8)}${pad(pct(tone.happened), 11)}${tone.n}`),
    `  expected acceptances (settled, n ${box.acceptances.n}): ${num(box.acceptances.expectedTotal, 1)} expected vs ${box.acceptances.actualTotal} accepted · per role ${num(box.acceptances.expectedPerRole, 2)} vs ${num(box.acceptances.actualPerRole, 2)}`,
  ];
}

export function format(card: OddsScorecard, source: Source, wallMs: number): string {
  const { calibration: c, excluded: x, days } = card;
  return [
    `Open Req odds scorecard · ${source.label} · as of ${card.asOf} · ${source.timezone} dates`,
    `rows ${JSON.stringify(source.counts())}`,
    `days replayed ${days.replayed} (${days.first ?? '–'} to ${days.last ?? '–'}) · skipped for the time budget ${days.skipped}`,
    `ms per replayed day: mean ${num(days.msPerDay.mean, 0)} · median ${num(days.msPerDay.median, 0)} · max ${num(days.msPerDay.max, 0)} · whole run ${wallMs} ms`,
    `left out (role-days): unknown openings ${x.unknownOpenings.roleDays} (${x.unknownOpenings.roles} roles never recorded) · not modelled ${x.notModeled.roleDays} (${x.notModeled.roles} roles) · nobody active ${x.emptyPipeline.roleDays} · paused or nothing to fill ${x.notAssessed.roleDays} · people mismatch ${x.peopleMismatch.roleDays}`,
    '',
    ...boxLines('ROLE ODDS (the badge)', card.role),
    '',
    ...boxLines('STAGE BOX VOLUME ODDS', card.stage),
    '',
    'CORRECTION (shrink to base, fit on the role sample)',
    `  status ${c.status} (minimum ${c.minimum} past roles) · n ${c.fit.n} over ${c.fit.months} months`,
    `  fitted base ${pct(c.fit.base)} · mean said ${pct(c.fit.meanSaid)} · weight ${num(c.fit.weight)} · acceptance scale ${num(c.fit.acceptanceScale)}`,
    `  held out (leave one month out, n ${c.heldOut.overall.n}): Brier raw ${num(c.heldOut.overall.brierRaw)} · corrected ${num(c.heldOut.overall.brierCorrected)} · flat base (training months) ${num(c.heldOut.overall.brierBase)}`,
    ...c.heldOut.byMonth.map(m => `    ${m.month}  n ${pad(String(m.n), 4)} raw ${num(m.brierRaw)} · corrected ${num(m.brierCorrected)} · base ${num(m.brierBase)}`),
    `  stage boxes with the role fit (not held out, n ${c.stageWithRoleFit.n}): Brier raw ${num(c.stageWithRoleFit.brierRaw)} · corrected ${num(c.stageWithRoleFit.brierCorrected)}`,
  ].join('\n');
}

export function run(argv: string[]): number {
  try {
    const { flags, options } = parse(argv);
    if (flags.help) { console.log(USAGE); return 0; }
    const source = sourceFrom(flags, options);
    const started = Date.now();
    const card = withTimezone(source.timezone, source.card);
    const wallMs = Date.now() - started;
    console.log(format(card, source, wallMs));
    if (typeof flags.json === 'string') {
      writeFileSync(flags.json, `${JSON.stringify({ source: source.label, timezone: source.timezone, rows: source.counts(), wallMs, ...card }, null, 2)}\n`, { mode: 0o600 });
      console.log(`\nwrote ${flags.json}`);
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}
