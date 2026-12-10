/**
 * Tile help is the Help center's own wording, not a second set of definitions:
 * every sentence that lives in a plain-string page help is checked against it,
 * so a change to the page's help shows up here.
 */
import {
  DATA_HEALTH_TILE_HELP,
  HM_FRICTION_TILE_HELP,
  HIRING_MANAGERS_TILE_HELP,
  INTERVIEWERS_TILE_HELP,
  OFFERS_TILE_HELP,
  QUALITY_TILE_HELP,
  VELOCITY_TILE_HELP,
} from '../kpiTileHelp';
import {
  DATA_HEALTH_PAGE_HELP,
  HM_FRICTION_PAGE_HELP,
  OFFERS_PAGE_HELP,
  QUALITY_PAGE_HELP,
  VELOCITY_PAGE_HELP,
} from '../../../help/pageHelp/reports';
import { HIRING_MANAGERS_PAGE_HELP } from '../../../help/pageHelp/commandCenter';

const text = (help: unknown): string => {
  const h = help as { whatYouSee?: string; description?: string; howItWorks?: unknown; watchOutFor?: string[] };
  return [h.whatYouSee ?? h.description ?? '', typeof h.howItWorks === 'string' ? h.howItWorks : '', ...(h.watchOutFor ?? [])].join(' ');
};

const expectQuoted = (sentences: Record<string, string>, help: unknown, except: string[] = []) => {
  const source = text(help);
  for (const [key, sentence] of Object.entries(sentences)) {
    if (except.includes(key)) continue;
    expect({ key, quoted: source.toLowerCase().includes(sentence.toLowerCase().replace(/\.$/, '')) }).toEqual({ key, quoted: true });
  }
};

describe('tile help quotes the page help', () => {
  it('Velocity', () => expectQuoted(VELOCITY_TILE_HELP, VELOCITY_PAGE_HELP));
  it('Data health', () => expectQuoted(DATA_HEALTH_TILE_HELP, DATA_HEALTH_PAGE_HELP));
  it('HM friction', () => expectQuoted(HM_FRICTION_TILE_HELP, HM_FRICTION_PAGE_HELP, ['totalHiringManagers', 'medianWait']));
  it('Offers', () => expectQuoted(OFFERS_TILE_HELP, OFFERS_PAGE_HELP, ['offers', 'withinBand']));
  it('Quality', () => expectQuoted(QUALITY_TILE_HELP, QUALITY_PAGE_HELP, ['firstTouch']));
  it('Hiring managers', () => expectQuoted(HIRING_MANAGERS_TILE_HELP, HIRING_MANAGERS_PAGE_HELP, ['hiringManagers', 'openRequisitions', 'activeCandidates', 'feedbackDue', 'reviewDue', 'decisionDue']));

  it('the per-type action sentences are each part of the pending-actions sentence', () => {
    const rule = HIRING_MANAGERS_TILE_HELP.pendingActions;
    const first = (sentence: string) => sentence.replace(' Past that, the action is overdue.', '');
    for (const key of ['feedbackDue', 'reviewDue', 'decisionDue'] as const) {
      expect({ key, inRule: rule.includes(first(HIRING_MANAGERS_TILE_HELP[key])) }).toEqual({ key, inRule: true });
    }
  });

  it('no tile sentence is empty', () => {
    for (const group of [VELOCITY_TILE_HELP, DATA_HEALTH_TILE_HELP, HM_FRICTION_TILE_HELP, HIRING_MANAGERS_TILE_HELP, OFFERS_TILE_HELP, QUALITY_TILE_HELP]) {
      for (const sentence of Object.values(group)) expect(sentence.trim().length).toBeGreaterThan(10);
    }
  });
});

describe('Interviewers tile help', () => {
  it('carries the Hosted definition the column, the tile and the help drawer share', () => {
    expect(INTERVIEWERS_TILE_HELP.hosted).toMatch(/No scorecard/);
    expect(INTERVIEWERS_TILE_HELP.hosted).toMatch(/owe no scorecard/);
  });
});
