// The shell needs the whole provider stack to mount, so the order that makes
// an email link count once is held at the source: the landing is read before
// the filter-to-URL write and the tab_view effect (effects run in the order
// they are declared), and the filter write never carries ?src/?wk back.
import fs from 'fs';
import path from 'path';

const layout = fs.readFileSync(path.join(__dirname, '..', 'AppLayoutV2.tsx'), 'utf8');

describe('AppLayoutV2 email link landing', () => {
  it('reads the landing before the filters touch the URL and before the tab_view is taken', () => {
    const landing = layout.indexOf('useEmailLinkLanding(currentOrg?.id);');
    const filterRead = layout.indexOf('const fromUrl = readFiltersFromSearch(location.search);');
    const filterWrite = layout.indexOf('applyFiltersToSearch(dropEmailLandingParams(location.search), state.filters)');
    const tabView = layout.indexOf('const via = takeNavVia(path);');
    expect(layout.split('useEmailLinkLanding(').length - 1).toBe(1);
    expect(landing).toBeGreaterThan(-1);
    expect(filterRead).toBeGreaterThan(landing);
    expect(filterWrite).toBeGreaterThan(filterRead);
    expect(tabView).toBeGreaterThan(filterWrite);
  });

  it('writes filters into the URL only from the query without the email parameters', () => {
    // Every write that starts from the address on screen drops them first (the phone strip starts from '').
    const fromAddress = layout.match(/applyFiltersToSearch\(([^,]+),/g) ?? [];
    expect(fromAddress.length).toBeGreaterThan(0);
    for (const call of fromAddress) expect(call === "applyFiltersToSearch(''," || call.includes('dropEmailLandingParams(')).toBe(true);
  });
});
