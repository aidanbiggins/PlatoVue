/**
 * ViewSwitch — a view switch that still fits on a phone.
 *
 * From `md` up it is exactly `Segmented`, every prop passed through. Below
 * 768px a track of five views, or of three long names, scrolls sideways at
 * 360px and hides the views past its edge, so the phone form depends on the
 * options:
 *
 *   - three or fewer options, every label 12 characters or shorter: the same
 *     `Segmented`, filled to the row's width;
 *   - anything else: a `Select` with the same value, options and labels,
 *     named by `label` (it also titles the phone sheet the list opens in).
 *
 *   <ViewSwitch
 *     ariaLabel="Interviewers view"
 *     label="View"
 *     value={view}
 *     onChange={setView}
 *     options={[{ value: 'load', label: 'Load' }, …]}
 *   />
 *
 * `phoneAs` overrides the rule when a caller knows better (labels that fit
 * at 360px despite the count, or a switch that must stay one tap).
 */

import React, { useId } from 'react';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { Segmented } from './Segmented';
import type { SegmentedProps } from './Segmented';
import { Select } from './Select';

/** The most options, and the longest label, a filled track holds at 360px. */
const PHONE_TRACK_MAX_OPTIONS = 3;
const PHONE_TRACK_MAX_LABEL = 12;

export interface ViewSwitchProps<T extends string> extends SegmentedProps<T> {
  /**
   * Names the switch when a phone shows it as a picker: the picker's
   * accessible name and the title of its sheet. Default `ariaLabel`.
   */
  label?: string;
  /** The phone form, decided from the options unless set. */
  phoneAs?: 'segmented' | 'select';
}

/** Whether a phone can show these options side by side, filled, at 360px. */
function fitsPhoneTrack(options: Array<{ label: string }>): boolean {
  return options.length <= PHONE_TRACK_MAX_OPTIONS
    && options.every(option => option.label.length <= PHONE_TRACK_MAX_LABEL);
}

export function ViewSwitch<T extends string>({ label, phoneAs, ...segmented }: ViewSwitchProps<T>) {
  const isMobile = useIsMobile();
  const id = useId();
  if (!isMobile) return <Segmented {...segmented} />;

  const asSelect = phoneAs ? phoneAs === 'select' : !fitsPhoneTrack(segmented.options);
  if (!asSelect) return <Segmented {...segmented} fill />;

  const { options, value, onChange, ariaLabel } = segmented;
  return (
    <div className="w-full">
      <span id={`${id}-label`} className="sr-only">{label ?? ariaLabel}</span>
      <Select
        id={`${id}-select`}
        labelledBy={`${id}-label`}
        value={value}
        onChange={next => onChange(next as T)}
        options={options.map(option => ({ value: option.value, label: option.label, disabled: option.disabled }))}
        className="w-full"
      />
    </div>
  );
}

export default ViewSwitch;
