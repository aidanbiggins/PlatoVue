import {
  chunkKeyFromScriptSrc,
  clearChunkReloadFlag,
  installChunkErrorListener,
  isChunkLoadError,
  loadWithChunkRetry,
  reloadForChunkError,
} from '../lazyWithRetry';

const FLAG_PREFIX = 'platovue.chunkReload.';

const reload = jest.fn();

beforeAll(() => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { ...window.location, reload },
  });
});

beforeEach(() => {
  window.sessionStorage.clear();
});

/** Resolves to `PENDING` when `promise` has not settled within a few ticks. */
const PENDING = Symbol('pending');
async function settleOrPending<T>(promise: Promise<T>): Promise<T | typeof PENDING> {
  const marker = new Promise<typeof PENDING>((resolve) => setTimeout(() => resolve(PENDING), 0));
  return Promise.race([promise, marker]);
}

function chunkError(message = 'Loading chunk 482 failed.'): Error {
  const error = new Error(message);
  error.name = 'ChunkLoadError';
  return error;
}

describe('isChunkLoadError', () => {
  it('recognises webpack ChunkLoadError by name', () => {
    expect(isChunkLoadError(chunkError())).toBe(true);
  });

  it('recognises the JS, CSS and ESM failure messages', () => {
    expect(isChunkLoadError(new Error('Loading chunk 482 failed. (missing: /static/js/482.js)'))).toBe(true);
    expect(isChunkLoadError(new Error('Loading CSS chunk 7 failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module: /x.js'))).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
  });

  it('recognises the CSS chunk error code', () => {
    expect(isChunkLoadError({ code: 'CSS_CHUNK_LOAD_FAILED' })).toBe(true);
  });

  it('rejects ordinary application errors and empty values', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe('reloadForChunkError', () => {
  it('reloads once and sets the guard flag', () => {
    expect(reloadForChunkError('command-center')).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(`${FLAG_PREFIX}command-center`)).not.toBeNull();
  });

  it('refuses a second reload for the same key', () => {
    reloadForChunkError('command-center');
    expect(reloadForChunkError('command-center')).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('still reloads for a different key', () => {
    reloadForChunkError('command-center');
    expect(reloadForChunkError('plan')).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe('loadWithChunkRetry', () => {
  it('resolves the module and clears a stale guard flag on success', async () => {
    window.sessionStorage.setItem(`${FLAG_PREFIX}plan`, '1');

    const loaded = await loadWithChunkRetry(async () => ({ default: 'ok' }), 'plan');

    expect(loaded).toEqual({ default: 'ok' });
    expect(window.sessionStorage.getItem(`${FLAG_PREFIX}plan`)).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('first chunk failure reloads once, sets the flag, and never settles', async () => {
    const result = await settleOrPending(
      loadWithChunkRetry(() => Promise.reject(chunkError()), 'plan')
    );

    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(`${FLAG_PREFIX}plan`)).not.toBeNull();
    // Never settling keeps the Suspense fallback up while the page is replaced.
    expect(result).toBe(PENDING);
  });

  it('second chunk failure with the flag set rethrows instead of looping', async () => {
    window.sessionStorage.setItem(`${FLAG_PREFIX}plan`, '1');

    await expect(
      loadWithChunkRetry(() => Promise.reject(chunkError()), 'plan')
    ).rejects.toThrow('Loading chunk 482 failed.');
    expect(reload).not.toHaveBeenCalled();
  });

  it('rethrows non-chunk errors without reloading', async () => {
    await expect(
      loadWithChunkRetry(() => Promise.reject(new Error('Boom')), 'plan')
    ).rejects.toThrow('Boom');
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(`${FLAG_PREFIX}plan`)).toBeNull();
  });
});

describe('chunkKeyFromScriptSrc', () => {
  it('keys on the hashed filename so a new deploy can reload again', () => {
    expect(chunkKeyFromScriptSrc('https://app.platovue.com/static/js/482.eec99710.chunk.js')).toBe(
      'script.482.eec99710.chunk.js'
    );
  });

  it('ignores a query string', () => {
    expect(chunkKeyFromScriptSrc('/static/js/482.abc.chunk.js?v=2')).toBe('script.482.abc.chunk.js');
  });
});

describe('installChunkErrorListener', () => {
  let uninstall: () => void;

  beforeEach(() => {
    uninstall = installChunkErrorListener();
  });

  afterEach(() => {
    uninstall();
    document.head.innerHTML = '';
  });

  function dispatchScriptError(src: string) {
    const script = document.createElement('script');
    script.src = src;
    document.head.appendChild(script);
    script.dispatchEvent(new Event('error'));
  }

  it('reloads once when a /static/js/ script fails to load', () => {
    dispatchScriptError('/static/js/482.eec99710.chunk.js');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload twice for the same failed chunk', () => {
    dispatchScriptError('/static/js/482.eec99710.chunk.js');
    dispatchScriptError('/static/js/482.eec99710.chunk.js');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ignores scripts outside /static/js/ and non-script targets', () => {
    dispatchScriptError('https://cdn.example.com/analytics.js');
    const img = document.createElement('img');
    document.head.appendChild(img);
    img.dispatchEvent(new Event('error'));
    expect(reload).not.toHaveBeenCalled();
  });

  it('stops reloading after uninstall', () => {
    uninstall();
    dispatchScriptError('/static/js/999.deadbeef.chunk.js');
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('clearChunkReloadFlag', () => {
  it('removes the guard so a later deploy can reload again', () => {
    reloadForChunkError('settings');
    clearChunkReloadFlag('settings');
    expect(reloadForChunkError('settings')).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe('chunkReloadAtBoot', () => {
  afterEach(() => window.sessionStorage.clear());

  it('is true only when the document came from a chunk-error reload', () => {
    window.sessionStorage.clear();
    jest.isolateModules(() => {
      expect(require('../lazyWithRetry').chunkReloadAtBoot).toBe(false);
    });
    window.sessionStorage.setItem('platovue.chunkReload.open-req-status', '1');
    jest.isolateModules(() => {
      expect(require('../lazyWithRetry').chunkReloadAtBoot).toBe(true);
    });
  });
});
