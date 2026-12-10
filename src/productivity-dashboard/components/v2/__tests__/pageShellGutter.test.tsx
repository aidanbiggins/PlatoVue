// One page gutter, one page title.
//
// `AppLayoutV2`'s <main> already pads the page, but three of the four tab
// shells padded again on top of it (Diagnose, Command Center, Ask) while Plan
// and Settings added none, so content sat at a different inset on every tab.
// And Ask's title only existed on the empty state — it vanished the moment
// data arrived. These are source-level assertions because mounting a tab
// shell drags in the whole dashboard provider.

import * as fs from 'fs';
import * as path from 'path';

const V2_DIR = path.resolve(__dirname, '..');

function readV2(rel: string): string {
  return fs.readFileSync(path.join(V2_DIR, rel), 'utf-8');
}

/** The gutter classes only `AppLayoutV2`'s <main> is allowed to own. */
const GUTTER = /className="[^"]*\bp-4 md:p-6\b/;
const GUTTER_SPLIT = /className="[^"]*\bpx-4 md:px-6\b[^"]*\bpy-6\b/;

const TAB_SHELLS = [
  'DiagnoseTabV2.tsx',
  'PlanTabV2.tsx',
  'SettingsTabV2.tsx',
  'CommandCenterV2.tsx',
  'AskPlatoVueV2.tsx',
  'assistant/AssistantCanvas.tsx',
];

describe('page gutter', () => {
  it.each(TAB_SHELLS)('%s does not create a nested main landmark', file => {
    expect(readV2(file)).not.toMatch(/<main\b/);
  });

  it('the sidebar container does not add a second main landmark', () => {
    const source = fs.readFileSync(path.resolve(V2_DIR, '../../../components/ui/sidebar.tsx'), 'utf8');
    const inset = source.slice(source.indexOf('const SidebarInset ='), source.indexOf("SidebarInset.displayName"));
    expect(inset).toContain('<div');
    expect(inset).not.toContain('<main');
  });

  it.each(TAB_SHELLS)('%s does not pad on top of the shell gutter', (file) => {
    const source = readV2(file);
    expect(source).not.toMatch(GUTTER);
    expect(source).not.toMatch(GUTTER_SPLIT);
  });

  it('AppLayoutV2 owns the one gutter, and clears the mobile tab bar', () => {
    const source = readV2('AppLayoutV2.tsx');
    expect(source).toContain('<main id="main-content" tabIndex={-1} className="flex-1 p-4 md:p-6 pb-24 md:pb-24 outline-none">');
  });

  it.each(['DiagnoseTabV2.tsx', 'PlanTabV2.tsx', 'SettingsTabV2.tsx', 'CommandCenterV2.tsx', 'AskPlatoVueV2.tsx'])(
    '%s constrains content to the same max width',
    (file) => {
      expect(readV2(file)).toContain('max-w-[1600px] mx-auto');
    }
  );
});

describe('page titles', () => {
  it('Command Center uses PageTitle via SubViewHeader, not a text-lg h1', () => {
    const source = readV2('CommandCenterV2.tsx');
    expect(source).toContain('<SubViewHeader');
    expect(source).toContain('title="Command Center"');
    expect(source).not.toMatch(/<h1[^>]*text-lg/);
  });

  it("Ask's title is rendered by the canvas, so it survives the data load", () => {
    const canvas = readV2('assistant/AssistantCanvas.tsx');
    // The same header recipe as its sibling pages.
    expect(canvas).toContain('<SubViewHeader');
    expect(canvas).toContain('title="Ask PlatoVue"');
    // The header sits above the thread, not inside the empty state.
    const headerAt = canvas.indexOf('title="Ask PlatoVue"');
    const emptyAt = canvas.indexOf('<EmptyStateV2');
    expect(headerAt).toBeGreaterThan(-1);
    expect(emptyAt).toBeGreaterThan(headerAt);
    expect(canvas).not.toMatch(/<h1\s/);
    expect(readV2('AskPlatoVueV2.tsx')).not.toMatch(/<h1\s/);
  });
});

describe('banned markup in this group', () => {
  const OWNED = [
    'AppLayoutV2.tsx',
    'AppSidebar.tsx',
    'MobileNavV2.tsx',
    'SyncStatusStrip.tsx',
    'DiagnoseTabV2.tsx',
    'PlanTabV2.tsx',
    'SettingsTabV2.tsx',
    'CommandCenterV2.tsx',
    'HealthKPIsSection.tsx',
    'ActionsPanelSection.tsx',
    'BottleneckPanelV2.tsx',
    'offers-out/OffersOutPanelV2.tsx',
    'offers-out/OffersOutTable.tsx',
    'PipelineFunnelV2.tsx',
    'HiresTrendV2.tsx',
    'TeamCapacityPanelV2.tsx',
    'AskPlatoVueV2.tsx',
    'assistant/AssistantCanvas.tsx',
    'SoWhatButton.tsx',
  ];

  it.each(OWNED)('%s never uses transition-all', (file) => {
    expect(readV2(file)).not.toContain('transition-all');
  });

  it.each(OWNED)('%s uses no off-scale font size', (file) => {
    expect(readV2(file)).not.toMatch(/text-\[\d/);
  });

  it.each(OWNED)('%s uses no ad-hoc overlay z-index', (file) => {
    expect(readV2(file)).not.toMatch(/z-\[(70|100|10\d\d)\]/);
  });
});
