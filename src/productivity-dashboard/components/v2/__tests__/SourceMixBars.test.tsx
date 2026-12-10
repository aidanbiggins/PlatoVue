import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SourceMixBars } from '../SourceMixBars';
import { getSourceColor } from '../../../chartColors';

it('illustrates source counts on a shared linear scale with their share of the full cohort', () => {
  const { container } = render(<SourceMixBars sources={[{ name: 'Referral', count: 8 }, { name: 'Sourced', count: 2 }, { name: 'Unknown', count: 6 }]} total={16} />);
  const referral = container.querySelector('[data-source-bar="Referral"]') as HTMLElement;
  const sourced = container.querySelector('[data-source-bar="Sourced"]') as HTMLElement;
  expect(referral.style.width).toBe('100%');
  expect(sourced.style.width).toBe('25%');
  expect(screen.getByText('50.0%')).not.toBeNull();
  expect(screen.getByText('12.5%')).not.toBeNull();
  expect(referral.style.backgroundColor).toBe('rgb(34, 197, 94)');
  expect(getSourceColor('Referral')).toBe('#22c55e');
});

it('retains the same scale and denominator when sources are paginated', () => {
  const { container } = render(<SourceMixBars sources={[{ name: 'Agency', count: 2 }]} total={20} maximum={10} />);
  expect((container.querySelector('[data-source-bar]') as HTMLElement).style.width).toBe('20%');
  expect(screen.getByText('10.0%')).not.toBeNull();
});

it('only offers source drill-downs when a handler exists', () => {
  const onSelect = jest.fn();
  const { rerender } = render(<SourceMixBars sources={[{ name: 'Referral', count: 2 }]} total={2} compact onSelect={onSelect} />);
  fireEvent.click(screen.getByRole('button', { name: 'Referral: 2 applications, 100%. View Greenhouse links' }));
  expect(onSelect).toHaveBeenCalledWith('Referral');
  rerender(<SourceMixBars sources={[{ name: 'Referral', count: 2 }]} total={2} />);
  expect(screen.queryByRole('button')).toBeNull();
});
