/**
 * The landing's example data never takes the visitor's "Mask data" setting:
 * StaticMaskingProvider leaves names as they are and never reads storage,
 * while DataMaskingProvider keeps reading and applying it as before.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { DataMaskingProvider, StaticMaskingProvider, useMask } from '../DataMaskingContext';

function Probe() {
  const { mask, isMasked } = useMask();
  return <p>{`${mask('Maya Chen')}|${isMasked}`}</p>;
}

beforeEach(() => window.localStorage.setItem('dataMaskingEnabled', 'true'));
afterEach(() => { window.localStorage.clear(); jest.restoreAllMocks(); });

it('DataMaskingProvider still reads the stored setting and masks', () => {
  render(<DataMaskingProvider><Probe /></DataMaskingProvider>);
  expect(screen.getByText(/^Person_\d{5}\|true$/)).toBeTruthy();
});

it('StaticMaskingProvider shows names as they are and never reads storage', () => {
  const read = jest.spyOn(Storage.prototype, 'getItem');
  render(<StaticMaskingProvider><Probe /></StaticMaskingProvider>);
  expect(screen.getByText('Maya Chen|false')).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
});
