import { useState, useEffect } from 'react';

/**
 * Hook to detect mobile viewport
 * @param breakpoint - Max width in pixels to consider as mobile (default: 768)
 * @returns boolean indicating if viewport is mobile-sized
 */
export function useIsMobile(breakpoint = 768): boolean {
  const [isMobile, setIsMobile] = useState(() => {
    // Check if window is available (SSR safety)
    if (typeof window === 'undefined') return false;
    return window.matchMedia ? window.matchMedia(`(max-width: ${breakpoint - 0.02}px)`).matches : window.innerWidth < breakpoint;
  });

  useEffect(() => {
    const media = window.matchMedia?.(`(max-width: ${breakpoint - 0.02}px)`);
    const handleResize = () => {
      setIsMobile(media ? media.matches : window.innerWidth < breakpoint);
    };

    // Add event listener
    window.addEventListener('resize', handleResize);
    media?.addEventListener?.('change', handleResize);

    // Check on mount (in case initial state was wrong)
    handleResize();

    // Cleanup
    return () => {
      window.removeEventListener('resize', handleResize);
      media?.removeEventListener?.('change', handleResize);
    };
  }, [breakpoint]);

  return isMobile;
}

export default useIsMobile;
