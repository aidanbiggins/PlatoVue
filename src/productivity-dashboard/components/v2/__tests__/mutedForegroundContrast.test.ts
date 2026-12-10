/**
 * Light-theme contrast of `--muted-foreground` on the glass surfaces.
 *
 * Secondary text used to measure 2.8:1 … 4.0:1 in light theme (below the WCAG
 * AA 4.5:1 floor for body text) because the token was shadcn's default 46.9%
 * lightness. This test reads the token straight out of `src/index.css` and
 * recomputes the ratios, so the palette cannot drift back.
 *
 * Surfaces modelled (all light theme):
 *   .glass-panel                --glass-bg is opaque white
 *   .glass-drawer / .glass-modal white at alpha .78 over the page, which is
 *                               itself dimmed by the .glass-backdrop (black at
 *                               alpha .40). The page behind is bounded by the
 *                               adversarial extremes (solid white … solid
 *                               black), which is the same range the overlay
 *                               block in index.css quotes for --foreground.
 */

import * as fs from 'fs';
import * as path from 'path';

const INDEX_CSS = path.join(__dirname, '../../../../index.css');

const AA_BODY_TEXT = 4.5;
const OVERLAY_SURFACE_ALPHA = 0.78;
const BACKDROP_ALPHA = 0.4;

type RGB = [number, number, number];

const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

function hslToRgb(h: number, s: number, l: number): RGB {
  const hh = h / 360;
  const ss = s / 100;
  const ll = l / 100;
  const hue = (p: number, q: number, tRaw: number): number => {
    let t = tRaw;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (ss === 0) return [ll * 255, ll * 255, ll * 255];
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  return [hue(p, q, hh + 1 / 3) * 255, hue(p, q, hh) * 255, hue(p, q, hh - 1 / 3) * 255];
}

function channelLuminance(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relativeLuminance([r, g, b]: RGB): number {
  return (
    0.2126 * channelLuminance(r) +
    0.7152 * channelLuminance(g) +
    0.0722 * channelLuminance(b)
  );
}

function contrast(a: RGB, b: RGB): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function composite(fg: RGB, alpha: number, bg: RGB): RGB {
  return [0, 1, 2].map((i) => fg[i] * alpha + bg[i] * (1 - alpha)) as RGB;
}

/** The overlay surface a light-theme drawer/modal composites to over `page`. */
function overlaySurface(page: RGB): RGB {
  const dimmedPage = composite(BLACK, BACKDROP_ALPHA, page);
  return composite(WHITE, OVERLAY_SURFACE_ALPHA, dimmedPage);
}

/** Pulls an `--token: H S% L%;` triple out of a CSS block. */
function readHslToken(css: string, token: string, blockStart: string): RGB {
  const blockIndex = css.indexOf(blockStart);
  expect(blockIndex).toBeGreaterThanOrEqual(0);
  const block = css.slice(blockIndex);
  const re = new RegExp(`--${token}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%\\s*;`);
  const match = re.exec(block);
  if (!match) throw new Error(`--${token} not found after "${blockStart}"`);
  return hslToRgb(Number(match[1]), Number(match[2]), Number(match[3]));
}

describe('light-theme --muted-foreground contrast', () => {
  const css = fs.readFileSync(INDEX_CSS, 'utf8');
  const mutedForeground = readHslToken(css, 'muted-foreground', ':root {');
  const muted = readHslToken(css, 'muted', ':root {');

  const surfaces: Array<[string, RGB]> = [
    ['glass-panel (opaque --glass-bg)', WHITE],
    ['glass-drawer/glass-modal over a white page', overlaySurface(WHITE)],
    ['glass-drawer/glass-modal over a black page (worst case)', overlaySurface(BLACK)],
    ['bg-muted', muted],
  ];

  it.each(surfaces)('clears WCAG AA on %s', (_name, surface) => {
    expect(contrast(mutedForeground, surface)).toBeGreaterThanOrEqual(AA_BODY_TEXT);
  });

  it('reports the measured ratios', () => {
    const rows = surfaces.map(
      ([name, surface]) => `  ${contrast(mutedForeground, surface).toFixed(2)}:1  ${name}`
    );
    // eslint-disable-next-line no-console
    console.log('light --muted-foreground contrast\n' + rows.join('\n'));
    expect(rows).toHaveLength(surfaces.length);
  });

  it('leaves the dark theme token alone', () => {
    // The dark palette already passes; this pins it so a light-theme fix never
    // gets copy-pasted into the dark block.
    const dark = /\.dark\s*\{[\s\S]*?--muted-foreground:\s*([^;]+);/.exec(css);
    expect(dark?.[1].trim()).toBe('215 20.2% 65.1%');
  });
});
