/**
 * The Settings frame's building blocks. Every settings page is made of the
 * same three parts, so fourteen pages read as one product rather than
 * fourteen forms:
 *
 *   SettingsSection  a card whose header is a title and one muted line on the
 *                    left, optional actions on the right, over a divider.
 *   SettingsRow      one form row: the label and its hint in a left column,
 *                    the control on the right (stacked on a phone). This is
 *                    Untitled UI's settings layout; a short form then looks
 *                    deliberate at any width instead of stranded.
 *   SettingsSaveBar  the one save pattern. It appears only when something is
 *                    unsaved, sticks to the bottom of the screen while its form
 *                    is in view, offers Discard, and when Save cannot run it
 *                    says why instead of showing a dead button.
 *
 * One save pattern, applied everywhere:
 *   - A switch applies at once. It is a SettingsSwitchRow (or a Toggle in a
 *     row of its own) and says what happened after it saves.
 *   - Every typed or picked value (a name, a time zone, a number, a mapping)
 *     is a draft until it goes through SettingsSaveBar, with a `subject` so
 *     the bar says what is unsaved. No inline Save button beside a field and
 *     no local "Saved" or error text: the bar owns both.
 *
 * `QUIET_DISABLED` is the designed disabled state for a primary button that
 * sits outside the save bar (an inline "Send invite", an "Import"): a grey
 * fill, not the brand gradient faded to half strength, which reads as a
 * broken or warning button.
 */

import React, { useId } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { AlertCircle, AlertTriangle, Check } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { Button, Toggle } from '../common/controls';
import { PanelTitle } from './HeadingsV2';
import { InAppLink } from './common/InAppLink';
import { PageMoreMenu, type PageMoreItem } from './common/PageMoreMenu';
import { useIsMobile } from '../../hooks/useIsMobile';

export const QUIET_DISABLED =
  'disabled:bg-none disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none disabled:opacity-100';

export interface SettingsSectionProps {
  title: React.ReactNode;
  /** One line under the title: what this section controls. */
  description?: React.ReactNode;
  /** Controls on the right of the header (a secondary action, a status badge). */
  actions?: React.ReactNode;
  /**
   * On a phone (below 768px) the section's occasional tools (Reset to
   * defaults, Replace credential) sit in one ⋯ menu on its title row instead
   * of a row of buttons above its content. Wider screens ignore them.
   */
  moreItems?: readonly PageMoreItem[];
  /** On a phone, shown in place of `actions` (null shows none). Leave out to keep `actions`. */
  phoneActions?: React.ReactNode;
  /**
   * On a phone, one control on the title row at its right end: the View
   * button of a list that lives in this section (its state line goes first
   * in the section's body). The description then takes the full width under
   * that row. Wider screens ignore it.
   */
  phoneTitleAction?: React.ReactNode;
  children?: React.ReactNode;
  /** Id for the heading; the section is labelled by it. */
  headingId?: string;
  /** `danger` titles the section in the destructive tone (Danger zone). */
  tone?: 'default' | 'danger';
  className?: string;
  'data-testid'?: string;
}

