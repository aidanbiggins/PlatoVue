import React from 'react';
import { CalendarX2, MousePointerClick, ShieldCheck } from 'lucide-react';

/**
 * Three promises the app keeps, each backed by how it works: every number
 * opens the rows it counts (the shared evidence drawer), missing dates stay
 * missing (the data truth rule), and candidate names stay out of what
 * leaves the workspace, as the privacy policy says it (what someone types
 * into a question is sent as typed, so the line says what PlatoVue adds).
 */
const ITEMS = [
  { Icon: MousePointerClick, text: 'Tap or click a count to see the records behind it.' },
  { Icon: CalendarX2, text: 'A missing date shows as N/A. We never fill one in.' },
  { Icon: ShieldCheck, text: 'PlatoVue never adds candidate names to AI requests, shared links, or downloads.' },
];

export function TrustStrip() {
  return (
    <section id="trust" aria-label="How PlatoVue treats your data" className="pb-4 pt-10 md:pb-6 md:pt-14">
      <div className="lp-container">
        <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-3 md:gap-4">
          {ITEMS.map(({ Icon, text }) => (
            <li key={text} className="glass-panel flex items-center gap-3 rounded-xl p-4 text-base font-semibold text-foreground md:p-5">
              <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <span className="[text-wrap:balance]">{text}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
