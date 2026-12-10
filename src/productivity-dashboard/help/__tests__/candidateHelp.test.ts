// The candidate page lists a parked application as its own row, so its help
// says so; the shared Needs a move panel leaves parked out, and every page
// that carries its sentence reads the same flattened help (helpText).
import { CANDIDATE_PAGE_HELP, CANDIDATE_PANEL_HELP, ENTITY_PANEL_HELP, NEEDS_A_MOVE_HELP } from '../pageHelp/entities';
import { helpText } from '../panelHelp';

const SHARED_NEEDS_A_MOVE = helpText(NEEDS_A_MOVE_HELP);

it('flattens the shared Needs a move help, parked left out', () => {
  expect(ENTITY_PANEL_HELP.needsAMove).toBe(`Needs a move: ${SHARED_NEEDS_A_MOVE}`);
  expect(SHARED_NEEDS_A_MOVE).toContain('parked and left out');
});

it('says the candidate page lists parked as its own row, never that it is left out', () => {
  for (const text of [CANDIDATE_PANEL_HELP.whatToDo, CANDIDATE_PAGE_HELP.howItWorks]) {
    expect(text).not.toContain('parked and left out');
    expect(text).toContain('is parked, listed as its own row');
    expect(text).toContain('Scorecard owed:');
  }
});
