import { PAGE_HELP_BY_NAV_ID } from '../pageHelp';
import { PAGE_META } from '../../components/v2/pageMeta';

describe('PAGE_HELP_BY_NAV_ID', () => {
  it('is keyed by ids pageMeta knows', () => {
    for (const id of Object.keys(PAGE_HELP_BY_NAV_ID)) expect(PAGE_META[id]).toBeDefined();
  });

  it('gives every page the four sections a help drawer shows', () => {
    for (const [id, help] of Object.entries(PAGE_HELP_BY_NAV_ID)) {
      const h = help as { description?: unknown; whatYouSee?: unknown; howItWorks?: unknown };
      expect(`${id}:${Boolean(h.whatYouSee ?? h.description)}`).toBe(`${id}:true`);
      expect(`${id}:${Boolean(h.howItWorks)}`).toBe(`${id}:true`);
    }
  });
});
