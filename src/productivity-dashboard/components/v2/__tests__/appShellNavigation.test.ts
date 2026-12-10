// The phone shell's navigation rules that live in AppLayoutV2.
//
// Source-level assertions, like pageShellGutter.test.tsx: mounting the layout
// drags in the whole dashboard provider. The behaviour itself is checked in a
// browser (scratchpad device harness) for each change.

import * as fs from 'fs';
import * as path from 'path';

const source = fs.readFileSync(path.resolve(__dirname, '../AppLayoutV2.tsx'), 'utf-8');

function between(start: string, end: string): string {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  const to = source.indexOf(end, from + start.length);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
}

describe('AppLayoutV2 shell navigation', () => {
  it('opens the first settings page this person may use from the Settings button, like a bare /settings', () => {
    // Import for an admin, Data masking for a member (settingsLandingFor);
    // within a session the button returns to the settings page last open.
    const settingsCase = between("case 'settings': {", 'return;');
    expect(settingsCase).toContain('settingsLandingFor(!!canManageMembers)');
    expect(settingsCase).toContain('settingsVisitedRef.current && canOpenSettingsView(settingsSubView, !!canManageMembers)');
    expect(settingsCase).toContain('navigateFromNav(settingsPath(landing))');
    const redirect = between('// Keep URL redirects', '}, [location.pathname, location.search, navigate, canManageMembers]);');
    expect(redirect).toContain("normalized === '/settings' ? settingsPath(settingsLandingFor(!!canManageMembers))");
  });

  it('still gives Import its own address when it is asked for by name', () => {
    const subViewChange = between('const handleSettingsSubViewChange', '};');
    expect(subViewChange).toContain('navigateFromNav(settingsPath(subView))');
    const settingsPath = between('function settingsPath', '}');
    expect(settingsPath).toContain("subView === 'data-import' ? DATA_IMPORT_PATH");
  });

  it('gives Settings the phone strip with its "All N" list, built from the rail, like Reports and Plan', () => {
    const strip = between("{activeTab === 'settings' && !notFound && (", '</MobileTopChrome>');
    expect(strip).toContain('<MobileSubTabStrip');
    expect(strip).toContain('items={mobileSettingsItems}');
    expect(strip).toContain('activeId={settingsSubView}');
    expect(strip).toContain('onSelect={(id) => handleSettingsSubViewChange(id as SettingsSubView)}');
    expect(strip).toContain('pickerTitle="Settings"');
    // The rail's pages for this person (settingsNav), as Settings itself lists them.
    expect(source).toContain('const mobileSettingsItems = settingsSubTabs(!!canManageMembers, dataCapabilities?.interviews ?? true, settingsConnectors);');
    // One connector state for the page's rail and the phone's list.
    expect(source).toContain('connectors={settingsConnectors}');
  });

  it('folds the filters away when the layout flips between phone and desktop', () => {
    const effect = between('const layoutWasMobileRef = useRef(isMobile);', '}, [isMobile]);');
    expect(effect).toContain('setMobileFiltersOpen(false)');
    // Only on a flip, not on first render.
    expect(effect).toContain('if (layoutWasMobileRef.current === isMobile) return;');
  });

  it('shows the phone home at / on a phone and Command Center at /command-center, never both, and nothing hidden behind other pages', () => {
    expect(source).toContain("const phoneSection = isMobile && location.pathname === '/' ? phoneSectionOf(location.search) : null;");
    const mount = between('{isMobile ? (', ') : commandCenterAllowed && <div hidden=');
    expect(mount).toContain("activeTab === 'command-center' && (phoneSection ? (phoneHomeAllowed && (");
    expect(mount).toContain('<PhoneHome');
    expect(mount).toContain(')) : commandCenterAllowed && commandCenter)');
    // Either Command Center or Open Req Status opens the phone home; the phone home is its own screen for access.
    expect(source).toContain("const phoneHomeAllowed = commandCenterAllowed || canOpenPage(memberAccess, 'tab:open-req-status');");
    expect(source).toContain('const screenAllowed = phoneSection ? phoneHomeAllowed : (!screenNavId || canOpenPage(memberAccess, screenNavId));');
    // Command Center from More (or a "Go to Command Center" button) is /command-center on a phone.
    expect(between("case 'command-center':", 'return;')).toContain("navigateFromNav(isMobile ? '/command-center' : '/')");
  });

  it('names a phone screen in the app bar and the browser tab', () => {
    expect(source).toContain("phoneSection ? PHONE_SECTION_TITLE[phoneSection] : getScreenTitle(");
  });

  it('switches phone screens from the tab bar with the master filters riding along, and lights More on every other page', () => {
    const bar = between('<MobileTabBar', '/>');
    expect(bar).toContain("activeTab={notFound ? null : phoneSection ?? 'more'}");
    expect(bar).toContain("navigate({ pathname: '/', search: phoneSectionSearch(applyFiltersToSearch('', state.filters), section) })");
    expect(bar).toContain("section === 'today' ? phoneHomeAllowed : canOpenPage(memberAccess, 'tab:open-req-status')");
    // A phone screen is a screen: scroll, announcement, analytics and the bars key on it, not on the path alone.
    expect(source).toMatch(/const screenKey = phoneSection \? `\/\?section=\$\{phoneSection\}` : location\.pathname;/);
    expect(source).toContain('const pathChanged = scrollPathRef.current !== screenKey;');
    expect(source).toContain('if (announcedPathRef.current === screenKey) return;');
    expect(bar).toContain('resetKey={screenKey}');
  });

  it('holds the restored scroll position for the whole window, not just until first reached', () => {
    const restore = between('const target = scrollByEntryRef.current.get(location.key) ?? 0;', '}, [location.key, location.pathname, screenKey, navigationType]);');
    // The loop runs to its deadline; a late layout shift (Chrome's scroll
    // anchoring as the sub-tab strip mounts) is corrected.
    expect(restore).toContain('frame = Date.now() < until ? requestAnimationFrame(attempt) : 0;');
    // Any reader input ends it, so it never fights them.
    for (const event of ['pointerdown', 'touchstart', 'wheel', 'keydown']) {
      expect(restore).toContain(`window.addEventListener('${event}', stop`);
      expect(restore).toContain(`window.removeEventListener('${event}', stop)`);
    }
  });
  it('toggles Find a page on Cmd+K or Ctrl+K anywhere in the shell', () => {
    const handler = between('const onKey = (event: KeyboardEvent) => {', "window.addEventListener('keydown', onKey);");
    expect(handler).toContain('(event.metaKey || event.ctrlKey)');
    expect(handler).toContain("event.key.toLowerCase() === 'k'");
    expect(handler).toContain('event.preventDefault()');
    expect(handler).toContain('setFinderOpen(open => !open)');
    expect(source).toContain("window.removeEventListener('keydown', onKey)");
  });

  it('marks Where to start due only for this org, once its first-run screen is really on screen', () => {
    const due = between('const sawFirstRun =', 'const whereToStart');
    // The uploader counts only after this org's Greenhouse check answered.
    expect(due).toContain("(firstRun !== 'uploader' || atsChecked)");
    expect(due).toContain('!hasData && initialLoadSettled && !state.isLoading && !!currentOrg?.id');
    expect(source).toContain('useWhereToStart(user?.id, currentOrg?.id, sawFirstRun, hasData)');
  });

  it('forgets the last org\'s Greenhouse answer on an org switch', () => {
    const check = between('async function check() {', 'void check();');
    expect(check).toContain('if (atsCheckedOrgRef.current !== orgId) {');
    expect(check).toContain('setAtsChecked(false);');
  });
});
