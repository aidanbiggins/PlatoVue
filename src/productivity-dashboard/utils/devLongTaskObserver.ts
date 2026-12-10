/**
 * Dev-only Long Task Observer
 *
 * Logs a console warning whenever the main thread is blocked for >50ms.
 * Only active in development builds (stripped by dead-code elimination in production).
 *
 * Usage: import once in the app entry point (src/index.js).
 */

if (process.env.NODE_ENV !== 'production') {
  if (typeof window !== 'undefined' && typeof PerformanceObserver !== 'undefined') {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const duration = Math.round(entry.duration);
          const style = duration > 500
            ? 'color: red; font-weight: bold'
            : duration > 200
              ? 'color: orange'
              : 'color: yellow';

          console.warn(
            `%c[Long Task] ${duration}ms blocked main thread (started at ${Math.round(entry.startTime)}ms)`,
            style
          );
        }
      });
      observer.observe({ type: 'longtask', buffered: true });
    } catch {
      // PerformanceObserver 'longtask' type not supported in this browser
    }
  }
}
