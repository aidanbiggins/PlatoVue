import * as fs from 'fs';
import * as path from 'path';

type RGB = [number, number, number];
const css = fs.readFileSync(path.join(__dirname, '../../../../index.css'), 'utf8');
const semanticNames = ['accent', 'success', 'warning', 'destructive', 'info'];

function readColor(theme: string, name: string): RGB {
  const block = css.slice(css.indexOf(theme === 'light' ? ':root {' : '.dark {'));
  const match = new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`).exec(block);
  if (!match) throw new Error(`Missing ${theme} token: ${name}`);
  const hue = Number(match[1]) / 60;
  const saturation = Number(match[2]) / 100;
  const lightness = Number(match[3]) / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const secondary = chroma * (1 - Math.abs(hue % 2 - 1));
  const offset = lightness - chroma / 2;
  const channels = hue < 1 ? [chroma, secondary, 0] : hue < 2 ? [secondary, chroma, 0]
    : hue < 3 ? [0, chroma, secondary] : hue < 4 ? [0, secondary, chroma]
      : hue < 5 ? [secondary, 0, chroma] : [chroma, 0, secondary];
  return channels.map(channel => channel + offset) as RGB;
}

function luminance(channels: RGB): number {
  return channels.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
}

function contrast(first: RGB, second: RGB): number {
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function blend(foreground: RGB, background: RGB, alpha: number): RGB {
  return foreground.map((channel, index) => channel * alpha + background[index] * (1 - alpha)) as RGB;
}

describe.each(['light', 'dark'])('%s semantic contrast', theme => {
  it('keeps amber primary-action text readable throughout the gradient', () => {
    const ink = readColor(theme, 'brand-ink');
    const start = readColor(theme, 'brand');
    const end = readColor(theme, 'brand-warm');
    for (let step = 0; step <= 10; step += 1) {
      expect(contrast(ink, blend(start, end, step / 10))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps selected amber navigation readable without borrowing warning tokens', () => {
    const text = readColor(theme, 'brand-text');
    const background = readColor(theme, 'background');
    const amber = readColor(theme, 'brand');
    const selected = blend(amber, background, 0.15);
    expect(contrast(text, selected)).toBeGreaterThanOrEqual(4.5);
    expect(text).not.toEqual(readColor(theme, 'warning'));
  });

  it.each(semanticNames)('%s text stays readable on panels, badges, and glass', name => {
    const color = readColor(theme, name);
    const page = readColor(theme, 'background');
    const overlay = blend(page, theme === 'light' ? [0, 0, 0] : [0.6, 0.6, 0.6], 0.78);
    const surfaces = [page, readColor(theme, 'muted'), overlay];
    if (name !== 'accent') surfaces.push(readColor(theme, `${name}-subtle`));
    for (const surface of surfaces) {
      expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color, blend(color, surface, 0.1))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(semanticNames)('%s filled controls have a readable foreground', name => {
    expect(contrast(readColor(theme, name), readColor(theme, `${name}-foreground`))).toBeGreaterThanOrEqual(4.5);
  });
});
