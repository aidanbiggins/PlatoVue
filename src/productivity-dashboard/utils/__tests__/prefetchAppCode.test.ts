/**
 * Every code file of the running release is fetched once, so a deploy while a
 * tab is open never reloads it mid-work.
 */
const manifest = { files: {
  'main.js': '/static/js/main.aaa.js', 'main.css': '/static/css/main.aaa.css',
  '123.js': '/static/js/123.bbb.chunk.js', '456.css': '/static/css/456.ccc.chunk.css',
  'landing-demo-hires.js': '/static/js/landing-demo-hires.ddd.chunk.js', 'main.js.map': '/static/js/main.aaa.js.map',
} };

function setRunning(src: string) {
  document.head.innerHTML = '';
  const script = document.createElement('script');
  script.src = src;
  document.head.appendChild(script);
}

describe('prefetchAppCode', () => {
  let fetchMock: jest.Mock;
  beforeEach(() => {
    jest.resetModules();
    fetchMock = jest.fn((url: string) => Promise.resolve(url === '/asset-manifest.json'
      ? { ok: true, json: () => Promise.resolve(manifest) }
      : { ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }));
    (global as any).fetch = fetchMock;
  });

  it('fetches every app chunk of the running release, once, and skips the public pages and main', async () => {
    setRunning('http://localhost/static/js/main.aaa.js');
    const { prefetchAppCode } = require('../prefetchAppCode');
    prefetchAppCode();
    prefetchAppCode();
    await new Promise(resolve => setTimeout(resolve, 400));
    const urls = fetchMock.mock.calls.map(call => call[0]);
    expect(urls).toEqual(['/asset-manifest.json', '/static/js/123.bbb.chunk.js', '/static/css/456.ccc.chunk.css']);
  });

  it('keeps a few files in flight at once, not one at a time', async () => {
    const many = { files: { 'main.js': '/static/js/main.aaa.js', ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}.js`, `/static/js/${i}.x.chunk.js`])) } };
    const held: Array<() => void> = [];
    fetchMock.mockImplementation((url: string) => url === '/asset-manifest.json'
      ? Promise.resolve({ ok: true, json: () => Promise.resolve(many) })
      : new Promise(resolve => held.push(() => resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }))));
    setRunning('http://localhost/static/js/main.aaa.js');
    const { prefetchAppCode, PREFETCH_CONCURRENCY } = require('../prefetchAppCode');
    prefetchAppCode();
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(PREFETCH_CONCURRENCY).toBe(3);
    expect(held).toHaveLength(3);
    held.splice(0).forEach(release => release());
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(held).toHaveLength(3);
  });

  it('fetches nothing when a newer release is already out', async () => {
    setRunning('http://localhost/static/js/main.old.js');
    const { prefetchAppCode } = require('../prefetchAppCode');
    prefetchAppCode();
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual(['/asset-manifest.json']);
  });
});
