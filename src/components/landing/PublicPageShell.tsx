/**
 * About and Privacy on the landing's own shell: its header, footer (with the
 * theme switch) and stylesheet, so a page one click from the landing reads as
 * the same product in the same theme.
 */
import React, { useLayoutEffect } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Nav } from './sections/Nav';
import { Footer } from './sections/Footer';
import './landing.css';

export function PublicPageShell({ children }: { children: React.ReactNode }) {

  // Reached from the landing's footer, the page opens at its top, not at the footer's offset.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, []);

  return (
    <div className="lp">
      <a href="#main" className="lp-skip" onClick={event => { event.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <Nav />
      <main id="main" tabIndex={-1} className="outline-none pb-20 pt-12 lg:pb-28 lg:pt-16">
        {children}
      </main>
      <Footer />
    </div>
  );
}

/** A section heading on these pages: a small muted label over the app's heading, as the landing sets them. */
export function PublicHeading({ id, label, title, lead }: { id: string; label: string; title: React.ReactNode; lead?: React.ReactNode }) {
  return (
    <div className="mb-8 max-w-2xl">
      <p className="mb-2 text-sm font-medium text-muted-foreground">{label}</p>
      <h2 id={id} className="lp-h2">{title}</h2>
      {lead && <p className="lp-body mt-4 text-muted-foreground">{lead}</p>}
    </div>
  );
}

/** An icon in the app's neutral tile: colour is kept for status, so these carry none. */
export function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground">
      <Icon className="h-4 w-4" aria-hidden />
    </span>
  );
}
