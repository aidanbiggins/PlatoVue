import React, { useEffect, useState } from 'react';
import { LogoIcon } from './LogoIcon';

/**
 * The adaptive mark's ink on the light theme: the existing --accent token
 * (192 91% 20%, about 9:1 on the white background, so the front edges clear
 * 3:1 even at their depth fade). Null on the dark theme, where the mark keeps
 * its white lines. Follows the theme class as it changes.
 */
function useLightThemeInk(enabled: boolean): string | null {
  const read = () => {
    if (!enabled || typeof document === 'undefined') return null;
    const root = document.documentElement;
    if (root.classList.contains('dark')) return null;
    const parts = getComputedStyle(root).getPropertyValue('--accent').trim().split(/\s+/);
    return parts.length >= 3 ? `hsl(${parts[0]}, ${parts[1]}, ${parts[2]})` : null;
  };
  const [ink, setInk] = useState<string | null>(read);
  useEffect(() => {
    if (!enabled || typeof MutationObserver === 'undefined') return undefined;
    setInk(read());
    const observer = new MutationObserver(() => setInk(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return ink;
}

interface LogoHeroProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  onClick?: () => void;
  animated?: boolean;
  tone?: 'light' | 'adaptive';
}

const SIZE_CONFIG = {
  sm: { icon: 32, text: '1rem', gap: '0.5rem' },
  md: { icon: 48, text: '1.25rem', gap: '0.75rem' },
  lg: { icon: 64, text: '1.5rem', gap: '1rem' },
  xl: { icon: 128, text: '2rem', gap: '1.5rem' },
};

/**
 * LogoHero - Combines the rotating prism LogoIcon with PLATOVUE text
 * Technical Luxury aesthetic with Space Grotesk font
 */
export function LogoHero({ className = '', size = 'md', onClick, animated = true, tone = 'light' }: LogoHeroProps) {
  const config = SIZE_CONFIG[size];
  const ink = useLightThemeInk(tone === 'adaptive');

  return (
    <div
      className={`logo-hero ${className}`}
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: config.gap,
        cursor: onClick ? 'pointer' : 'default',
        userSelect: 'none',
      }}
    >
      <div style={{ width: config.icon, height: config.icon, flexShrink: 0 }}>
        <LogoIcon size={config.icon} animated={animated} ink={ink ?? undefined} />
      </div>
      <span
        style={{
          fontFamily: "'Space Grotesk', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
          fontWeight: 700,
          fontSize: config.text,
          color: tone === 'adaptive' ? 'currentColor' : '#ffffff',
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
        }}
      >
        PLATOVUE
      </span>
    </div>
  );
}

export default LogoHero;
