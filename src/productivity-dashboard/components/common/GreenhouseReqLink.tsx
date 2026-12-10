/**
 * GreenhouseReqLink — a requisition, with the way back into the ATS.
 *
 * A req row states a problem ("30+ days inactive") that can only be fixed in
 * Greenhouse, so the row carries the link to the job dashboard, exactly as a
 * candidate row carries the link to its application: the label the screen
 * already prints, plus one external-link icon with a 44px hit area.
 *
 * The link only appears for Greenhouse-synced requisitions (`gh-job-<id>`).
 * CSV and demo requisitions print the label alone rather than a guessed URL.
 */

import React from 'react';
import { ExternalLink } from 'lucide-react';

import { greenhouseJobUrl } from '../../services/atsLinks';

interface GreenhouseReqLinkProps {
  /** Internal requisition key — `gh-job-<jobId>` for Greenhouse tenants. */
  reqId: string;
  /** The company's own number ("JR900005"), when the ATS supplied one. */
  reqNumber?: string | null;
  /** What the row prints. Defaults to the req number, else the internal key. */
  label?: string;
  /** Wrapper classes; the label keeps the caller's own type styles. */
  className?: string;
  /** Hover text in place of the label (e.g. the internal id behind "No req number"). */
  title?: string;
}

export function GreenhouseReqLink({ reqId, reqNumber, label, className, title }: GreenhouseReqLinkProps) {
  const name = (reqNumber ?? '').trim() || reqId;
  const text = label ?? name;
  const url = greenhouseJobUrl({ req_id: reqId });

  // One line: the label is the link, with a small mark after it (the same
  // shape as the candidate link, so a table reads the same in every column).
  // Without a link the label stays inline, so a caller's " · Legal" after it
  // sits on the same line instead of dropping under the number.
  if (!url) return <span className={`inline-block max-w-full truncate align-bottom ${className ?? ''}`} title={title ?? text}>{text}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open ${name} in Greenhouse`}
      title={`${title ?? text} · open in Greenhouse`}
      // The row itself is usually clickable; opening the ATS is not that click.
      onClick={(event) => event.stopPropagation()}
      className={`inline-flex max-w-full items-center gap-1 min-h-[44px] -my-2 whitespace-nowrap text-foreground hover:text-primary hover:underline underline-offset-2 transition-colors ${className ?? ''}`}
    >
      <span className="truncate">{text}</span>
      <ExternalLink className="w-3.5 h-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </a>
  );
}

export default GreenhouseReqLink;
