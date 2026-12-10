// HelpDrawer.tsx
// Contextual help for a panel or tab, rendered through the shared GlassDrawer
// shell (glass surface, slide-in, focus trap, Escape, backdrop close).

import React from 'react';
import { Eye, Cog, Search, AlertTriangle, Keyboard, ArrowRight, ListTree } from 'lucide-react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { GlassDrawer } from './overlay/GlassDrawer';
import { TinyLabel } from '../v2/HeadingsV2';
import { PanelHelpBody } from './controls/PanelHelpBody';
import type { PanelHelp } from '../../help/panelHelp';

/** The footer every help drawer carries. */
export const EVIDENCE_FOOTER = 'Click any number to open the rows it was counted from. Master filters apply unless the page says otherwise.';

export interface HelpContent {
  /** "What you're looking at" - paragraph explaining what the section shows */
  whatYouSee: string | React.ReactNode;
  /** "How it works" - paragraph explaining the methodology (can include tables, etc.) */
  howItWorks: string | React.ReactNode;
  /** "What to Look For" - bullet points of key insights */
  whatToLookFor: string[];
  /** "Watch out for" - bullet points of caveats/gotchas */
  watchOutFor: string[];
  /** "Keyboard shortcuts" - the keys that work on this page (keyboardShortcuts.ts shortcutsFor). Optional. */
  shortcuts?: ReadonlyArray<{ keys: string; action: string }>;
  /** "On this page" - a long page's sections in reading order; each name closes the drawer and scrolls to the element with `targetId`. Optional. */
  onThisPage?: ReadonlyArray<{ name: string; line: string; targetId: string }>;
  /** "Panel by panel" - each panel's own help (the words behind its "?"), in page order, with the fine print open. Optional. */
  panels?: readonly { title: string; help: PanelHelp }[];
  /** A last line under the sections (a page reached by link only), given the drawer's close so a link can close it before it navigates. Optional. */
  also?: (close: () => void) => React.ReactNode;
}

export interface HelpDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  /** The question the page answers (pageMeta.ts), under the title; "Help" when there is none. */
  question?: string;
  content: HelpContent;
  /** The page's full guide in Help (/help/<article>); shown as a link at the foot when the drawer is inside the app's router. */
  guidePath?: string;
}

/** "Read the full guide": the drawer closes and Help opens on the page's article. */
function GuideLink({ path, onClose }: { path: string; onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => { onClose(); navigate(path); }}
      className="inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-primary underline underline-offset-2 hover:text-primary/80 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded-sm"
      data-testid="help-full-guide"
    >
      Read the full guide in Help
      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

function HelpSection({
  icon,
  heading,
  children,
}: {
  icon: React.ReactNode;
  heading: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <div className="flex items-center gap-2 mb-3 pb-2 border-b border-border/50">
        {icon}
        <TinyLabel>{heading}</TinyLabel>
      </div>
      {children}
    </section>
  );
}

function BulletList({ items, tone }: { items: string[]; tone: 'muted' | 'warning' }) {
  return (
    <ul className="space-y-1.5 ml-1">
      {items.map((item, index) => (
        <li
          key={index}
          className="text-sm leading-relaxed flex items-start gap-2 text-foreground"
        >
          <span
            className={`mt-1.5 w-1.5 h-1.5 rounded-full flex-shrink-0 ${
              tone === 'warning' ? 'bg-warning' : 'bg-muted-foreground'
            }`}
          />
          {item}
        </li>
      ))}
    </ul>
  );
}

export function HelpDrawer({ isOpen, onClose, title, question, content, guidePath }: HelpDrawerProps) {
  const inRouter = useInRouterContext();
  return (
    <GlassDrawer
      open={isOpen}
      title={title}
      subtitle={question ?? 'Help'}
      onClose={onClose}
      size="md"
    >
      <HelpSection
        icon={<Eye className="w-4 h-4 text-muted-foreground" aria-hidden="true" />}
        heading="What you're looking at"
      >
        <div className="text-sm leading-relaxed text-foreground">{content.whatYouSee}</div>
      </HelpSection>

      {content.onThisPage && content.onThisPage.length > 0 && (
        <HelpSection
          icon={<ListTree className="w-4 h-4 text-muted-foreground" aria-hidden="true" />}
          heading="On this page"
        >
          <ul className="space-y-1.5 ml-1 text-sm">
            {content.onThisPage.map(section => (
              <li key={section.targetId}>
                <button
                  type="button"
                  className="font-medium text-primary underline-offset-2 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded-sm"
                  onClick={() => {
                    onClose();
                    // After the drawer hands focus back, or its close would scroll the page back to the trigger.
                    setTimeout(() => document.getElementById(section.targetId)?.scrollIntoView({ block: 'start' }), 0);
                  }}
                >
                  {section.name}
                </button>
                <span className="text-foreground"> · {section.line}</span>
              </li>
            ))}
          </ul>
          {content.also?.(onClose)}
        </HelpSection>
      )}

      <HelpSection
        icon={<Cog className="w-4 h-4 text-muted-foreground" aria-hidden="true" />}
        heading="How it works"
      >
        <div className="text-sm leading-relaxed text-foreground">{content.howItWorks}</div>
      </HelpSection>

      {content.panels && content.panels.length > 0 && (
        <HelpSection
          icon={<ListTree className="w-4 h-4 text-muted-foreground" aria-hidden="true" />}
          heading="Panel by panel"
        >
          <div className="space-y-4">
            {content.panels.map(panel => (
              <div key={panel.title}>
                <p className="mb-1 text-sm font-semibold text-foreground">{panel.title}</p>
                <PanelHelpBody help={panel.help} detailsOpen />
              </div>
            ))}
          </div>
        </HelpSection>
      )}

      {content.whatToLookFor.length > 0 && (
        <HelpSection
          icon={<Search className="w-4 h-4 text-muted-foreground" aria-hidden="true" />}
          heading="What to look for"
        >
          <BulletList items={content.whatToLookFor} tone="muted" />
        </HelpSection>
      )}

      {content.watchOutFor.length > 0 && (
        <HelpSection
          icon={<AlertTriangle className="w-4 h-4 text-warning" aria-hidden="true" />}
          heading="Watch out for"
        >
          <BulletList items={content.watchOutFor} tone="warning" />
        </HelpSection>
      )}

      {content.shortcuts && content.shortcuts.length > 0 && (
        <HelpSection
          icon={<Keyboard className="w-4 h-4 text-muted-foreground" aria-hidden="true" />}
          heading="Keyboard shortcuts"
        >
          <dl className="space-y-1.5 ml-1 text-sm">
            {content.shortcuts.map(shortcut => (
              <div key={`${shortcut.keys}:${shortcut.action}`} className="flex items-baseline gap-3">
                <dt className="shrink-0"><kbd className="rounded border border-border bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">{shortcut.keys}</kbd></dt>
                <dd className="text-foreground">{shortcut.action}</dd>
              </div>
            ))}
          </dl>
        </HelpSection>
      )}

      {/* The app's one convention, said once in every help drawer. */}
      <div className="border-t border-border/50 pt-3 flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">{EVIDENCE_FOOTER}</p>
        {guidePath && inRouter && <GuideLink path={guidePath} onClose={onClose} />}
      </div>
    </GlassDrawer>
  );
}

export default HelpDrawer;
