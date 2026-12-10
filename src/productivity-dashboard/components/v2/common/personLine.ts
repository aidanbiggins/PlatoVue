/**
 * The mark on a person's name that the reporting-line card reads
 * (ReportingLineHover). Kept apart from the layer so a name can carry it
 * without loading the dashboard.
 */
import React, { createContext, useContext } from 'react';

export const PERSON_LINE_ATTR = 'data-person-line';

export type PersonLineProps = { [PERSON_LINE_ATTR]?: string };

export interface ReportingLinesContext {
  /** The accounts with this exact (unmasked) name; empty when none. */
  idsForName: (name: string) => string[];
}

/** Provided by ReportingLineLayer around the app shell; null elsewhere. */
export const ReportingLinesOn = createContext<ReportingLinesContext | null>(null);

/** Whether names here show a reporting line (inside the app shell's layer). */
export function useReportingLinesOn(): boolean {
  return !!useContext(ReportingLinesOn);
}

/** The marker for a person's name: their account id, or several ids for one person shown once. Empty when `on` is false. */
export function personLineProps(id: string | string[] | null | undefined, on: boolean): PersonLineProps {
  if (!on) return {};
  const ids = (Array.isArray(id) ? id : [id]).filter((value): value is string => !!value && !!value.trim());
  return ids.length ? { [PERSON_LINE_ATTR]: ids.join(' ') } : {};
}

/** The marker for a person's name, when this name is inside the layer. */
export function usePersonLine(id: string | string[] | null | undefined): PersonLineProps {
  return personLineProps(id, useReportingLinesOn());
}

/**
 * The marker for a name a page knows only as text (an evidence row, a list of
 * interviewers): the accounts with that exact name. Only ids reach the page,
 * never the name, so masking holds. Pass the unmasked name.
 */
export function usePersonLineByName(name: string | null | undefined): PersonLineProps {
  const context = useContext(ReportingLinesOn);
  return context && name ? personLineProps(context.idsForName(name), true) : {};
}

/** A name a page knows only as text, marked for the reporting-line card. `children` is what shows (masked). */
export function PersonNameText({ name, children, className }: { name: string | null | undefined; children: React.ReactNode; className?: string }) {
  const line = usePersonLineByName(name);
  return line[PERSON_LINE_ATTR] || className ? React.createElement('span', { className, ...line }, children) : React.createElement(React.Fragment, null, children);
}
