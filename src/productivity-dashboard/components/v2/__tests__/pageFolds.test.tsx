import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { foldLanding, foldPageOf, foldViewIds, openFoldViews } from '../pageFolds';
import { RouteFoldedViews, RouteFoldPicker } from '../FoldedViews';

let mockIsMobile = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockIsMobile }));

describe('page folds (Bottlenecks with Velocity and Quality; Recruiter with Productivity and Character sheets)', () => {
  it('maps a view to its page and a page to its views', () => {
    expect(foldPageOf('diagnose:velocity')).toBe('diagnose:bottlenecks');
    expect(foldPageOf('diagnose:activity')).toBe('diagnose:recruiter');
    expect(foldPageOf('diagnose:offers')).toBe('diagnose:offers');
    expect(foldViewIds('diagnose:bottlenecks')).toEqual(['diagnose:bottlenecks', 'diagnose:velocity', 'diagnose:quality']);
    expect(foldViewIds('diagnose:offers')).toEqual(['diagnose:offers']);
  });

  it('lists and lands on only the views a person may open', () => {
    const canOpen = (id: string) => id !== 'diagnose:recruiter' && id !== 'diagnose:character-sheets';
    expect(openFoldViews('diagnose:character-sheets', canOpen).map(v => v.navId)).toEqual(['diagnose:activity']);
    expect(foldLanding('diagnose:recruiter', canOpen)).toBe('diagnose:activity');
    expect(foldLanding('diagnose:recruiter', () => false)).toBeNull();
  });
});

describe('RouteFoldedViews', () => {
  const VIEWS = [{ value: 'bottlenecks', label: 'Bottlenecks' }, { value: 'velocity', label: 'Velocity' }];
  afterEach(() => { mockIsMobile = false; });

  it('draws the switch above the view on a wide screen and calls back with the view picked', () => {
    const onChange = jest.fn();
    render(<RouteFoldedViews ariaLabel="Bottlenecks view" views={VIEWS} view="bottlenecks" onChange={onChange}><RouteFoldPicker /><p>page</p></RouteFoldedViews>);
    expect(screen.getByRole('button', { name: 'Bottlenecks' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Velocity' }));
    expect(onChange).toHaveBeenCalledWith('velocity');
    // The picker is the phone's: one switch on a wide screen.
    expect(screen.getAllByRole('group', { name: 'Bottlenecks view' })).toHaveLength(1);
  });

  it('hands the switch to the header on a phone', () => {
    mockIsMobile = true;
    const onChange = jest.fn();
    const { container } = render(<RouteFoldedViews ariaLabel="Bottlenecks view" views={VIEWS} view="velocity" onChange={onChange}><p>page</p></RouteFoldedViews>);
    expect(container.textContent).toBe('page');
  });

  it('draws no switch for one view', () => {
    render(<RouteFoldedViews ariaLabel="Bottlenecks view" views={VIEWS.slice(0, 1)} view="bottlenecks" onChange={jest.fn()}><RouteFoldPicker /><p>page</p></RouteFoldedViews>);
    expect(screen.queryByRole('button', { name: 'Bottlenecks' })).toBeNull();
  });
});
