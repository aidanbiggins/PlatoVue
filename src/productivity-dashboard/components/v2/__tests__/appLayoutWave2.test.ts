// Shell rules from the 2026-10-17 review, held at the source (the shell itself
// needs the whole provider stack to mount): where the Where to start card
// goes, which page's heading comes first, and what Plan pages say about scope.
import fs from 'fs';
import path from 'path';

const layout = fs.readFileSync(path.join(__dirname, '..', 'AppLayoutV2.tsx'), 'utf8');

describe('AppLayoutV2 shell rules', () => {
  it("renders the active page before the hidden Command Center, so each route's first h1 is its own", () => {
    const page = layout.indexOf('{otherContent && (');
    const cc = layout.indexOf("activeTab === 'command-center' && (phoneSection ? (phoneHomeAllowed && (");
    expect(page).toBeGreaterThan(-1);
    expect(cc).toBeGreaterThan(page);
    expect(layout).toContain("<div hidden={activeTab !== 'command-center'}>{commandCenter}</div>");
  });

  it('shows Where to start only on report routes, through the header notice and never above the title', () => {
    expect(layout).toContain("const whereToStartPage = activeTab === 'command-center' || activeTab === 'diagnose' || activeTab === 'open-req-status' || activeTab === 'leader-view';");
    // The card is the active page's header notice; the hidden Command Center gets none.
    expect(layout).toContain('<SubViewHeaderNoticeContext.Provider value={whereToStartSlot}>');
    expect(layout).toContain("value={activeTab === 'command-center' ? whereToStartSlot : null}");
    // Nothing is rendered in <main> ahead of the page, and nothing after it.
    const main = layout.slice(layout.indexOf('<main id="main-content"'), layout.indexOf('</main>'));
    expect(main).not.toContain('whereToStartCard');
    expect(main).not.toContain('<WhereToStartCard');
  });

  it('does not tell people the Source filter is ignored on Plan pages', () => {
    const filterKeys = layout.slice(layout.indexOf('const filterDimensionCount'), layout.indexOf('const planIgnoresFilters'));
    expect(filterKeys).not.toContain("'sources'");
    expect(layout).toContain('are counted.');
    expect(layout).toContain('updateFilters({ sources: undefined })');
  });

  it('hands the role page whether Greenhouse is connected', () => {
    expect(layout).toMatch(/<OpenReqRolePage[^>]*atsSynced=\{atsChecked \? hasAtsIntegration : null\}/);
  });
});
