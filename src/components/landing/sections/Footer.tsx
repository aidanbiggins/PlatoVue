import React from 'react';
import { Link } from 'react-router-dom';
import { useTheme, type Theme } from '../../../contexts/ThemeContext';
import { SOURCE_URL } from '../landingLabels';
import { LogoHero } from '../../LogoHero';
import { SEGMENTED_OPTION, SEGMENTED_OPTION_IDLE, SEGMENTED_OPTION_SELECTED, SEGMENTED_TRACK } from '../landingUi';

const THEMES: Array<[Theme, string]> = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
// The segmented option at a full 44px on every width.
const THEME_OPTION = SEGMENTED_OPTION.replace('min-h-[44px] md:min-h-0 md:h-7', 'min-h-[44px]');

export function Footer() {
  const { theme, setTheme } = useTheme();
  return (
    <footer className="border-t border-border pt-10" style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom, 0px))' }}>
      <div className="lp-container flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <LogoHero size="sm" animated={false} tone="adaptive" />
          <nav aria-label="Footer navigation">
            <ul className="m-0 flex list-none flex-wrap gap-x-5 p-0">
              <li><Link to="/about" className="lp-link min-w-[44px] justify-center text-sm">About</Link></li>
              <li><Link to="/privacy" className="lp-link min-w-[44px] justify-center text-sm">Privacy</Link></li>
              <li><a href={SOURCE_URL} target="_blank" rel="noopener noreferrer" className="lp-link min-w-[44px] justify-center text-sm">GitHub</a></li>
            </ul>
          </nav>
        </div>
        <div role="group" aria-label="Theme" className={`${SEGMENTED_TRACK} w-fit`}>
          {THEMES.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={theme === value}
              onClick={event => setTheme(value, { x: event.clientX, y: event.clientY })}
              className={`${THEME_OPTION} min-w-[64px] ${theme === value ? SEGMENTED_OPTION_SELECTED : SEGMENTED_OPTION_IDLE}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="lp-container lp-caption mt-8">PlatoVue is open source under the MIT license. It comes with no support and no guarantees. Use it at your own risk. Greenhouse is a trademark of its owner. PlatoVue is independent and connects through the Greenhouse Harvest API.</p>
    </footer>
  );
}
