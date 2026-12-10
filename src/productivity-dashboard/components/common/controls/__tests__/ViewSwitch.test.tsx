/**
 * ViewSwitch: exactly Segmented from md up; on a phone a filled Segmented
 * when three or fewer short options fit, else a Select with the same values.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Segmented, ViewSwitch } from '../index';

jest.mock('../../../../hooks/useIsMobile', () => ({
  __esModule: true,
  useIsMobile: jest.fn(),
  default: jest.fn(),
}));

function setMobile(value: boolean) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  const mod = require('../../../../hooks/useIsMobile');
  mod.useIsMobile.mockReturnValue(value);
  mod.default.mockReturnValue(value);
}

const SHORT = [
  { value: 'load', label: 'Load' },
  { value: 'quality', label: 'Quality' },
  { value: 'reschedules', label: 'Reschedules' },
];
const MANY = [
  ...SHORT,
  { value: 'chase', label: 'Chase list' },
  { value: 'calendar', label: 'Calendar', disabled: true },
];

beforeAll(() => {
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

describe('ViewSwitch from md up', () => {
  beforeEach(() => setMobile(false));

  it('renders exactly the Segmented it replaces, whatever the phone rule says', () => {
    for (const options of [SHORT, MANY]) {
      const props = { ariaLabel: 'Interviewers view', options, value: 'load', onChange: jest.fn(), className: 'w-full md:w-auto' };
      const segmented = render(<Segmented {...props} />).container.innerHTML;
      const viewSwitch = render(<ViewSwitch {...props} label="View" phoneAs="select" />).container.innerHTML;
      expect(viewSwitch).toBe(segmented);
    }
  });
});

describe('ViewSwitch on a phone', () => {
  beforeEach(() => setMobile(true));

  it('fills the row with a Segmented when three or fewer options of 12 characters or fewer fit', () => {
    const onChange = jest.fn();
    render(<ViewSwitch ariaLabel="Interviewers view" options={SHORT} value="load" onChange={onChange} />);
    const group = screen.getByRole('group', { name: 'Interviewers view' });
    expect(group.className).toContain('w-full');
    const quality = within(group).getByRole('button', { name: 'Quality' });
    expect(quality.className).toContain('flex-1');
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(quality);
    expect(onChange).toHaveBeenCalledWith('quality');
  });

  it('turns into a Select named by its label when there are more than three options', () => {
    const onChange = jest.fn();
    render(<ViewSwitch ariaLabel="Interviewers view" label="View" options={MANY} value="quality" onChange={onChange} />);
    expect(screen.queryByRole('group')).toBeNull();
    const picker = screen.getByRole('combobox', { name: 'View' });
    expect(picker.textContent).toContain('Quality');
    expect(picker.className).toContain('min-h-[44px]');
    fireEvent.click(picker);
    const options = screen.getAllByRole('option');
    expect(options.map(option => option.textContent)).toEqual(MANY.map(option => option.label));
    expect(options[4].getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('option', { name: 'Chase list' }));
    expect(onChange).toHaveBeenCalledWith('chase');
  });

  it('turns into a Select when a label is longer than 12 characters, named by ariaLabel without a label', () => {
    render(
      <ViewSwitch
        ariaLabel="Hiring managers view"
        options={[{ value: 'managers', label: 'Hiring managers' }, { value: 'friction', label: 'HM friction' }]}
        value="managers"
        onChange={jest.fn()}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Hiring managers view' }).textContent).toContain('Hiring managers');
  });

  it('follows phoneAs over the rule', () => {
    const { unmount } = render(<ViewSwitch ariaLabel="Scale" options={SHORT} value="load" onChange={jest.fn()} phoneAs="select" />);
    expect(screen.getByRole('combobox', { name: 'Scale' })).toBeTruthy();
    unmount();
    render(<ViewSwitch ariaLabel="Scale" options={MANY} value="load" onChange={jest.fn()} phoneAs="segmented" />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('group', { name: 'Scale' }).className).toContain('w-full');
  });
});
