// Every evidence drawer's eyebrow is the name of the page it was opened on,
// whatever a screen passed as its subtitle; outside the app shell the
// subtitle (or "Evidence") still shows.

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EvidenceDrawer, EvidencePageNameContext } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

function drawer(subtitle?: string) {
  return <EvidenceDrawer open title="Hires" subtitle={subtitle} sections={[]} onClose={() => {}} />;
}

it('reads the page name as the eyebrow', () => {
  render(
    <DataMaskingProvider>
      <EvidencePageNameContext.Provider value="Command Center">{drawer('107 hired')}</EvidencePageNameContext.Provider>
    </DataMaskingProvider>
  );
  expect(screen.getByText('Command Center')).toBeTruthy();
  expect(screen.queryByText('107 hired')).toBeNull();
});

it('falls back to the subtitle outside the app shell', () => {
  render(<DataMaskingProvider>{drawer('Weekly activity')}</DataMaskingProvider>);
  expect(screen.getByText('Weekly activity')).toBeTruthy();
});

it('is wide on a large screen', () => {
  render(<DataMaskingProvider>{drawer()}</DataMaskingProvider>);
  expect(screen.getByTestId('glass-drawer').style.getPropertyValue('--overlay-w')).toBe('min(960px, 66vw)');
});
