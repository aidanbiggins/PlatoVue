// A shared Leader View link has no filters, no ⋯ menu and may refresh: its
// help keeps the method and drops what only the app or a snapshot has.
import { LEADER_PANEL_HELP, LEADER_VIEW_HELP, LEADER_VIEW_SHARED_HELP } from '../pageHelp/views';
import { ENTITY_PANEL_HELP } from '../pageHelp/entities';

it('keeps the method and leaves out the in-app and snapshot sentences', () => {
  const how = String(LEADER_VIEW_SHARED_HELP.howItWorks);
  expect(how).toContain('each bar is its own stage');
  expect(how).not.toContain('Pick the leader');
  expect(how).not.toContain('On a phone');
  expect(LEADER_VIEW_SHARED_HELP.watchOutFor.some(line => line.startsWith('A shared link'))).toBe(false);
  expect(LEADER_VIEW_SHARED_HELP.watchOutFor.length).toBe((LEADER_VIEW_HELP as { watchOutFor: string[] }).watchOutFor.length - 1);
});

it('says how the what-to-do panels count in the app, and leaves them out of a shared link, which has none', () => {
  const inApp = String((LEADER_VIEW_HELP as { howItWorks: string }).howItWorks);
  expect(inApp).toContain(ENTITY_PANEL_HELP.needsAMove);
  expect(inApp).toContain(ENTITY_PANEL_HELP.closeToOffer);
  const shared = String(LEADER_VIEW_SHARED_HELP.howItWorks);
  expect(shared).not.toContain('Needs a move');
  expect(shared).not.toContain('Close to offer');
  // The rest of the method reads on as before.
  expect(shared).toContain(`with the recruiters working them. ${LEADER_PANEL_HELP.recruiters} Posted:`);
});
