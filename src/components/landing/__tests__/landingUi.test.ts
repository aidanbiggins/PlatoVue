/**
 * The landing draws its buttons, segmented controls, badges and chips with
 * the app's own class strings, copied (the landing may not import app code).
 * This holds the copies to the originals.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as landing from '../landingUi';
import { BUTTON, ICON_BUTTON } from '../../../productivity-dashboard/components/common/buttonStyles';
import * as controls from '../../../productivity-dashboard/components/common/controls/controlStyles';
import { cn } from '../../../lib/utils';

describe('landing controls are the app controls', () => {
  it('buttons', () => {
    expect(landing.BUTTON.primary).toBe(BUTTON.primary);
    expect(landing.BUTTON.secondary).toBe(BUTTON.secondary);
    expect(landing.BUTTON.ghost).toBe(BUTTON.ghost);
    expect(landing.ICON_BUTTON).toBe(ICON_BUTTON);
  });

  it('the overlay close button is ICON_BUTTON as OverlayHeader merges it', () => {
    const face = 'shrink-0 rounded-full border border-border/60 bg-background/35 hover:bg-background/65';
    const header = fs.readFileSync(path.resolve(__dirname, '../../../productivity-dashboard/components/common/overlay/OverlayHeader.tsx'), 'utf8');
    expect(header).toContain(`className="${face}"`);
    const sorted = (classes: string) => classes.split(/\s+/).filter(Boolean).sort();
    expect(sorted(landing.CLOSE_BUTTON)).toEqual(sorted(cn(ICON_BUTTON, face)));
  });

  it('segmented control, badge and chip', () => {
    expect(landing.SEGMENTED_TRACK).toBe(controls.SEGMENTED_TRACK);
    expect(landing.SEGMENTED_OPTION).toBe(controls.SEGMENTED_OPTION);
    expect(landing.SEGMENTED_PILL).toBe(controls.SEGMENTED_PILL);
    expect(landing.SEGMENTED_OPTION_SELECTED).toBe(controls.SEGMENTED_OPTION_SELECTED);
    expect(landing.SEGMENTED_OPTION_IDLE).toBe(controls.SEGMENTED_OPTION_IDLE);
    expect(landing.BADGE).toBe(controls.BADGE);
    expect(landing.TONE).toEqual(controls.TONE);
    expect(landing.CHIP).toBe(controls.CHIP);
    expect(landing.CHIP_SELECTED).toBe(controls.CHIP_SELECTED);
    expect(landing.CHIP_IDLE).toBe(controls.CHIP_IDLE);
  });

  it('section header', () => {
    const headings = fs.readFileSync(path.resolve(__dirname, '../../../productivity-dashboard/components/v2/HeadingsV2.tsx'), 'utf8');
    expect(headings).toContain(`'${landing.LABEL_TITLE.replace('text-sm font-semibold', 'text-sm font-semibold text-foreground')}'`);
    const drawer = fs.readFileSync(path.resolve(__dirname, '../../../productivity-dashboard/components/v2/evidence/EvidenceDrawer.tsx'), 'utf8');
    expect(drawer).toContain(`const SECTION_HEADER = '${landing.SECTION_HEADER}';`);
  });
});

describe('the landing uses the app type and theme', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../landing.css'), 'utf8');

  it('ships no display face of its own', () => {
    expect(css).not.toMatch(/Instrument Serif|@font-face\s*{[^}]*woff2/);
    expect(fs.existsSync(path.resolve(__dirname, '../fonts'))).toBe(false);
  });

  it('paints with the app tokens, not a palette of its own', () => {
    expect(css).not.toMatch(/--lp-(paper|ink|rule|mark)/);
  });
});
