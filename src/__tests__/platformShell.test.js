// Platform contract for the phone: the document head, the web app manifest
// and the global CSS rules that make the app behave like an installed app.
// These live in static files no component test renders, so they are read
// straight off disk here.

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('public/index.html');
const css = read('src/index.css');
const manifest = JSON.parse(read('public/manifest.json'));

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file) {
  const buffer = fs.readFileSync(path.join(root, 'public', file));
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

describe('index.html', () => {
  it('hands the safe areas to the page, so env(safe-area-inset-*) is not 0', () => {
    expect(html).toMatch(/<meta name="viewport" content="[^"]*viewport-fit=cover/);
  });

  it('colours the browser chrome per theme, not a fixed navy', () => {
    expect(html).toContain('<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />');
    expect(html).toContain('<meta name="theme-color" content="#020817" media="(prefers-color-scheme: dark)" />');
  });

  it('runs as a home-screen app on iOS', () => {
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="default" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="PlatoVue" />');
    expect(html).toContain('href="%PUBLIC_URL%/apple-touch-icon.png"');
    expect(pngSize('apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
  });

  it('loads Google Fonts without blocking the first paint, and no unused Inter 300', () => {
    expect(html).not.toMatch(/<link[^>]*href="https:\/\/fonts\.googleapis\.com\/css2[^"]*"\s*rel="stylesheet"/);
    expect(html).toContain('rel="preload" as="style"');
    expect(html).not.toContain('Inter:wght@300');
  });
});

describe('manifest.json', () => {
  it('installs standalone with a stable id and scope', () => {
    expect(manifest).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' });
  });

  it('ships every icon it names, at the size it claims, including a maskable one', () => {
    for (const icon of manifest.icons.filter(entry => entry.type === 'image/png')) {
      const [width, height] = icon.sizes.split('x').map(Number);
      expect(pngSize(icon.src)).toEqual({ width, height });
    }
    expect(manifest.icons.some(icon => icon.purpose === 'maskable' && icon.sizes === '512x512')).toBe(true);
    expect(manifest.icons.some(icon => icon.purpose === 'any' && icon.sizes === '512x512')).toBe(true);
  });
});

describe('index.css platform rules', () => {
  it('drops the tap flash and double-tap zoom, and keeps pull-to-refresh from reloading the app', () => {
    expect(css).toMatch(/html \{[^}]*-webkit-tap-highlight-color: transparent;[^}]*touch-action: manipulation;/);
    expect(css).toMatch(/html,\s*body \{[^}]*overscroll-behavior-y: none;/);
    expect(css).toMatch(/\.overflow-x-auto,\s*\.overflow-x-scroll \{\s*overscroll-behavior-x: contain;/);
  });

  it('styles scrollbars only for a fine pointer, so a phone keeps its overlay bars', () => {
    const scoped = css.indexOf('@media (hover: hover) and (pointer: fine) {\n  ::-webkit-scrollbar {');
    expect(scoped).toBeGreaterThan(-1);
    expect(css.match(/::-webkit-scrollbar \{/g)).toHaveLength(1);
  });

  it('turns glass solid where it cannot blur or the viewer asks for less transparency', () => {
    expect(css).toContain('@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))');
    expect(css).toContain('@media (prefers-reduced-transparency: reduce)');
  });
});

describe('tailwind.config.js', () => {
  it('applies hover: utilities only where a pointer can hover', () => {
    const config = require('../../tailwind.config.js');
    expect(config.future).toEqual(expect.objectContaining({ hoverOnlyWhenSupported: true }));
  });
});
