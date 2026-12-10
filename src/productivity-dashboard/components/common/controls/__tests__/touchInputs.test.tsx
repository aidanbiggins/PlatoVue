// Input craft on touch: the keypad a number field asks for, a cleared number
// field that stays empty, sliders a thumb can hold, segmented controls that
// never wrap, and a long picker that does not raise the keyboard over itself.

import fs from 'fs';
import path from 'path';
import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { Field, Input, NumberInput, Segmented, Slider, VERBATIM_INPUT_PROPS, numberInputMode } from '../index';
import { SelectV2 } from '../../SelectV2';

beforeAll(() => {
  (global as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe('number keypad', () => {
  it.each([
    [{ min: 1 }, 'numeric'],
    [{ min: 0, step: 1 }, 'numeric'],
    [{ min: 1.01, step: 'any' }, 'decimal'],
    [{ min: 0, step: 0.5 }, 'decimal'],
    // May go negative: the full keyboard is the only one on iOS with a minus.
    [{ min: -30 }, undefined],
    [{}, undefined],
  ])('%j asks for %s', (props, mode) => {
    expect(numberInputMode((props as any).min, (props as any).step)).toBe(mode);
  });

  it('a kit number field gets the keypad and a Done key unless the caller chooses', () => {
    render(
      <>
        <Input aria-label="Hours" type="number" min={1} />
        <Input aria-label="Ratio" type="number" min={0} step="any" inputMode="text" />
        <Input aria-label="Name" />
      </>,
    );
    expect(screen.getByLabelText('Hours').getAttribute('inputmode')).toBe('numeric');
    expect(screen.getByLabelText('Hours').getAttribute('enterkeyhint')).toBe('done');
    expect(screen.getByLabelText('Ratio').getAttribute('inputmode')).toBe('text');
    expect(screen.getByLabelText('Name').getAttribute('inputmode')).toBeNull();
  });

  it('verbatim props stop the keyboard capitalising and correcting', () => {
    render(<Input aria-label="Key" {...VERBATIM_INPUT_PROPS} />);
    const field = screen.getByLabelText('Key');
    expect(field.getAttribute('autocapitalize')).toBe('off');
    expect(field.getAttribute('autocorrect')).toBe('off');
    expect(field.getAttribute('spellcheck')).toBe('false');
  });
});

describe('NumberInput', () => {
  function Harness({ initial = 72, clamp }: { initial?: number; clamp?: boolean }) {
    const [value, setValue] = useState(initial);
    return (
      <>
        <NumberInput aria-label="Hours" min={1} max={720} value={value} onValueChange={setValue} clamp={clamp} />
        <output data-testid="value">{value}</output>
      </>
    );
  }
  const field = () => screen.getByLabelText('Hours') as HTMLInputElement;
  const value = () => screen.getByTestId('value').textContent;

  it('stays empty when cleared, so typing 36 gives 36, not 036', () => {
    render(<Harness />);
    fireEvent.change(field(), { target: { value: '' } });
    expect(field().value).toBe('');
    expect(value()).toBe('72');
    fireEvent.change(field(), { target: { value: '3' } });
    fireEvent.change(field(), { target: { value: '36' } });
    expect(field().value).toBe('36');
    expect(value()).toBe('36');
  });

  it('puts the last value back when left empty', () => {
    render(<Harness />);
    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.blur(field());
    expect(field().value).toBe('72');
    expect(value()).toBe('72');
  });

  it('holds an out-of-range entry while typing and pulls it to the limit on blur', () => {
    render(<Harness />);
    fireEvent.change(field(), { target: { value: '900' } });
    expect(field().value).toBe('900');
    expect(value()).toBe('72');
    fireEvent.blur(field());
    expect(field().value).toBe('720');
    expect(value()).toBe('720');
  });

  it('with clamp off, passes every number on for the form to explain', () => {
    render(<Harness clamp={false} />);
    fireEvent.change(field(), { target: { value: '0' } });
    fireEvent.blur(field());
    expect(field().value).toBe('0');
    expect(value()).toBe('0');
  });

  it('takes a new value from outside', () => {
    const { rerender } = render(<NumberInput aria-label="Hours" min={1} value={5} onValueChange={() => {}} />);
    rerender(<NumberInput aria-label="Hours" min={1} value={9} onValueChange={() => {}} />);
    expect(field().value).toBe('9');
  });
});

describe('Slider', () => {
  it('fills from the left end up to the value', () => {
    render(<Slider aria-label="Temperature" min={0} max={1} step={0.1} value={0.7} onChange={() => {}} />);
    const slider = screen.getByRole('slider', { name: 'Temperature' }) as HTMLInputElement;
    expect(slider.className).toContain('range-input');
    expect(slider.style.getPropertyValue('--range-from')).toBe('0%');
    expect(slider.style.getPropertyValue('--range-to')).toBe('70%');
  });

  it('fills a lever between its origin and the value, either side of zero', () => {
    render(<Slider aria-label="Lever" min={-30} max={30} origin={0} value={-15} onChange={() => {}} />);
    const slider = screen.getByRole('slider', { name: 'Lever' });
    expect(slider.style.getPropertyValue('--range-from')).toBe('25%');
    expect(slider.style.getPropertyValue('--range-to')).toBe('50%');
  });
});

describe('Segmented never wraps', () => {
  const options = [
    { value: 'overview', label: 'Overview' },
    { value: 'pipeline', label: 'Pipeline' },
    { value: 'openings', label: 'Openings' },
    { value: 'data', label: 'Data & postings' },
  ];

  it('keeps one row and scrolls with a fading edge, whatever the caller passes', () => {
    render(<Segmented options={options} value="data" onChange={() => {}} ariaLabel="Sections" className="flex-wrap" />);
    const track = screen.getByRole('group', { name: 'Sections' });
    expect(track.className).toContain('flex-nowrap');
    expect(track.className).not.toMatch(/(^|\s)flex-wrap(\s|$)/);
    expect(track.className).toContain('overflow-x-auto');
    expect(track.className).toContain('scroll-fade-x');
  });

  it('options keep their label width and are a thumb wide on a phone', () => {
    render(<Segmented options={[{ value: '4', label: '4' }, { value: '8', label: '8' }]} value="4" onChange={() => {}} ariaLabel="Weeks" />);
    const option = screen.getByRole('button', { name: '4' });
    expect(option.className).toContain('shrink-0');
    expect(option.className).toContain('basis-11');
    expect(option.className).toContain('md:basis-auto');
  });
});

describe('SelectV2 on touch', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ value: `f${i}`, label: `Family ${i}`, hint: `${i} open reqs in the product organization` }));
  const ORIGINAL_WIDTH = window.innerWidth;
  const ORIGINAL_MATCH = window.matchMedia;
  afterEach(() => {
    (window as any).innerWidth = ORIGINAL_WIDTH;
    (window as any).matchMedia = ORIGINAL_MATCH;
    act(() => { window.dispatchEvent(new Event('resize')); });
  });

  it('on a phone opens a sheet titled by its label, without raising the keyboard', () => {
    (window as any).innerWidth = 390;
    const onChange = jest.fn();
    render(
      <>
        <span id="fam-label">Job family</span>
        <SelectV2 id="fam" labelledBy="fam-label" value="f1" onChange={onChange} options={many} />
      </>,
    );
    fireEvent.click(screen.getByRole('combobox'));
    const sheet = screen.getByRole('dialog');
    expect(sheet.textContent).toContain('Job family');
    expect(screen.queryByTestId('selectv2-menu')).toBeNull();
    const search = screen.getByRole('textbox', { name: 'Filter options' });
    expect(document.activeElement).not.toBe(search);
    // Hints wrap to two lines instead of being cut off.
    const option = screen.getByRole('option', { name: /Family 3/ });
    expect(option.querySelector('.line-clamp-2')).not.toBeNull();
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith('f3');
  });

  it('a sheet takes its title from a <label for>, and an option answers Enter', () => {
    (window as any).innerWidth = 390;
    const onChange = jest.fn();
    render(
      <>
        <label htmlFor="lvl">Level</label>
        <SelectV2 id="lvl" value="f1" onChange={onChange} options={many.slice(0, 4)} />
      </>,
    );
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByRole('dialog', { name: 'Level' })).toBeTruthy();
    const option = screen.getByRole('option', { name: /Family 2/ });
    expect(option.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(option, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('f2');
  });

  it('a required field titles its sheet without the asterisk', () => {
    (window as any).innerWidth = 390;
    render(
      <Field label="Job family" htmlFor="jf" required>
        <SelectV2 id="jf" value="f1" onChange={() => {}} options={many} />
      </Field>,
    );
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByRole('dialog', { name: 'Job family' })).toBeTruthy();
  });

  it('in the sheet only the list scrolls, so the filter box stays pinned above it', () => {
    (window as any).innerWidth = 390;
    render(<SelectV2 id="fam" value="f1" onChange={() => {}} options={many} />);
    fireEvent.click(screen.getByRole('combobox'));
    const list = screen.getByRole('listbox');
    const search = screen.getByRole('textbox', { name: 'Filter options' });
    expect(list.contains(search)).toBe(false);
    expect(list.className).toMatch(/\bflex-1\b/);
    expect(list.className).toMatch(/\boverflow-y-auto\b/);
    // The sheet body itself does not scroll (the list does).
    const body = screen.getByTestId('selectv2-sheet').parentElement as HTMLElement;
    expect(body.className).toMatch(/\boverflow-hidden\b/);
    expect(body.className).not.toMatch(/\boverflow-auto\b/);
  });

  it('on a touch screen wide enough for the popover, the filter box waits for a tap', () => {
    (window as any).matchMedia = (query: string) => ({
      matches: query === '(pointer: coarse)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    render(<SelectV2 id="fam" value="f1" onChange={() => {}} options={many} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByTestId('selectv2-menu')).toBeTruthy();
    expect(document.activeElement).not.toBe(screen.getByRole('textbox', { name: 'Filter options' }));
  });

  it('with a mouse the filter box still takes focus on open', () => {
    render(<SelectV2 id="fam" value="f1" onChange={() => {}} options={many} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Filter options' }));
  });
});

describe('touch fields are 16px (index.css)', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../../../../index.css'), 'utf8');

  it('holds every keyboard field at 16px under a coarse pointer', () => {
    const block = css.slice(css.indexOf('TOUCH FIELDS: 16px TEXT'));
    expect(block).toMatch(/@media \(pointer: coarse\) \{\s*input:not\(\[type="checkbox"\]\)/);
    expect(block).toMatch(/select,\s*textarea \{\s*font-size: 16px !important;/);
  });

  it('gives the shared slider a 44px band and a 28px thumb under a finger', () => {
    const block = css.slice(css.indexOf('RANGE INPUT (shared slider'));
    expect(block).toMatch(/@media \(pointer: coarse\) \{\s*\.range-input \{\s*height: 44px;/);
    expect(block).toMatch(/width: 28px;\s*height: 28px;/);
  });
});