export function SettingsSection({
  title,
  description,
  actions: wideActions,
  moreItems,
  phoneActions,
  phoneTitleAction,
  children,
  headingId,
  tone = 'default',
  className,
  'data-testid': testId,
}: SettingsSectionProps) {
  const autoId = useId();
  const id = headingId ?? `${autoId}-title`;
  const hasBody = children !== undefined && children !== null && children !== false;
  const phone = useIsMobile();
  const actions = phone && phoneActions !== undefined ? phoneActions : wideActions;
  const more = moreItems && moreItems.length > 0;
  // A phone's own header whenever the card gave one (a ⋯ or phone actions):
  // stacked at every phone width, so a full-width action never sits beside
  // the title between 640 and 767px.
  const phoneHeader = phone && (more || phoneActions !== undefined || phoneTitleAction !== undefined);
  const titleRowAction = phone && phoneTitleAction !== undefined && phoneTitleAction !== null && phoneTitleAction !== false;
  const heading = (
    <div className="min-w-0 space-y-1">
      <PanelTitle id={id} className={tone === 'danger' ? 'text-destructive' : undefined}>{title}</PanelTitle>
      {description ? <p className="max-w-2xl text-sm text-muted-foreground">{description}</p> : null}
    </div>
  );
  return (
    <section aria-labelledby={id} data-testid={testId} className={cn('glass-panel p-4 md:p-6', className)}>
      {phoneHeader ? (
        // A phone: the ⋯ sits beside the title, and what stays visible
        // (the main action, a status) is the one row under it.
        <div className={cn('flex flex-col gap-3', hasBody && 'mb-5 border-b border-border/60 pb-5')}>
          {titleRowAction ? (
            // The title row is the list's control row: the title (it may
            // wrap) and the control at the right end; the description has
            // the full width under it.
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <PanelTitle id={id} className={cn('min-w-0', tone === 'danger' && 'text-destructive')}>{title}</PanelTitle>
                <div className="flex shrink-0 items-center gap-1">
                  {phoneTitleAction}
                  {more ? <PageMoreMenu items={moreItems} label={typeof title === 'string' ? `More for ${title}` : undefined} /> : null}
                </div>
              </div>
              {description ? <p className="max-w-2xl text-sm text-muted-foreground">{description}</p> : null}
            </div>
          ) : (
            <div className="flex items-start justify-between gap-2">
              {heading}
              {more ? <PageMoreMenu items={moreItems} label={typeof title === 'string' ? `More for ${title}` : undefined} /> : null}
            </div>
          )}
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : (
        <div
          className={cn(
            'flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between',
            hasBody && 'mb-5 border-b border-border/60 pb-5',
          )}
        >
          {heading}
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      )}
      {children}
    </section>
  );
}

export interface SettingsCount {
  value: number;
  /** The noun under the number ("auto-matched"). */
  label: string;
  /** What the count is: read after it by a screen reader (the tile's help sentence). */
  helpText?: string;
  /**
   * Why the count opens no rows. A count row is not a button, so the reason is
   * declared here, as `noEvidence` is on a tile (never shown).
   */
  noEvidence: string;
}

/**
 * Configuration counts on a phone: one row of three even columns, the number
 * over its noun, instead of a tile each (Stage mapping's counts read the
 * same way). For counts with no rows behind them; counts that open their
 * rows stay buttons.
 */
export function SettingsCountRow({ items, className }: { items: readonly SettingsCount[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-3 gap-2', className)}>
      {items.map(item => (
        // The noun comes first for a screen reader ("Skipped, 1"); the number shows on top.
        <div key={item.label} className="flex min-w-0 flex-col-reverse justify-end">
          <dt className="text-sm text-muted-foreground">{item.label}</dt>
          <dd className="text-base font-semibold tabular-nums text-foreground">
            {item.value.toLocaleString()}
            {item.helpText ? <span className="sr-only">. {item.helpText}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface SettingsRowProps {
  label: React.ReactNode;
  /** One or two sentences under the label. */
  hint?: React.ReactNode;
  /** The control's id: the label becomes a real <label for>. */
  htmlFor?: string;
  /** Id for the label text, for a control labelled by `aria-labelledby`. */
  labelId?: string;
  children: React.ReactNode;
  className?: string;
}

/** Rows go in a `divide-y divide-border/60` list; the first and last drop their outer padding. */
export function SettingsRow({ label, hint, htmlFor, labelId, children, className }: SettingsRowProps) {
  const labelClass = 'text-sm font-medium text-foreground';
  return (
    <div
      className={cn(
        'grid gap-3 py-5 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] lg:gap-8',
        className,
      )}
    >
      <div className="min-w-0">
        {htmlFor ? (
          <label htmlFor={htmlFor} id={labelId} className={labelClass}>{label}</label>
        ) : (
          <p id={labelId} className={labelClass}>{label}</p>
        )}
        {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * A link from one settings page to another, in the sentence that points at
 * it. Written with the path the nav shows ("Settings › Interview steps"). Out
 * of a router (a test, a print view) it is the same words without the link.
 */
export function SettingsLink({ to, children }: { to: string; children: React.ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <SettingsLinkInRouter to={to}>{children}</SettingsLinkInRouter> : <>{children}</>;
}

function SettingsLinkInRouter({ to, children }: { to: string; children: React.ReactNode }) {
  const navigate = useNavigate();
  return <InAppLink tone="primary" onClick={() => navigate(to)}>{children}</InAppLink>;
}

export interface SettingsSwitchRowProps {
  label: React.ReactNode;
  /** One or two sentences under the label. */
  hint?: React.ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** What the switch does, for a screen reader, when the label is not plain text. */
  ariaLabel?: string;
  /** A status line under the hint (saved, failed, why the switch is locked). */
  children?: React.ReactNode;
  className?: string;
}

/**
 * A switch row: the label and its hint in one column, the switch at the top
 * right. The text column stops at max-w-2xl so a long hint never runs under
 * the switch on a wide screen, and the switch stays at the edge on a phone.
 */
export function SettingsSwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
  ariaLabel,
  children,
  className,
}: SettingsSwitchRowProps) {
  const labelId = useId();
  return (
    <div className={cn('flex items-start justify-between gap-4 py-5 first:pt-0 last:pb-0', className)}>
      <div className="min-w-0 max-w-2xl flex-1">
        <p id={labelId} className="text-sm font-medium text-foreground">{label}</p>
        {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
        {children}
      </div>
      <Toggle
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        {...(ariaLabel ? { 'aria-label': ariaLabel } : { 'aria-labelledby': labelId })}
      />
    </div>
  );
}

export interface SettingsSaveBarProps {
  /** Something differs from what is saved. The bar is hidden otherwise. */
  dirty: boolean;
  onSave: () => void;
  /** Put the form back to what is saved. Omit when there is nothing to revert to. */
  onDiscard?: () => void;
  saving?: boolean;
  /** Why Save cannot run yet. Shown in place of "Unsaved changes"; disables Save. */
  blockedReason?: string | null;
  /** The last save failed: said in the bar, and Save stays available to retry. */
  error?: string | null;
  /** The last save succeeded: said once the bar has gone. */
  savedMessage?: string | null;
  /** What is unsaved, when a page has more than one form ("investigation thresholds"). */
  subject?: string;
  saveLabel?: string;
  className?: string;
}

export function SettingsSaveBar({
  dirty,
  onSave,
  onDiscard,
  saving = false,
  blockedReason,
  error,
  savedMessage,
  subject,
  saveLabel = 'Save changes',
  className,
}: SettingsSaveBarProps) {
  if (!dirty) {
    return savedMessage ? (
      <p role="status" className={cn('flex items-center gap-2 text-sm text-success', className)}>
        <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
        {savedMessage}
      </p>
    ) : null;
  }
  const status = error ? (
    <p role="alert" className="flex min-w-0 items-start gap-2 text-sm text-foreground">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
      <span className="min-w-0">{error}</span>
    </p>
  ) : blockedReason ? (
    <p role="alert" className="flex min-w-0 items-start gap-2 text-sm text-foreground">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0">{blockedReason}</span>
    </p>
  ) : (
    <p className="flex min-w-0 items-center gap-2 text-sm text-foreground">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warning" />
      {subject ? `Unsaved changes to ${subject}` : 'Unsaved changes'}
    </p>
  );
  return (
    <div
      role="region"
      aria-label={subject ? `Unsaved changes to ${subject}` : 'Unsaved changes'}
      className={cn(
        'sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 md:bottom-4',
        className,
      )}
    >
      {/* An opaque, raised surface: the bar floats over the form it saves. */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-lg sm:flex-row sm:items-center sm:justify-between">
        {status}
        {/* One row even on a phone: the bar sits over the tab bar and must stay short. */}
        <div className="flex shrink-0 items-center gap-2">
          {onDiscard && (
            <Button variant="ghost" onClick={onDiscard} disabled={saving} className="flex-1 sm:flex-none">
              Discard
            </Button>
          )}
          <Button
            variant="primary"
            onClick={onSave}
            loading={saving}
            disabled={!!blockedReason}
            // Blocked: the designed grey. Saving: full strength with its spinner.
            className={cn('flex-1 sm:flex-none', blockedReason ? QUIET_DISABLED : 'disabled:opacity-100')}
          >
            {saving ? 'Saving…' : saveLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
