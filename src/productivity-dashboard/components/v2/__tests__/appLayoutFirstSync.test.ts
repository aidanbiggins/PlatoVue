// The shell side of the Greenhouse first-sync hand-off (plan item 2, slice 5):
// Connect Greenhouse dispatches GH_FIRST_SYNC_EVENT; AppLayoutV2 takes it for
// the current workspace only, goes to '/', and the waiting screen starts the
// pull with the connect's warning.
//
// Source-level assertions, like appShellNavigation.test.ts: mounting the
// layout drags in the whole dashboard provider. Each side of the hand-off is
// tested on its own (GreenhouseIntegrationSettings.test.tsx dispatches it,
// firstRunScreen.test.ts shows the screen, GreenhouseOnboardingScreen.test.tsx
// starts the pull).

import * as fs from 'fs';
import * as path from 'path';
import { GH_FIRST_SYNC_EVENT, handOffFirstSync } from '../../../services/ghFirstSync';

const source = fs.readFileSync(path.resolve(__dirname, '../AppLayoutV2.tsx'), 'utf-8');

function between(start: string, end: string): string {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  const to = source.indexOf(end, from + start.length);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
}

describe('AppLayoutV2 takes the first Greenhouse sync from Connect Greenhouse', () => {
  it('listens for the hand-off and takes it only for the workspace on screen, then goes to /', () => {
    const listener = between('const takeFirstSync = (event: Event) => {', '}, [navigate]);');
    expect(listener).toContain("if (!detail?.orgId || detail.orgId !== currentOrgIdRef.current) return;");
    // Taking it is what tells Settings not to start the pull itself.
    const take = listener.indexOf('event.preventDefault();');
    expect(take).toBeGreaterThan(listener.indexOf('currentOrgIdRef.current) return;'));
    expect(listener.indexOf('setGhFirstSync(detail);')).toBeGreaterThan(take);
    expect(listener).toContain('setIntegrationCheck((n) => n + 1);');
    expect(listener).toContain("navigate('/');");
    expect(listener).toContain('window.addEventListener(GH_FIRST_SYNC_EVENT, takeFirstSync);');
    expect(listener).toContain('window.removeEventListener(GH_FIRST_SYNC_EVENT, takeFirstSync);');
    expect(source).toContain('const firstSyncPending = !!currentOrg?.id && ghFirstSync?.orgId === currentOrg.id;');
  });

  it('shows the waiting screen for it, which starts the pull and carries the warning', () => {
    const decision = between('const firstRun = firstRunScreen({', '});');
    expect(decision).toContain('firstSyncPending,');
    const screen = between('<GreenhouseOnboardingScreen', '/>\n    );');
    expect(screen).toContain('autoStart={firstSyncPending}');
    expect(screen).toContain('connectWarning={firstSyncPending ? ghFirstSync?.warning ?? null : null}');
  });

  it('a listener that cancels the event is what makes the hand-off count', () => {
    // The same contract the layout relies on: Settings keeps the pull unless the event is cancelled.
    const ignore = () => undefined;
    window.addEventListener(GH_FIRST_SYNC_EVENT, ignore);
    expect(handOffFirstSync({ orgId: 'o1', warning: null })).toBe(false);
    window.removeEventListener(GH_FIRST_SYNC_EVENT, ignore);
  });
});
