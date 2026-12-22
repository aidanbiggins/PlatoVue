// The one short help format: every role page panel's help keeps to it, and
// the Help article carries the same words.
import { helpText, isPanelHelp, type PanelHelp } from '../panelHelp';
import { ROLE_PANEL_HELP, ROLE_PAGE_HELP } from '../pageHelp/views';
import { CLOSE_TO_OFFER_HELP, ENTITY_PANEL_HELP, NEEDS_A_MOVE_HELP } from '../pageHelp/entities';
import { FIRST_VISIT_FUNNEL_HELP } from '../pageHelp/admin';
import { FIRST_VISIT_ROLES_HELP, commandCenterHelp } from '../pageHelp/commandCenter';
import { MIN_SAMPLE } from '../../services/expectedHiresService';
import { HELP_ARTICLES } from '../articles';

// The articles read the sidebar's page names, which pull in the dashboard hooks; stub them as helpArticles.test does.
jest.mock('../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { config: { featureFlags: {} } } } }) }));
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark', setTheme: jest.fn() }) }));
jest.mock('../../../lib/supabase', () => ({ supabase: null }));

const words = (text: string) => text.trim().split(/\s+/).length;

const ALL: Array<[string, PanelHelp]> = [
  ...Object.entries(ROLE_PANEL_HELP).map(([key, help]): [string, PanelHelp] => [key, typeof help === 'function' ? help(1.5) : help]),
  ['needsAMove', NEEDS_A_MOVE_HELP],
  ['closeToOffer', CLOSE_TO_OFFER_HELP],
  ['firstVisitFunnel', FIRST_VISIT_FUNNEL_HELP],
  ['firstVisitRoles', FIRST_VISIT_ROLES_HELP],
];

describe.each(ALL)('%s help', (_key, help) => {
  it('is a PanelHelp', () => {
    expect(isPanelHelp(help)).toBe(true);
  });

  it('leads with one line of at most 20 words', () => {
    expect(words(help.lead)).toBeLessThanOrEqual(20);
  });

  it('has 1 to 5 points of at most 25 words each', () => {
    expect(help.points.length).toBeGreaterThanOrEqual(1);
    expect(help.points.length).toBeLessThanOrEqual(5);
    for (const point of help.points) expect({ point, words: words(point) <= 25 }).toEqual({ point, words: true });
  });

  it('ends every lead, point and detail with a period', () => {
    for (const line of [help.lead, ...help.points, ...(help.details ?? [])]) expect(line.endsWith('.') ? '.' : line).toBe('.');
  });

  it('flattens to one string in order', () => {
    expect(helpText(help)).toBe([help.lead, ...help.points, ...(help.details ?? [])].join(' '));
  });
});

it('reads a plain string as itself, and is not fooled by one', () => {
  expect(isPanelHelp('x')).toBe(false);
  expect(isPanelHelp(null)).toBe(false);
  expect(helpText('x')).toBe('x');
});

it('ties the peer comparison\'s typical-range sentence to the rule it states', () => {
  expect(ROLE_PANEL_HELP.peers.details.some(line => line.includes(String(MIN_SAMPLE)))).toBe(true);
});

it('names the ratio the stage waits are held against', () => {
  expect(ROLE_PANEL_HELP.waitingInStage(2).points[0]).toContain('2×');
});

it('names the default ratio, and that a workspace can set its own, where no finding gives one', () => {
  const generic = ROLE_PANEL_HELP.waitingInStage();
  expect(generic.lead).toContain('1.5×');
  expect(generic.lead).toContain('your workspace\'s own setting');
  expect(ROLE_PAGE_HELP.panels.find(panel => panel.title === 'Waiting in stage')?.help).toEqual(generic);
});

it('opens each shared panel\'s flattened help with the panel\'s name', () => {
  expect(ENTITY_PANEL_HELP.needsAMove.startsWith('Needs a move: ')).toBe(true);
  expect(ENTITY_PANEL_HELP.closeToOffer.startsWith('Close to offer: ')).toBe(true);
});

it('lists every role page panel in the help drawer, and in the Open req status article', () => {
  expect(ROLE_PAGE_HELP.panels.map(panel => panel.title)).toContain('Role history');
  const article = HELP_ARTICLES.find(a => a.id === 'page-open-req-status');
  expect(article?.sections.some(section => section.heading === 'Role page · Role history')).toBe(true);
});

it('puts the first visit\'s roles help in the Command Center help, in the same words', () => {
  expect(commandCenterHelp(45).whatToLookFor.some(line => line.includes(helpText(FIRST_VISIT_ROLES_HELP)))).toBe(true);
});
